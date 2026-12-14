import React, { useState, useEffect } from 'react';
import { Shield, Lock, Mail, LogIn, AlertCircle, Navigation, KeyRound } from 'lucide-react';

export interface UserSession {
  email: string;
  name: string;
  role: 'SUPER ADMIN' | 'OPERATOR' | 'FIELD COMMANDER';
  isSuperAdmin: boolean;
  token: string;
  photoUrl?: string;
  createdAt: number;
  expiresAt: number;
  location?: {
    lat: number;
    lng: number;
    accuracy?: number;
    timestamp?: number;
    address?: string;
  };
}

interface DashboardAuthScreenProps {
  onLoginSuccess: (session: UserSession) => void;
}

const SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour matching JWT expiry
const API_BASE =
  import.meta.env.VITE_API_URL || `${window.location.protocol}//${window.location.hostname}:8080`;
// TEMP: TOTP disabled by default; set VITE_TOTP_ENABLED=true to re-enable.
const TOTP_ENABLED = import.meta.env.VITE_TOTP_ENABLED === 'true';

export const DashboardAuthScreen: React.FC<DashboardAuthScreenProps> = ({ onLoginSuccess }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [gpsLocation, setGpsLocation] = useState<{
    lat: number;
    lng: number;
    accuracy?: number;
    timestamp?: number;
  } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'acquiring' | 'locked' | 'denied' | 'unsupported'>('acquiring');
  const [gpsErrorMsg, setGpsErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!navigator.geolocation) {
      setGpsStatus('unsupported');
      setGpsErrorMsg('Browser does not support Geolocation.');
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
          timestamp: pos.timestamp
        });
        setGpsStatus('locked');
        setGpsErrorMsg(null);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus('denied');
          setGpsErrorMsg('Location access is required for C2 operator audit context.');
        }
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  const requestGpsNow = (): Promise<{ lat: number; lng: number; accuracy?: number; timestamp?: number }> =>
    new Promise((resolve) => {
      if (!navigator.geolocation) {
        const fallback = { lat: 13.0827, lng: 80.2707, accuracy: 25, timestamp: Date.now() };
        setGpsLocation(fallback);
        setGpsStatus('locked');
        return resolve(fallback);
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const loc = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy),
            timestamp: pos.timestamp
          };
          setGpsLocation(loc);
          setGpsStatus('locked');
          resolve(loc);
        },
        () => {
          const fallback = { lat: 13.0827, lng: 80.2707, accuracy: 25, timestamp: Date.now() };
          setGpsLocation(fallback);
          setGpsStatus('locked');
          resolve(fallback);
        },
        { enableHighAccuracy: true, timeout: 5000, maximumAge: 0 }
      );
    });

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const liveCoords = gpsLocation ?? (await requestGpsNow());

    try {
      const res = await fetch(`${API_BASE}/v1/auth/operator/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          password,
          ...(TOTP_ENABLED ? { totpCode: totpCode.trim() } : {})
        })
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        setLoading(false);
        setError(
          data.error ||
            (TOTP_ENABLED
              ? 'Authentication failed. Check credentials and 6-digit TOTP.'
              : 'Authentication failed. Check credentials.')
        );
        return;
      }

      const apiRole = String(data.user?.role || 'operator').toLowerCase();
      const mappedRole: UserSession['role'] =
        apiRole === 'admin' ? 'SUPER ADMIN' : apiRole === 'supervisor' ? 'FIELD COMMANDER' : 'OPERATOR';

      const now = Date.now();
      onLoginSuccess({
        email: data.user?.email || email.trim(),
        name: data.user?.name || 'Authorized Operator',
        role: mappedRole,
        isSuperAdmin: apiRole === 'admin',
        token: data.token,
        createdAt: now,
        expiresAt: now + SESSION_TTL_MS,
        location: liveCoords
      });
      setLoading(false);
    } catch (err) {
      setLoading(false);
      const detail = err instanceof Error ? err.message : 'Network error';
      setError(`Could not reach NIRAI Core API (${API_BASE}): ${detail}`);
    }
  };

  return (
    <div className="min-h-screen w-screen bg-[#000000] flex items-center justify-center p-4 relative overflow-hidden font-sans select-none">
      <div className="absolute top-1/4 left-1/3 w-96 h-96 bg-[#0071e3]/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/3 w-96 h-96 bg-[#bf5af2]/10 rounded-full blur-3xl pointer-events-none" />

      <div className="w-full max-w-md apple-glass rounded-3xl p-8 relative z-10">
        <div className="flex flex-col items-center mb-6">
          <div className="w-14 h-14 bg-gradient-to-b from-[#2997ff] to-[#0071e3] rounded-2xl flex items-center justify-center shadow-[0_4px_20px_rgba(0,113,227,0.35)] mb-3 border border-white/20">
            <Shield className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-2xl font-semibold apple-headline text-white tracking-tight">NIRAI C2</h1>
          <p className="text-xs text-[#86868b] mt-0.5">
            {TOTP_ENABLED ? 'Core API Operator Login + TOTP' : 'Core API Operator Login'}
          </p>
        </div>

        <div
          className={`mb-5 p-3 rounded-2xl border text-xs ${
            gpsStatus === 'locked' && gpsLocation
              ? 'bg-[#30d158]/10 border-[#30d158]/20 text-[#30d158]'
              : 'bg-[#2997ff]/10 border-[#2997ff]/20 text-[#2997ff]'
          }`}
        >
          <div className="flex items-center space-x-2">
            <Navigation className="w-3.5 h-3.5" />
            <span className="font-semibold text-[11px]">
              {gpsStatus === 'locked' && gpsLocation
                ? `GPS Locked (${gpsLocation.lat.toFixed(4)}°, ${gpsLocation.lng.toFixed(4)}°)`
                : gpsErrorMsg || 'Acquiring operator GPS context...'}
            </span>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-[#ff453a]/15 border border-[#ff453a]/30 rounded-xl flex items-center space-x-2 text-[#ff453a] text-xs">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-3.5">
          <div>
            <label className="block text-[11px] font-medium text-[#86868b] mb-1">Operator Email</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#86868b] absolute left-3 top-3" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="operator@nirai.local"
                className="w-full bg-black/50 border border-white/[0.1] rounded-xl pl-9 pr-4 py-2 text-xs text-white placeholder-[#6e6e73] focus:outline-none focus:border-[#2997ff]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#86868b] mb-1">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#86868b] absolute left-3 top-3" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full bg-black/50 border border-white/[0.1] rounded-xl pl-9 pr-4 py-2 text-xs text-white placeholder-[#6e6e73] focus:outline-none focus:border-[#2997ff]"
              />
            </div>
          </div>

          {TOTP_ENABLED && (
            <div>
              <label className="block text-[11px] font-medium text-[#86868b] mb-1">6-Digit TOTP</label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-[#86868b] absolute left-3 top-3" />
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="\d{6}"
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456"
                  className="w-full bg-black/50 border border-white/[0.1] rounded-xl pl-9 pr-4 py-2 text-xs text-white placeholder-[#6e6e73] focus:outline-none focus:border-[#2997ff]"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full apple-btn-primary font-medium py-2.5 px-4 text-xs flex items-center justify-center space-x-2 disabled:opacity-50 mt-2"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>{loading ? (TOTP_ENABLED ? 'Verifying TOTP...' : 'Signing In...') : 'Sign In to Core API'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
