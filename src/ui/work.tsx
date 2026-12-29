import { Button, Heading, Paragraph } from '@contentful/f36-components';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Progress } from '../engine';
import { messageOf, plural } from './services';

export interface Work {
  busy: { label: string; progress: Progress | null; stopping: boolean } | null;
  error: string | null;
  start: (label: string, job: (onProgress: (p: Progress) => void, shouldStop: () => boolean) => Promise<void>) => Promise<void>;
  stop: () => void;
}

/** Runs one long job at a time, with progress, a stop button and a warning before the page closes. */
export function useWork(): Work {
  const [busy, setBusy] = useState<Work['busy']>(null);
  const [error, setError] = useState<string | null>(null);
  const stopped = useRef(false);

  const start = useCallback<Work['start']>(async (label, job) => {
    stopped.current = false;
    setError(null);
    setBusy({ label, progress: null, stopping: false });
    try {
      await job((progress) => setBusy((b) => b && { ...b, progress }), () => stopped.current);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }, []);
  const stop = useCallback(() => {
    stopped.current = true;
    setBusy((b) => b && { ...b, stopping: true });
  }, []);

  const isBusy = Boolean(busy);
  useEffect(() => {
    if (!isBusy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isBusy]);
  // Leaving the screen stops the work at the next entry, so nothing keeps changing out of sight.
  useEffect(() => () => void (stopped.current = true), []);

  return { busy, error, start, stop };
}

export function ProgressPanel({ work, unit = ['entry', 'entries'] }: { work: Work; unit?: [string, string] }) {
  if (!work.busy) return null;
  const { label, progress, stopping } = work.busy;
  return (
    <section aria-live="polite" className="sw-gap">
      <Heading as="h2">{label}</Heading>
      <progress aria-label={label} {...(progress ? { value: progress.done, max: Math.max(1, progress.total) } : {})} />
      <Paragraph marginTop="spacingXs">
        {progress ? `${progress.done.toLocaleString('en-US')} of ${plural(progress.total, ...unit)}` : 'Starting…'}. Keep this page open.
      </Paragraph>
      <Button onClick={work.stop} isDisabled={stopping}>{stopping ? 'Stopping…' : 'Stop'}</Button>
    </section>
  );
}
