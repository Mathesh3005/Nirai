from __future__ import annotations

import fnmatch
import json
import threading
from typing import Any, Callable, Protocol


def mqtt_topic_matches(pattern: str, topic: str) -> bool:
    p_parts = pattern.split("/")
    t_parts = topic.split("/")
    for i, p in enumerate(p_parts):
        if p == "#":
            return True
        if i >= len(t_parts):
            return False
        if p != "+" and p != t_parts[i]:
            return False
    return len(p_parts) == len(t_parts)


class MqttTransport(Protocol):
    def set_last_will(self, topic: str, payload: str, qos: int = 1, retain: bool = True) -> None: ...
    def connect(self) -> None: ...
    def publish(self, topic: str, payload: str, qos: int = 0, retain: bool = False) -> None: ...
    def subscribe(self, topic: str, handler: Callable[[str, str], None], qos: int = 1) -> None: ...
    def disconnect(self) -> None: ...
    @property
    def connected(self) -> bool: ...


class InMemoryBroker:
    """Thread-safe MQTT broker simulation supporting retained topics, LWT, and restarts."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._retained: dict[str, str] = {}
        self._clients: dict[str, InMemoryMqttTransport] = {}
        self._running = True
        self.published_log: list[tuple[str, str]] = []

    def register(self, client: InMemoryMqttTransport) -> None:
        with self._lock:
            if not self._running:
                raise ConnectionError("Broker is offline")
            self._clients[client.client_id] = client

    def unregister(self, client_id: str, clean: bool) -> None:
        with self._lock:
            client = self._clients.pop(client_id, None)
            if client and not clean and client._will is not None and self._running:
                topic, payload, qos, retain = client._will
                self.publish(topic, payload, qos=qos, retain=retain)

    def publish(self, topic: str, payload: str, qos: int = 0, retain: bool = False) -> None:
        with self._lock:
            if not self._running:
                raise ConnectionError("Broker is offline")
            if retain:
                self._retained[topic] = payload
            self.published_log.append((topic, payload))
            targets = list(self._clients.values())

        for client in targets:
            client._deliver(topic, payload)

    def get_retained(self, pattern: str) -> list[tuple[str, str]]:
        with self._lock:
            return [(t, p) for t, p in self._retained.items() if mqtt_topic_matches(pattern, t)]

    def restart(self) -> None:
        """Simulates a broker restart: drops active clients (emitting LWT), preserves retained, comes back up."""
        with self._lock:
            clients = list(self._clients.values())
            for c in clients:
                c._simulate_broker_drop()
            self._running = False
            self._running = True
        # Notify clients they can reconnect
        for c in clients:
            c._notify_reconnect()


class InMemoryMqttTransport:
    def __init__(self, broker: InMemoryBroker, client_id: str) -> None:
        self._broker = broker
        self.client_id = client_id
        self._will: tuple[str, str, int, bool] | None = None
        self._subs: list[tuple[str, Callable[[str, str], None]]] = []
        self._connected = False
        self._on_reconnect: Callable[[], None] | None = None

    @property
    def connected(self) -> bool:
        return self._connected

    def set_reconnect_callback(self, cb: Callable[[], None]) -> None:
        self._on_reconnect = cb

    def set_last_will(self, topic: str, payload: str, qos: int = 1, retain: bool = True) -> None:
        self._will = (topic, payload, qos, retain)

    def connect(self) -> None:
        self._broker.register(self)
        self._connected = True
        # Deliver existing retained messages for active subscriptions
        for pattern, handler in list(self._subs):
            for t, p in self._broker.get_retained(pattern):
                handler(t, p)

    def publish(self, topic: str, payload: str, qos: int = 0, retain: bool = False) -> None:
        if not self._connected:
            raise ConnectionError("Transport not connected")
        self._broker.publish(topic, payload, qos=qos, retain=retain)

    def subscribe(self, topic: str, handler: Callable[[str, str], None], qos: int = 1) -> None:
        self._subs.append((topic, handler))
        if self._connected:
            for t, p in self._broker.get_retained(topic):
                handler(t, p)

    def disconnect(self) -> None:
        self._connected = False
        self._broker.unregister(self.client_id, clean=True)

    def _simulate_broker_drop(self) -> None:
        self._connected = False
        self._broker.unregister(self.client_id, clean=False)

    def _notify_reconnect(self) -> None:
        if self._on_reconnect:
            self._on_reconnect()

    def _deliver(self, topic: str, payload: str) -> None:
        for pattern, handler in list(self._subs):
            if mqtt_topic_matches(pattern, topic):
                handler(topic, payload)


class PahoMqttTransport:
    """Live MQTT transport backed by paho-mqtt for Mosquitto deployments."""

    def __init__(self, host: str, port: int, client_id: str) -> None:
        import paho.mqtt.client as mqtt  # type: ignore

        self._host = host
        self._port = port
        self._client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
        self._subs: list[tuple[str, Callable[[str, str], None], int]] = []
        self._connected = False

        def on_connect(client: Any, userdata: Any, flags: Any, rc: Any, props: Any = None) -> None:
            self._connected = True
            for pattern, _, qos in self._subs:
                client.subscribe(pattern, qos=qos)

        def on_message(client: Any, userdata: Any, msg: Any) -> None:
            text = msg.payload.decode("utf-8")
            for pattern, handler, _ in self._subs:
                if mqtt_topic_matches(pattern, msg.topic):
                    handler(msg.topic, text)

        self._client.on_connect = on_connect
        self._client.on_message = on_message

    @property
    def connected(self) -> bool:
        return self._connected

    def set_last_will(self, topic: str, payload: str, qos: int = 1, retain: bool = True) -> None:
        self._client.will_set(topic, payload=payload, qos=qos, retain=retain)

    def connect(self) -> None:
        self._client.connect(self._host, self._port, keepalive=30)
        self._client.loop_start()

    def publish(self, topic: str, payload: str, qos: int = 0, retain: bool = False) -> None:
        self._client.publish(topic, payload=payload, qos=qos, retain=retain)

    def subscribe(self, topic: str, handler: Callable[[str, str], None], qos: int = 1) -> None:
        self._subs.append((topic, handler, qos))
        if self._connected:
            self._client.subscribe(topic, qos=qos)

    def disconnect(self) -> None:
        self._connected = False
        self._client.loop_stop()
        self._client.disconnect()
