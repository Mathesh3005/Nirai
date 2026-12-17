import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Header } from './components/Header';
import { LiveMap } from './components/LiveMap';
import { AlertQueue } from './components/AlertQueue';
import { PoliceTracker } from './components/PoliceTracker';
import { DroneControlPanel } from './components/DroneControlPanel';
import { IncidentInspectorCard } from './components/IncidentInspectorCard';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { AuditLogModal } from './components/AuditLogModal';
import { SimulatorControls } from './components/SimulatorControls';
import { ConnectedDevicesPanel } from './components/ConnectedDevicesPanel';
import { DashboardAuthScreen, UserSession } from './components/DashboardAuthScreen';
import { SuperAdminModal } from './components/SuperAdminModal';
import { WebRtcPlayer } from './components/WebRtcPlayer';
import { Case, Officer, Drone, AuditLog } from './types';
import { soundFX } from './utils/audioEffects';
import { 
  AlertCircle, 
  Navigation, 
  MapPin, 
  Crosshair, 
  PanelLeft, 
  ShieldCheck, 
  Minimize2, 
  Maximize2, 
  Layers,
  X
} from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_URL || `${window.location.protocol}//${window.location.hostname}:8080`;
const WS_URL = import.meta.env.VITE_WS_URL || `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.hostname}:8080/v1/core/ws`;
const MEDIAMTX_WEBRTC_BASE = import.meta.env.VITE_MEDIAMTX_WEBRTC_URL || `${window.location.protocol}//${window.location.hostname}:8889`;
const IS_DEMO = import.meta.env.VITE_DEMO === '1';
// Approximate Tamil Nadu perimeter used as an operational filter, not a legal boundary.
// Coordinates are [longitude, latitude]; replace with the approved jurisdiction GIS
// polygon before treating this as an authoritative geofence.
const TAMIL_NADU_SERVICE_AREA: [number, number][] = [
  [76.25, 11.75], [76.55, 12.15], [76.95, 12.45], [77.25, 12.8], [77.65, 13.25],
  [78.15, 13.58], [79.0, 13.48], [79.65, 13.27], [80.25, 13.18], [80.35, 12.3],
  [80.15, 11.3], [79.85, 10.2], [79.55, 9.25], [79.1, 8.55], [78.45, 8.12],
  [77.95, 8.1], [77.55, 8.35], [77.15, 8.45], [76.78, 8.75], [76.55, 9.35],
  [76.38, 10.0], [76.28, 10.75], [76.25, 11.75]
];

const isInTamilNaduServiceArea = (location: { lat: number; lng: number } | null | undefined) => {
  if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)) return false;
  const { lat, lng } = location;
  let inside = false;
  for (let i = 0, j = TAMIL_NADU_SERVICE_AREA.length - 1; i < TAMIL_NADU_SERVICE_AREA.length; j = i++) {
    const [xi, yi] = TAMIL_NADU_SERVICE_AREA[i];
    const [xj, yj] = TAMIL_NADU_SERVICE_AREA[j];
    const intersects = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
};

function mapCoreDrone(d: any): Drone {
  const relayPath = d.videoStream?.relay_path;
  const whepUrl = relayPath ? `${MEDIAMTX_WEBRTC_BASE}/${relayPath}/whep` : d.whepUrl ?? null;
  return {
    id: d.id,
    name: d.id,
    type: d.vehicleType === 'multirotor' || d.vehicleType === 'vtol' ? 'mother' : 'child',
    status: d.flightState === 'enroute' || d.flightState === 'takeoff' ? 'airborne' : d.flightState === 'returning' ? 'returning' : 'docked',
    batteryPct: Math.round(d.batteryPct ?? 100),
    altitudeMeters: Math.round(d.altitudeM ?? 0),
    speedKmh: Math.round((d.speedMps ?? 0) * 3.6),
    location: d.location ?? { lat: 13.0827, lng: 80.2707 },
    positionSource: d.positionSource === 'gps' ? 'gps' : 'sim',
    whepUrl,
    streamUrl: d.streamUrl ?? null
  };
}

// Picture-in-Picture Drone Optical HUD Window (Liquid Glass)
const FloatingDronePiP: React.FC<{
  drone: Drone;
  onClose?: () => void;
}> = ({ drone, onClose }) => {
  const [isMinimized, setIsMinimized] = useState(false);

  return (
    <div className="liquid-glass rounded-2xl overflow-hidden shadow-2xl border border-white/[0.14] transition-all select-none animate-slideInRight">
      <div className="px-3 py-1.5 bg-black/40 border-b border-white/[0.08] flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <span className="w-1.5 h-1.5 rounded-full bg-[#ff453a] animate-apple-pulse"></span>
          <span className="text-[11px] font-semibold text-white tracking-tight">Recon Feed</span>
          <span className="text-[10px] text-[#2997ff] apple-tabular">{drone.name}</span>
        </div>
        <div className="flex items-center space-x-1.5">
          <button
            onClick={() => setIsMinimized(!isMinimized)}
            className="w-5 h-5 rounded-full bg-white/[0.06] hover:bg-white/[0.14] flex items-center justify-center text-[#86868b] hover:text-white text-xs transition-colors"
            title={isMinimized ? "Expand PiP" : "Minimize PiP"}
          >
            {isMinimized ? <Maximize2 className="w-3 h-3" /> : <Minimize2 className="w-3 h-3" />}
          </button>
          {onClose && (
            <button
              onClick={onClose}
              className="w-5 h-5 rounded-full bg-white/[0.06] hover:bg-white/[0.14] flex items-center justify-center text-[#86868b] hover:text-white text-xs transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>
      {!isMinimized && (
        <div className="relative w-64 h-36 bg-black">
          <WebRtcPlayer
            whepUrl={drone.whepUrl}
            fallbackUrl={drone.streamUrl}
            label={drone.positionSource === 'gps' ? 'CARRIED GPS' : 'SIM'}
          />
          <div className="absolute top-2 right-2 text-[9px] bg-black/70 backdrop-blur-md px-2 py-0.5 rounded-full text-[#30d158] border border-white/10 apple-tabular flex items-center space-x-1">
            <span className="w-1.5 h-1.5 rounded-full bg-[#30d158]"></span>
            <span>{drone.positionSource === 'gps' ? 'CARRIED' : 'SIM'} • {drone.batteryPct}%</span>
          </div>
          <div className="absolute bottom-2 right-2 text-[9px] bg-black/70 backdrop-blur-md px-2 py-0.5 rounded-full text-white/90 border border-white/10 apple-tabular">
            {drone.location.lat.toFixed(4)}°, {drone.location.lng.toFixed(4)}°
          </div>
        </div>
      )}
    </div>
  );
};

const DEFAULT_CASES: Case[] = [
  {
    id: 'case-101',
    reporterUserId: 'usr-c1',
    reporterName: 'Priya Sharma',
    reporterPhone: '+919876543210',
    status: 'raised',
    location: { lat: 13.0875, lng: 80.2790 },
    address: 'Near Central Railway Station, Gate 3, Chennai',
    severityScore: 7,
    createdAt: new Date(Date.now() - 180000).toISOString(),
    assignedOfficerUserId: 'usr-p1',
    assignedOfficerName: 'Insp. R. Arumugam',
    etaSeconds: 180,
    droneId: null,
    verificationNotes: 'Distress call initiated. Live optical uplink available.',
    mediaUrl: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=600&auto=format&fit=crop&q=60',
    decibelLevel: 68
  }
];

const DEFAULT_OFFICERS: Officer[] = [
  {
    userId: 'usr-p1',
    name: 'Insp. R. Arumugam',
    badgeId: 'TNP-4091',
    onDuty: true,
    vehicle: 'Interceptor PCR-04',
    location: { lat: 13.0845, lng: 80.2740 },
    lastHeartbeat: new Date().toISOString()
  },
  {
    userId: 'usr-p2',
    name: 'Sub-Insp. S. Muthu',
    badgeId: 'TNP-5820',
    onDuty: true,
    vehicle: 'Swift Patrol Bike #12',
    location: { lat: 13.0780, lng: 80.2850 },
    lastHeartbeat: new Date().toISOString()
  }
];

const DEFAULT_DRONES: Drone[] = [
  {
    id: 'demo-mother-01',
    name: 'SIMULATED Mother Alpha',
    type: 'mother',
    status: 'docked',
    batteryPct: 98,
    altitudeMeters: 65,
    speedKmh: 48,
    location: { lat: 13.0850, lng: 80.2760 },
    homeLocation: { lat: 13.0827, lng: 80.2707 }
  },
  {
    id: 'demo-child-01',
    name: 'SIMULATED Recon Scout 01',
    type: 'child',
    status: 'docked',
    batteryPct: 95,
    altitudeMeters: 0,
    speedKmh: 0,
    location: { lat: 13.0850, lng: 80.2760 },
    parentMotherId: 'demo-mother-01',
    streamUrl: null
  },
  {
    id: 'demo-child-02',
    name: 'SIMULATED Recon Scout 02',
    type: 'child',
    status: 'charging',
    batteryPct: 82,
    altitudeMeters: 0,
    speedKmh: 0,
    location: { lat: 13.0850, lng: 80.2760 },
    parentMotherId: 'demo-mother-01',
    streamUrl: null
  }
];

const DEFAULT_AUDIT_LOGS: AuditLog[] = [
  {
    id: 'aud-1',
    timestamp: new Date(Date.now() - 180000).toISOString(),
    action: 'SOS_TRIGGERED',
    actor: 'Priya Sharma (+919876543210)',
    target: 'case-101',
    hash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  },
  {
    id: 'aud-2',
    timestamp: new Date(Date.now() - 120000).toISOString(),
    action: 'OFFICER_ASSIGNED',
    actor: 'Operator #4 (SPMCR)',
    target: 'case-101 (Assigned: Insp. R. Arumugam)',
    hash: 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb'
  }
];

export function App() {
  const [userSession, setUserSession] = useState<UserSession | null>(() => {
    try {
      const saved = localStorage.getItem('nirai_c2_session');
      if (saved) {
        const parsed: UserSession = JSON.parse(saved);
        if (parsed.expiresAt && Date.now() > parsed.expiresAt) {
          localStorage.removeItem('nirai_c2_session');
          return null;
        }
        return parsed;
      }
      return null;
    } catch (e) {
      return null;
    }
  });

  // Real-time GPS state
  const [operatorLocation, setOperatorLocation] = useState<{ lat: number; lng: number; accuracy?: number; timestamp?: number } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'acquiring' | 'locked' | 'denied' | 'unsupported' | 'manual_pick' | 'out_of_jurisdiction'>('acquiring');
  const operationalOperatorLocation = isInTamilNaduServiceArea(operatorLocation) ? operatorLocation : null;
  const [showLocationPicker, setShowLocationPicker] = useState(false);

  // Core Data States (Initialized with rich situational baselines)
  const [cases, setCases] = useState<Case[]>(IS_DEMO ? DEFAULT_CASES : []);
  const [caseActionNotice, setCaseActionNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [officers, setOfficers] = useState<Officer[]>(IS_DEMO ? DEFAULT_OFFICERS : []);
  const [drones, setDrones] = useState<Drone[]>(IS_DEMO ? DEFAULT_DRONES : []);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(IS_DEMO ? DEFAULT_AUDIT_LOGS : []);
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(IS_DEMO ? 'case-101' : null);
  const [isConnected, setIsConnected] = useState(false);

  // Spatial Dashboard Controls
  const [isLeftSidebarOpen, setIsLeftSidebarOpen] = useState(true);
  const [showPoliceUnitsDrawer, setShowPoliceUnitsDrawer] = useState(false);
  const [showConnectedNodes, setShowConnectedNodes] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isAudioMuted, setIsAudioMuted] = useState(soundFX.getMuted());
  const [showPiPVideo, setShowPiPVideo] = useState(true);

  // Modals
  const [isAuditModalOpen, setIsAuditModalOpen] = useState(false);
  const [isSimulatorOpen, setIsSimulatorOpen] = useState(false);
  const [isSuperAdminModalOpen, setIsSuperAdminModalOpen] = useState(false);
  const [selectedZone, setSelectedZone] = useState('ALL');
  const [dispatchModalCaseId, setDispatchModalCaseId] = useState<string | null>(null);

  // Refs
  const sessionRef = useRef(userSession);
  useEffect(() => { sessionRef.current = userSession; }, [userSession]);

  const operatorLocationRef = useRef(operatorLocation);
  useEffect(() => { operatorLocationRef.current = operatorLocation; }, [operatorLocation]);

  const knownCaseIdsRef = useRef<Set<string>>(new Set());

  // GPS acquisition
  const acquireLiveGps = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsStatus('unsupported');
      return;
    }
    setGpsStatus('acquiring');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
          timestamp: pos.timestamp
        };
        setOperatorLocation(loc);
        setGpsStatus(isInTamilNaduServiceArea(loc) ? 'locked' : 'out_of_jurisdiction');
        setShowLocationPicker(false);

        const sess = sessionRef.current;
        if (sess) {
          const updated = { ...sess, location: loc };
          setUserSession(updated);
          try { localStorage.setItem('nirai_c2_session', JSON.stringify(updated)); } catch (e) {}
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus('denied');
          if (!operatorLocationRef.current) {
            setShowLocationPicker(true);
          }
        } else {
          setGpsStatus('acquiring');
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }, []);

  // Continuous GPS watcher + session TTL checker
  useEffect(() => {
    const sessionTimer = setInterval(() => {
      const sess = sessionRef.current;
      if (sess?.expiresAt && Date.now() > sess.expiresAt) {
        setUserSession(null);
        setOperatorLocation(null);
        try { localStorage.removeItem('nirai_c2_session'); } catch (e) {}
      }
    }, 30000);

    acquireLiveGps();

    let watchId: number | null = null;
    if (navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const loc = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy),
            timestamp: pos.timestamp
          };
          setOperatorLocation(loc);
          setGpsStatus(isInTamilNaduServiceArea(loc) ? 'locked' : 'out_of_jurisdiction');
          setShowLocationPicker(false);
        },
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            setGpsStatus('denied');
            if (!operatorLocationRef.current) {
              setShowLocationPicker(true);
            }
          }
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    }

    return () => {
      clearInterval(sessionTimer);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    };
  }, [acquireLiveGps]);

  // Handler for manual location pick
  const handleManualLocationPick = (lat: number, lng: number) => {
    const loc = { lat, lng, accuracy: 0, timestamp: Date.now() };
    setOperatorLocation(loc);
    setGpsStatus(isInTamilNaduServiceArea(loc) ? 'manual_pick' : 'out_of_jurisdiction');
    setShowLocationPicker(false);

    const sess = sessionRef.current;
    if (sess) {
      const updated = { ...sess, location: loc };
      setUserSession(updated);
      try { localStorage.setItem('nirai_c2_session', JSON.stringify(updated)); } catch (e) {}
    }
  };

  // Core API + WebSocket listeners (single source of truth; no direct Firestore)
  useEffect(() => {
    const token = userSession?.token;
    if (!token) return;

    const authHeader = { Authorization: `Bearer ${token}` };

    fetch(`${API_BASE}/v1/cases`, { headers: authHeader })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.success && Array.isArray(d.cases)) setCases(d.cases);
      })
      .catch(console.error);

    fetch(`${API_BASE}/v1/drones/fleet`, { headers: authHeader })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.success && Array.isArray(d.drones) && d.drones.length > 0) {
          setDrones(d.drones.map(mapCoreDrone));
        }
      })
      .catch(console.error);

    fetch(`${API_BASE}/v1/officers/nearby`, { headers: authHeader })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.success && Array.isArray(d.officers)) setOfficers(d.officers);
      })
      .catch(console.error);

    let ws: WebSocket | null = null;
    let reconnectDelay = 1000;
    const MAX_RECONNECT_DELAY = 16000;
    let shouldReconnect = true;

    function connectWs() {
      ws = new WebSocket(WS_URL);
      ws.onopen = () => {
        ws?.send(JSON.stringify({ type: 'AUTHENTICATE', token }));
      };
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string);
          if (msg.type === 'CORE_CONNECTED') {
            setIsConnected(true);
            reconnectDelay = 1000;
            // Reconcile on every authenticated connection/reconnection so no SOS is missed.
            fetch(`${API_BASE}/v1/cases`, { headers: authHeader })
              .then((r) => (r.ok ? r.json() : null))
              .then((d) => {
                if (d?.success && Array.isArray(d.cases)) setCases(d.cases);
              })
              .catch(console.error);
          } else if (msg.type === 'CASE_CREATED') {
            soundFX.playSosChime();
            setCases((prev) =>
              prev.some((c) => c.id === msg.payload.id)
                ? prev.map((c) => (c.id === msg.payload.id ? msg.payload : c))
                : [msg.payload, ...prev]
            );
            setSelectedCaseId(msg.payload.id);
          } else if (msg.type === 'CASE_UPDATED') {
            setCases((prev) => prev.map((c) => (c.id === msg.payload.id ? msg.payload : c)));
          } else if (msg.type === 'OFFICER_LOCATION_UPDATED') {
            setOfficers((prev) => prev.map((o) => (o.userId === msg.payload.userId ? msg.payload : o)));
          } else if (msg.type === 'DRONE_TELEMETRY_UPDATED') {
            const mapped = mapCoreDrone(msg.payload);
            setDrones((prev) =>
              prev.some((d) => d.id === mapped.id)
                ? prev.map((d) => (d.id === mapped.id ? mapped : d))
                : [...prev, mapped]
            );
          } else if (msg.type === 'DRONES_UPDATED') {
            const incoming = (Array.isArray(msg.payload) ? msg.payload : [msg.payload]).map(mapCoreDrone);
            setDrones((prev) => {
              const byId = new Map(prev.map((d) => [d.id, d]));
              incoming.forEach((d: Drone) => byId.set(d.id, d));
              return Array.from(byId.values());
            });
          } else if (msg.type === 'AUDIT_LOG_ADDED') {
            setAuditLogs((prev) => [msg.payload, ...prev]);
          }
        } catch (err) {
          console.error('WS Parse Error:', err);
        }
      };
      ws.onclose = () => {
        setIsConnected(false);
        if (shouldReconnect) {
          setTimeout(() => {
            reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY);
            connectWs();
          }, reconnectDelay);
        }
      };
      ws.onerror = () => {
        ws?.close();
      };
    }
    connectWs();

    return () => {
      shouldReconnect = false;
      ws?.close();
    };
  }, [userSession?.token]);

  // Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) {
        return;
      }

      // Command + K or Ctrl + K -> Command Palette
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen(prev => !prev);
        soundFX.playClickTick();
        return;
      }

      // [ -> Toggle Left Drawer
      if (e.key === '[') {
        e.preventDefault();
        setIsLeftSidebarOpen(prev => !prev);
        soundFX.playClickTick();
        return;
      }

      // Esc -> Deselect incident or close open modal
      if (e.key === 'Escape') {
        if (isCommandPaletteOpen) setIsCommandPaletteOpen(false);
        else if (isAuditModalOpen) setIsAuditModalOpen(false);
        else if (isSimulatorOpen) setIsSimulatorOpen(false);
        else if (isSuperAdminModalOpen) setIsSuperAdminModalOpen(false);
        else if (showPoliceUnitsDrawer) setShowPoliceUnitsDrawer(false);
        else if (dispatchModalCaseId) setDispatchModalCaseId(null);
        else if (selectedCaseId) setSelectedCaseId(null);
        return;
      }

      // J -> Next incident
      if (e.key.toLowerCase() === 'j') {
        const active = cases.filter(c => c.status !== 'resolved' && c.status !== 'false_alarm');
        if (active.length > 0) {
          const idx = active.findIndex(c => c.id === selectedCaseId);
          const nextIdx = (idx + 1) % active.length;
          setSelectedCaseId(active[nextIdx].id);
          soundFX.playClickTick();
        }
        return;
      }

      // K -> Previous incident
      if (e.key.toLowerCase() === 'k') {
        const active = cases.filter(c => c.status !== 'resolved' && c.status !== 'false_alarm');
        if (active.length > 0) {
          const idx = active.findIndex(c => c.id === selectedCaseId);
          const prevIdx = (idx - 1 + active.length) % active.length;
          setSelectedCaseId(active[prevIdx].id);
          soundFX.playClickTick();
        }
        return;
      }

      // D -> Dispatch drone
      if (e.key.toLowerCase() === 'd' && selectedCaseId) {
        setDispatchModalCaseId(selectedCaseId);
        soundFX.playClickTick();
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cases, selectedCaseId, isCommandPaletteOpen, isAuditModalOpen, isSimulatorOpen, isSuperAdminModalOpen, showPoliceUnitsDrawer, dispatchModalCaseId]);

  const selectedCase = cases.find(c => c.id === selectedCaseId) || null;
  const activeAirborneDrone = drones.find(d => (d.status === 'airborne' || d.streamUrl) && d.type === 'child');

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    ...(userSession?.token ? { Authorization: `Bearer ${userSession.token}` } : {})
  });

  const handleVerifyCase = async (caseId: string, isFalseAlarm: boolean) => {
    soundFX.playClickTick();
    setCaseActionNotice(null);
    try {
      const response = await fetch(`${API_BASE}/v1/cases/${caseId}/verify`, {
        method: 'POST', headers: authHeaders(), body: JSON.stringify({ isFalseAlarm, notes: 'Control-room verification requested from dashboard.' })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Verification failed (${response.status}).`);
      if (data.case) setCases(prev => prev.map(c => c.id === caseId ? data.case : c));
      setCaseActionNotice({ text: 'Verification started. The SOS app will show this update shortly.' });
    } catch (error) {
      setCaseActionNotice({ text: error instanceof Error ? error.message : 'Could not verify this SOS.', error: true });
    }
  };

  const handleAssignOfficer = (caseId: string, officerUserId: string) => {
    soundFX.playDispatchConfirm();
    const officer = officers.find(o => o.userId === officerUserId);
    if (IS_DEMO) {
      setCases(prev => prev.map(c => c.id === caseId ? { ...c, status: 'unit_assigned', assignedOfficerUserId: officerUserId, assignedOfficerName: officer?.name || 'SIMULATED Officer', etaSeconds: 180 } : c));
      setCaseActionNotice({ text: 'SIMULATION ONLY: responder assignment is local to this dashboard; no unit was notified.' });
      return;
    }
    setCases(prev => prev.map(c => c.id === caseId ? { ...c, status: 'unit_assigned', assignedOfficerUserId: officerUserId, assignedOfficerName: officer?.name || 'Officer', etaSeconds: 180 } : c));
    fetch(`${API_BASE}/v1/cases/${caseId}/assign`, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ officerUserId }) }).catch(() => {});
  };

  const handleConfirmDispatch = async (caseId: string, motherDroneId: string, _airspaceConfirmed: boolean) => {
    soundFX.playDispatchConfirm();
    setCaseActionNotice(null);
    // This is a dashboard-only animation for explicit VITE_DEMO=1 mode. It never
    // sends a command to the Core API, MQTT, or a physical aircraft.
    if (IS_DEMO && motherDroneId === 'demo-mother-01') {
      const targetCase = cases.find(c => c.id === caseId);
      if (!targetCase) {
        setCaseActionNotice({ text: 'The selected SOS is no longer available for simulated dispatch.', error: true });
        return;
      }
      try {
        const response = await fetch(`${API_BASE}/v1/cases/${caseId}/simulate-drone-dispatch`, {
          method: 'POST', headers: authHeaders(), body: JSON.stringify({})
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Simulation update failed (${response.status}).`);
        setDrones(prev => prev.map(d => d.id === motherDroneId
          ? { ...d, status: 'airborne', altitudeMeters: 30, speedKmh: 25, location: targetCase.location }
          : d));
        setCases(prev => prev.map(c => c.id === caseId ? { ...c, status: targetCase.status } : c));
        setCaseActionNotice({ text: 'SIMULATION ONLY: mock deployment is synced to the reporting app. No real drone was launched.' });
      } catch (error) {
        setCaseActionNotice({ text: error instanceof Error ? error.message : 'Could not sync the mock dispatch to the reporting app.', error: true });
      } finally {
        setDispatchModalCaseId(null);
      }
      return;
    }
    try {
      const response = await fetch(`${API_BASE}/v1/cases/${caseId}/dispatch-drone`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ droneId: motherDroneId || 'drone-sim-01', pilotInCommand: userSession?.name || 'Operator' })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Drone dispatch failed (${response.status}).`);
      if (!result.approvedNow) {
        setCaseActionNotice({ text: 'A second distinct operator approval is required. No drone has launched yet.' });
        return;
      }
      const caseResponse = await fetch(`${API_BASE}/v1/cases/${caseId}`, { headers: authHeaders() });
      const caseData = caseResponse.ok ? await caseResponse.json() : null;
      if (caseData?.case) setCases(prev => prev.map(c => c.id === caseId ? caseData.case : c));
      setCaseActionNotice({ text: 'Dispatch passed the approval gate. The SOS app will show “drone on the way” when the case reports airborne.' });
    } catch (error) {
      setCaseActionNotice({ text: error instanceof Error ? error.message : 'Could not dispatch the drone.', error: true });
    } finally {
      setDispatchModalCaseId(null);
    }
  };

  const handleResolveCase = async (caseId: string) => {
    soundFX.playResolveChime();
    setCases(prev => prev.filter(c => c.id !== caseId));
    fetch(`${API_BASE}/v1/cases/${caseId}/resolve`, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ notes: 'Resolved by operator.' }) }).catch(() => {});
  };

  const handleTriggerSOS = async (reporterName: string, address: string, lat: number, lng: number) => {
    if (!IS_DEMO) return;
    soundFX.playSosChime();
    fetch(`${API_BASE}/v1/sos`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ reporterName, address, lat, lng })
    }).catch(() => {});
  };

  const handleSimulateOfficerMove = () => {
    if (!IS_DEMO || !operationalOperatorLocation) return;
    const lat = operationalOperatorLocation.lat + (Math.random() - 0.5) * 0.01;
    const lng = operationalOperatorLocation.lng + (Math.random() - 0.5) * 0.01;
    setOfficers(prev => prev.map(o => o.userId === 'usr-p1' ? { ...o, location: { lat, lng }, lastHeartbeat: new Date().toISOString() } : o));
    fetch(`${API_BASE}/v1/officers/location`, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ lat, lng, onDuty: true }) }).catch(() => {});
  };

  const handleSimulateMediaStream = async (targetCaseId?: string) => {
    if (!IS_DEMO) return;
    let targetId = targetCaseId || selectedCaseId || cases[0]?.id;
    if (!targetId) {
      targetId = 'case-101';
      setSelectedCaseId(targetId);
    }

    soundFX.playClickTick();

    let frameCount = 0;
    const interval = setInterval(async () => {
      frameCount++;
      const timeStr = new Date().toLocaleTimeString();
      const decibel = Math.floor(Math.random() * 28) + 55;

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
        <defs>
          <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#0a192f"/>
            <stop offset="50%" stop-color="#0f172a"/>
            <stop offset="100%" stop-color="#020617"/>
          </linearGradient>
        </defs>
        <rect width="640" height="360" fill="url(#g)"/>
        <line x1="0" y1="${(frameCount * 25) % 360}" x2="640" y2="${(frameCount * 25) % 360}" stroke="#00f2ff" stroke-width="1.5" opacity="0.45"/>
        <circle cx="320" cy="180" r="100" stroke="#38bdf8" stroke-width="1" fill="none" opacity="0.4"/>
        <circle cx="320" cy="180" r="40" stroke="#ff453a" stroke-width="1" fill="none" opacity="0.6"/>
        <line x1="320" y1="60" x2="320" y2="300" stroke="#38bdf8" stroke-width="1" opacity="0.3"/>
        <line x1="200" y1="180" x2="440" y2="180" stroke="#38bdf8" stroke-width="1" opacity="0.3"/>
        <circle cx="320" cy="180" r="4" fill="#ff453a"/>
        <rect x="20" y="20" width="230" height="36" rx="6" fill="#000000" opacity="0.75"/>
        <circle cx="35" cy="38" r="5" fill="#ff453a"/>
        <text x="48" y="42" font-family="monospace" font-size="12" font-weight="bold" fill="#ffffff">LIVE FEED • ${targetId.toUpperCase()}</text>
        <rect x="20" y="305" width="280" height="35" rx="6" fill="#000000" opacity="0.75"/>
        <text x="32" y="327" font-family="monospace" font-size="11" fill="#30d158">LIVE REC ${timeStr} • ${decibel} dB</text>
        <rect x="460" y="20" width="160" height="36" rx="6" fill="#000000" opacity="0.75"/>
        <text x="475" y="42" font-family="monospace" font-size="12" fill="#38bdf8">1080P • 30 FPS</text>
      </svg>`;

      const base64Frame = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);

      setCases(prev => prev.map(c => c.id === targetId ? {
        ...c,
        mediaUrl: base64Frame,
        decibelLevel: decibel
      } : c));

      if (frameCount >= 40) {
        clearInterval(interval);
      }
    }, 250);
  };
  const handleClearAllRecords = async () => {
    if (!IS_DEMO) return;
    if (window.confirm('Erase local demo view state?')) {
      setCases([]); setAuditLogs([]); setSelectedCaseId(null);
      setDrones(prev => prev.map(d => ({ ...d, status: 'docked', altitudeMeters: 0, speedKmh: 0 })));
    }
  };
  const handleCancelCase = async (caseId: string) => {
    if (window.confirm(`Cancel case ${caseId}? This will mark it as false alarm and recall dispatched units.`)) {
      setCaseActionNotice(null);
      try {
        const response = await fetch(`${API_BASE}/v1/cases/${caseId}/cancel`, {
          method: 'POST', headers: authHeaders(), body: JSON.stringify({ reason: 'Cancelled by control-room operator' })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `Cancel failed (${response.status}).`);
        if (data.case) setCases(prev => prev.map(c => c.id === caseId ? data.case : c));
        setCaseActionNotice({ text: 'SOS cancelled. The reporting app will display the cancellation shortly.' });
      } catch (error) {
        setCaseActionNotice({ text: error instanceof Error ? error.message : 'Could not cancel this SOS.', error: true });
      }
    }
  };

  const handleToggleAudio = () => {
    const isMuted = soundFX.toggleMute();
    setIsAudioMuted(isMuted);
    if (!isMuted) soundFX.playClickTick();
  };

  if (!userSession) {
    return (
      <DashboardAuthScreen
        onLoginSuccess={(session) => {
          setUserSession(session);
          if (session.location) {
            setOperatorLocation(session.location);
            setGpsStatus(isInTamilNaduServiceArea(session.location) ? 'locked' : 'out_of_jurisdiction');
          }
          try { localStorage.setItem('nirai_c2_session', JSON.stringify(session)); } catch (e) {}
        }}
      />
    );
  }

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#000000] text-[#f5f5f7] select-none">
      {/* Liquid Glass Navigation Bar */}
      <Header
        cases={cases}
        isConnected={isConnected}
        onOpenAuditLog={() => setIsAuditModalOpen(true)}
        onOpenSimulator={() => setIsSimulatorOpen(true)}
        onClearAllRecords={handleClearAllRecords}
        onOpenSuperAdminModal={() => setIsSuperAdminModalOpen(true)}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        sidebarCollapsed={!isLeftSidebarOpen}
        onToggleSidebar={() => setIsLeftSidebarOpen(!isLeftSidebarOpen)}
        isAudioMuted={isAudioMuted}
        onToggleAudio={handleToggleAudio}
        session={userSession}
        operatorLocation={operationalOperatorLocation}
        gpsStatus={gpsStatus}
        onForceRequestGps={acquireLiveGps}
        onLogout={() => {
          setUserSession(null);
          setOperatorLocation(null);
          try { localStorage.removeItem('nirai_c2_session'); } catch (e) {}
        }}
      />

      {/* GPS denied alert banner */}
      {gpsStatus === 'out_of_jurisdiction' && (
        <div className="bg-amber-500/15 border-b border-amber-400/25 px-6 py-2 flex items-center space-x-2 text-xs text-slate-100 z-30">
          <AlertCircle className="w-4 h-4 text-amber-400" />
          <span>Browser GPS is outside the Tamil Nadu service area. Remote device location is ignored; the map stays focused on Tamil Nadu operations.</span>
        </div>
      )}
      {(gpsStatus === 'denied' || gpsStatus === 'unsupported') && !operationalOperatorLocation && (
        <div className="bg-[#ff453a]/15 border-b border-[#ff453a]/25 px-6 py-2 flex items-center justify-between text-xs text-[#f5f5f7] z-30">
          <div className="flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 text-[#ff453a]" />
            <span>GPS access denied. Enable device location or pick station location on map.</span>
          </div>
          <div className="flex items-center space-x-2">
            <button onClick={acquireLiveGps} className="apple-btn-secondary text-[11px] py-1 px-3 font-medium">Retry GPS</button>
            <button onClick={() => setShowLocationPicker(true)} className="apple-btn-primary text-[11px] py-1 px-3 font-medium">Pick On Map</button>
          </div>
        </div>
      )}
      {caseActionNotice && (
        <div className={`px-6 py-2 border-b text-xs z-30 ${caseActionNotice.error ? 'bg-rose-500/15 border-rose-400/25 text-rose-100' : 'bg-cyan-500/15 border-cyan-400/25 text-cyan-100'}`} role="status">
          {caseActionNotice.text}
          <button className="ml-3 underline" onClick={() => setCaseActionNotice(null)}>Dismiss</button>
        </div>
      )}

      {/* Full-Bleed Spatial Map Canvas */}
      <main className="flex-1 relative w-full h-full overflow-hidden">
        {/* Layer 0: Map Canvas */}
        <div className="absolute inset-0 z-0">
          <LiveMap
            cases={cases}
            officers={officers}
            drones={drones}
            selectedCaseId={selectedCaseId}
            onSelectCase={(id) => {
              setSelectedCaseId(id);
              setShowPoliceUnitsDrawer(false);
            }}
            operatorLocation={operationalOperatorLocation}
            gpsStatus={gpsStatus}
            onForceRequestGps={acquireLiveGps}
          />
        </div>

        {/* Floating Left Drawer: Incident Queue (320px, Liquid Glass) */}
        <aside
          className={`absolute top-3 left-3 bottom-3 z-20 w-80 rounded-3xl overflow-hidden shadow-2xl transition-all duration-300 ease-out ${
            isLeftSidebarOpen ? 'translate-x-0 opacity-100 pointer-events-auto' : '-translate-x-[115%] opacity-0 pointer-events-none'
          }`}
        >
          <AlertQueue
            cases={cases}
            selectedCaseId={selectedCaseId}
            onSelectCase={(id) => {
              setSelectedCaseId(id);
              setShowPoliceUnitsDrawer(false);
            }}
            onVerifyCase={handleVerifyCase}
            onOpenDispatchModal={(id) => setDispatchModalCaseId(id)}
            onCancelCase={handleCancelCase}
          />
        </aside>

        {/* Floating Left Drawer Open Pill (When Drawer is Collapsed) */}
        {!isLeftSidebarOpen && (
          <button
            onClick={() => {
              soundFX.playClickTick();
              setIsLeftSidebarOpen(true);
            }}
            className="absolute top-3 left-3 z-20 liquid-glass-pill rounded-full px-3.5 py-2 shadow-xl flex items-center space-x-2 hover:border-[#2997ff]/60 transition-all cursor-pointer group"
            title="Open Incident Queue ([)"
          >
            <PanelLeft className="w-4 h-4 text-[#2997ff] group-hover:scale-110 transition-transform" />
            <span className="text-xs font-medium text-white">Incidents</span>
            <span className="text-[10px] bg-[#ff453a]/20 text-[#ff453a] px-2 py-0.5 rounded-full font-semibold apple-tabular">
              {cases.filter(c => c.status !== 'resolved' && c.status !== 'false_alarm').length}
            </span>
          </button>
        )}

        {/* Top Floating Action Pill: Mesh Nodes & Patrol Units */}
        <div className="absolute top-3 right-3 z-20 flex items-center space-x-2">
          {/* Patrol Units Toggle Pill */}
          <button
            onClick={() => {
              soundFX.playClickTick();
              setShowPoliceUnitsDrawer(!showPoliceUnitsDrawer);
            }}
            className={`liquid-glass-pill rounded-full px-3.5 py-1.5 shadow-xl flex items-center space-x-2 text-xs font-medium transition-all ${
              showPoliceUnitsDrawer ? 'bg-[#0a84ff]/20 border-[#0a84ff]/50 text-white' : 'text-white/80 hover:text-white'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[#0a84ff]" />
            <span>Patrol Units</span>
            <span className="bg-white/[0.08] text-white/90 text-[10px] px-1.5 py-0.2 rounded-full font-medium apple-tabular">
              {officers.filter(o => o.onDuty).length}
            </span>
          </button>

          {/* Connected Mesh Nodes Pill */}
          <button
            onClick={() => setShowConnectedNodes(!showConnectedNodes)}
            className="liquid-glass-pill rounded-full px-3 py-1.5 shadow-xl flex items-center space-x-1.5 text-xs font-medium text-white/80 hover:text-white transition-all"
            title="Mesh Nodes"
          >
            <Layers className="w-3.5 h-3.5 text-[#2997ff]" />
            <span className="hidden sm:inline">Mesh</span>
          </button>
        </div>

        {/* Expandable Connected Nodes Modal */}
        {showConnectedNodes && (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 w-full max-w-2xl px-4 animate-scaleUp">
            <ConnectedDevicesPanel
              cases={cases}
              officers={officers}
              drones={drones}
              isConnected={isConnected}
              onClearAll={handleClearAllRecords}
              operatorLocation={operationalOperatorLocation}
              gpsStatus={gpsStatus}
            />
          </div>
        )}

        {/* Floating Right Drawer: Patrol Units Tracker (Only when explicitly opened) */}
        {showPoliceUnitsDrawer && (
          <aside className="absolute top-12 right-3 bottom-3 z-20 w-80 md:w-84 rounded-3xl overflow-hidden shadow-2xl animate-slideInRight">
            <div className="relative h-full">
              <PoliceTracker
                officers={officers}
                selectedCase={selectedCase}
                onAssignOfficer={handleAssignOfficer}
              />
              <button
                onClick={() => setShowPoliceUnitsDrawer(false)}
                className="absolute top-3 right-3 w-6 h-6 rounded-full bg-white/[0.08] hover:bg-white/[0.16] flex items-center justify-center text-[#86868b] hover:text-white transition-all z-30"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </aside>
        )}

        {/* Floating Right Inspector: Incident Inspector Card (Only when an incident is selected) */}
        {selectedCase && !showPoliceUnitsDrawer && (
          <aside className="absolute top-12 right-3 bottom-3 z-20 pointer-events-auto">
            <IncidentInspectorCard
              selectedCase={selectedCase}
              officers={officers}
              drones={drones}
              onClose={() => setSelectedCaseId(null)}
              onVerifyCase={handleVerifyCase}
              onOpenDispatchModal={(id) => setDispatchModalCaseId(id)}
              onAssignOfficer={handleAssignOfficer}
              onResolveCase={handleResolveCase}
              onCancelCase={handleCancelCase}
              onSimulateMediaStream={handleSimulateMediaStream}
            />
          </aside>
        )}

        {/* Floating PiP Live Recon Video Feed */}
        {showPiPVideo && activeAirborneDrone && (
          <div className="absolute bottom-20 right-4 z-30">
            <FloatingDronePiP
              drone={activeAirborneDrone}
              onClose={() => setShowPiPVideo(false)}
            />
          </div>
        )}

        {/* Floating Bottom Center: Autonomous Drone Fleet Dock */}
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 w-full max-w-4xl px-4 pointer-events-auto">
          <DroneControlPanel
            drones={drones}
            selectedCase={selectedCase}
            dispatchModalCaseId={dispatchModalCaseId}
            onCloseDispatchModal={() => setDispatchModalCaseId(null)}
            onConfirmDispatch={handleConfirmDispatch}
            onResolveCase={handleResolveCase}
          />
        </div>
      </main>

      {/* Command Palette (⌘K) */}
      <CommandPaletteModal
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        cases={cases}
        officers={officers}
        drones={drones}
        onSelectCase={(id) => setSelectedCaseId(id)}
        onOpenSimulator={() => setIsSimulatorOpen(true)}
        onOpenAuditLog={() => setIsAuditModalOpen(true)}
        onOpenSuperAdminModal={userSession?.isSuperAdmin ? () => setIsSuperAdminModalOpen(true) : undefined}
        onClearAllRecords={handleClearAllRecords}
        onToggleAudio={handleToggleAudio}
        isMuted={isAudioMuted}
      />

      {/* Location Picker Modal */}
      {showLocationPicker && (
        <LocationPickerModal
          onConfirm={handleManualLocationPick}
          onCancel={() => setShowLocationPicker(false)}
          onRetryGps={acquireLiveGps}
        />
      )}

      {/* Tactical Modals */}
      <AuditLogModal
        isOpen={isAuditModalOpen}
        onClose={() => setIsAuditModalOpen(false)}
        logs={auditLogs}
        onVerifyAuditChain={async () => {
          const res = await fetch(`${API_BASE}/v1/audit/verify`, { headers: authHeaders() });
          if (!res.ok) return { valid: false, checkedCount: 0, brokenAtSeq: 1 };
          return res.json();
        }}
      />
      {IS_DEMO && (
        <SimulatorControls
          isOpen={isSimulatorOpen}
          onClose={() => setIsSimulatorOpen(false)}
          onTriggerSOS={handleTriggerSOS}
          onSimulateOfficerMove={handleSimulateOfficerMove}
          onSimulateMediaStream={() => handleSimulateMediaStream()}
        />
      )}

      {userSession?.isSuperAdmin && (
        <SuperAdminModal
          isOpen={isSuperAdminModalOpen}
          onClose={() => setIsSuperAdminModalOpen(false)}
          session={userSession}
          drones={drones}
          officers={officers}
          cases={cases}
          selectedZone={selectedZone}
          onSelectZone={(zone) => setSelectedZone(zone)}
          onRecallAllDrones={() => {
            fetch(`${API_BASE}/v1/drones/ground-all`, { method: 'POST' }).catch(() => {});
            setDrones(prev => prev.map(d => ({ ...d, status: 'docked', altitudeMeters: 0, speedKmh: 0 })));
            alert('MASTER OVERRIDE ENGAGED: Grounding signal transmitted to all airborne drones.');
          }}
        />
      )}
    </div>
  );
}

// ============================================================
// Manual Location Picker Modal (SVG Map Pin, No Emojis)
// ============================================================
import { MapContainer, TileLayer, Marker, useMapEvents } from 'react-leaflet';
import L from 'leaflet';

const pickerIcon = L.divIcon({
  html: `<div style="display:flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:50%;background:#0071e3;border:2px solid #ffffff;box-shadow:0 0 16px rgba(0,113,227,0.7);color:#ffffff;"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg></div>`,
  className: 'picker-icon',
  iconSize: [36, 36],
  iconAnchor: [18, 18],
});

function ClickHandler({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      onPick(e.latlng.lat, e.latlng.lng);
    }
  });
  return null;
}

function LocationPickerModal({ onConfirm, onCancel, onRetryGps }: { onConfirm: (lat: number, lng: number) => void; onCancel: () => void; onRetryGps: () => void }) {
  const [picked, setPicked] = useState<{ lat: number; lng: number } | null>(null);

  return (
    <div className="fixed inset-0 z-[9999] bg-black/75 backdrop-blur-xl flex flex-col items-center justify-center p-4 select-none">
      <div className="w-full max-w-3xl liquid-glass rounded-3xl overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <MapPin className="w-4 h-4 text-[#2997ff]" />
            <h2 className="apple-headline font-semibold text-sm text-white">Select Station Location</h2>
          </div>
          <div className="flex items-center space-x-2">
            <button
              onClick={onRetryGps}
              className="apple-btn-secondary text-[11px] py-1 px-3 flex items-center space-x-1"
            >
              <Navigation className="w-3 h-3 text-[#2997ff]" />
              <span>Retry GPS</span>
            </button>
            <button onClick={onCancel} className="text-[#86868b] hover:text-white p-1">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-5 py-2.5 bg-black/40 border-b border-white/[0.06]">
          <p className="text-xs text-white/80">
            Click on the map to set your C2 station location for dispatch distance calculations.
          </p>
        </div>

        <div style={{ height: 420 }}>
          <MapContainer
            center={[20.5937, 78.9629]}
            zoom={5}
            style={{ width: '100%', height: '100%' }}
            zoomControl={true}
          >
            <TileLayer
              attribution='&copy; OpenStreetMap'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            <ClickHandler onPick={(lat, lng) => setPicked({ lat, lng })} />
            {picked && <Marker position={[picked.lat, picked.lng]} icon={pickerIcon} />}
          </MapContainer>
        </div>

        <div className="px-5 py-3 border-t border-white/[0.08] bg-black/40 flex items-center justify-between">
          {picked ? (
            <div className="text-xs text-[#30d158] apple-tabular">
              <span className="text-[#86868b] mr-1">Selected:</span>
              {picked.lat.toFixed(6)}°N, {picked.lng.toFixed(6)}°E
            </div>
          ) : (
            <div className="text-xs text-[#ff9f0a]">
              Click anywhere on the map to set position...
            </div>
          )}
          <button
            disabled={!picked}
            onClick={() => { if (picked) onConfirm(picked.lat, picked.lng); }}
            className="apple-btn-primary disabled:opacity-40 disabled:cursor-not-allowed text-xs py-2 px-5 flex items-center space-x-1.5"
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>Confirm Location</span>
          </button>
        </div>
      </div>
    </div>
  );
}
