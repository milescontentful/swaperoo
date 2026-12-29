import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';

/** Moves the keyboard and screen reader to what just appeared, because the button that was pressed is gone. */
export function Arrive({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return <div ref={ref} tabIndex={-1} className="sw-arrive">{children}</div>;
}
