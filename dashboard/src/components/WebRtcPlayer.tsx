import React, { useEffect, useRef, useState } from 'react';

interface WebRtcPlayerProps {
  whepUrl?: string | null;
  fallbackUrl?: string | null;
  label?: string;
}

/**
 * Plays a MediaMTX WebRTC WHEP stream when `whepUrl` is provided,
 * falling back to `fallbackUrl` (image/MP4) when no live WHEP session is active.
 */
export const WebRtcPlayer: React.FC<WebRtcPlayerProps> = ({ whepUrl, fallbackUrl, label }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'error'>('idle');

  useEffect(() => {
    if (!whepUrl) {
      setStatus('idle');
      return;
    }

    let cancelled = false;
    const pc = new RTCPeerConnection();
    setStatus('connecting');

    async function startWhep() {
      try {
        pc.addTransceiver('video', { direction: 'recvonly' });
        pc.addTransceiver('audio', { direction: 'recvonly' });
        pc.ontrack = (ev) => {
          if (videoRef.current && ev.streams[0]) {
            videoRef.current.srcObject = ev.streams[0];
            setStatus('live');
          }
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        const res = await fetch(whepUrl!, {
          method: 'POST',
          headers: { 'Content-Type': 'application/sdp' },
          body: offer.sdp
        });
        if (!res.ok) throw new Error(`WHEP failed (${res.status})`);
        const answerSdp = await res.text();
        if (!cancelled) {
          await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
        }
      } catch {
        if (!cancelled) setStatus('error');
      }
    }

    startWhep();
    return () => {
      cancelled = true;
      pc.close();
    };
  }, [whepUrl]);

  if (whepUrl && status !== 'error') {
    return (
      <div className="relative w-full h-full bg-black">
        <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
        <span className="absolute top-2 left-2 text-[9px] px-2 py-0.5 rounded-full bg-black/70 text-[#30d158] border border-white/10">
          {status === 'live' ? `WEBRTC LIVE • ${label || 'RELAY'}` : 'CONNECTING WHEP...'}
        </span>
      </div>
    );
  }

  if (fallbackUrl?.startsWith('data:image')) {
    return <img src={fallbackUrl} alt={label || 'Drone Feed'} className="w-full h-full object-cover" />;
  }

  return (
    <video
      src={fallbackUrl || undefined}
      autoPlay
      loop
      muted
      playsInline
      className="w-full h-full object-cover"
    />
  );
};
