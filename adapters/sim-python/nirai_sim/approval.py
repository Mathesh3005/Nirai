from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.hazmat.primitives.serialization import load_pem_public_key


def canonical_approval_message(cmd: dict[str, Any]) -> bytes:
    approval = cmd["approval"]
    parts = [
        str(approval["approval_id"]),
        str(cmd["mission_id"]),
        str(cmd["drone_id"]),
        str(cmd["command_id"]),
        str(cmd["command_type"]),
        str(approval["operator_id"]),
        str(approval["issued_at"]),
        str(approval["expires_at"]),
        str(approval["airspace_weather_hash"]),
    ]
    return "|".join(parts).encode("utf-8")


def parse_utc(iso_str: str) -> datetime:
    normalized = iso_str.replace("Z", "+00:00")
    dt = datetime.fromisoformat(normalized)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def verify_command_approval(
    cmd: dict[str, Any],
    expected_drone_id: str,
    core_public_key_pem: str,
    now_utc: datetime | None = None,
) -> tuple[bool, str]:
    if cmd.get("drone_id") != expected_drone_id:
        return False, "drone_id mismatch"

    approval = cmd.get("approval")
    if not isinstance(approval, dict):
        return False, "missing approval block"

    required_keys = (
        "approval_id",
        "operator_id",
        "issued_at",
        "expires_at",
        "airspace_weather_hash",
        "signature",
        "public_key_id",
    )
    for k in required_keys:
        if not approval.get(k):
            return False, f"missing approval field: {k}"

    now = now_utc or datetime.now(timezone.utc)
    try:
        issued_at = parse_utc(str(approval["issued_at"]))
        expires_at = parse_utc(str(approval["expires_at"]))
    except ValueError:
        return False, "invalid approval timestamp"

    if expires_at <= now:
        return False, "approval expired"
    if issued_at > now + timedelta(seconds=10):
        return False, "approval issued_at is in the future"

    try:
        pub = load_pem_public_key(core_public_key_pem.encode("utf-8"))
        if not isinstance(pub, Ed25519PublicKey):
            return False, "core public key is not Ed25519"
        sig_bytes = base64.b64decode(str(approval["signature"]), validate=True)
        pub.verify(sig_bytes, canonical_approval_message(cmd))
    except (ValueError, InvalidSignature):
        return False, "invalid approval signature"

    return True, "ok"
