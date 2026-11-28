import { useEffect, useRef, type VideoHTMLAttributes } from 'react';

/** <video> bound to a MediaStream. */
export function StreamVideo({ stream, mirror, ...rest }: { stream: MediaStream | null; mirror?: boolean } & VideoHTMLAttributes<HTMLVideoElement>) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    if (stream) el.play().catch(() => {});
  }, [stream]);
  return <video ref={ref} autoPlay playsInline {...rest} style={{ ...rest.style, transform: mirror ? 'scaleX(-1)' : undefined }} />;
}
