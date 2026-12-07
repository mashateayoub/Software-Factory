import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

/**
 * Press-and-hold control for consequential decisions (approving a merge). Approving is a deliberate
 * act, so a click is not enough: hold the pointer, Space or Enter until the lever fills.
 */
export function HoldLever(props: {
  label: string;
  onConfirm: () => void;
  durationMs?: number;
  disabled?: boolean;
  tone?: 'clear' | 'stop';
}) {
  const duration = props.durationMs ?? 900;
  const [progress, setProgress] = useState(0);
  const frame = useRef<number | null>(null);
  const started = useRef<number | null>(null);

  const stop = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    started.current = null;
    setProgress(0);
  };
  const start = () => {
    if (props.disabled || started.current !== null) return;
    started.current = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - (started.current ?? now)) / duration);
      setProgress(p);
      if (p >= 1) {
        stop();
        props.onConfirm();
      } else frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };
  // Cancel any running hold on unmount.
  useEffect(() => stop, []);

  const isKey = (e: KeyboardEvent) => e.key === ' ' || e.key === 'Enter';
  return (
    <button
      type="button"
      className={`lever lever--${props.tone ?? 'clear'}`}
      style={{ '--p': progress } as React.CSSProperties}
      disabled={props.disabled}
      aria-label={`${props.label} (press and hold)`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onKeyDown={(e) => {
        if (!isKey(e)) return;
        e.preventDefault();
        if (!e.repeat) start();
      }}
      onKeyUp={(e) => isKey(e) && stop()}
      onBlur={stop}
    >
      <span className="lever__fill" aria-hidden="true" />
      <span className="lever__label">{progress > 0 ? 'Keep holding…' : props.label}</span>
    </button>
  );
}
