import { Badge, Button, Note, Paragraph, Spinner, Text } from '@contentful/f36-components';
import { useCallback, useEffect, useState } from 'react';
import type { Run, RunSummary } from '../engine';
import { pruneHistory } from '../contentful/history';
import { RunResult } from './RunResult';
import { messageOf, plural, useServices } from './services';

const STATES: Record<RunSummary['state'], { label: string; variant: 'positive' | 'secondary' | 'warning' }> = {
  done: { label: 'Finished', variant: 'positive' },
  undone: { label: 'Undone', variant: 'secondary' },
  stopped: { label: 'Stopped', variant: 'warning' },
  running: { label: 'Didn’t finish', variant: 'warning' },
};

export function HistoryTab({ onAgain }: { onAgain: (run: RunSummary) => void }) {
  const { history, settings } = useServices();
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [open, setOpen] = useState<Run | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await history.list();
      setRuns(list);
      const gone = await pruneHistory(history, list, settings.undoDays);
      if (gone.length) setRuns(list.filter((r) => !gone.includes(r.id)));
    } catch (e) {
      setError(messageOf(e));
      setRuns([]);
    }
  }, [history, settings.undoDays]);
  useEffect(() => void load(), [load]);

  if (open) {
    return (
      <>
        <Button size="small" className="sw-gap" onClick={() => { setOpen(null); void load(); }}>Back to past runs</Button>
        <RunResult run={open} />
      </>
    );
  }
  if (!runs) return <Spinner />;
  return (
    <>
      {error && <Note variant="negative" className="sw-gap" title="Past runs couldn’t be loaded">{error}</Note>}
      {!runs.length && !error && <Paragraph>Nothing has been changed yet. Each run is listed here, so you can undo it or use it again.</Paragraph>}
      {runs.length > 0 && <Paragraph>Runs are kept for {settings.undoDays} days. After that they can’t be undone or used again.</Paragraph>}
      <ul className="sw-rows">
        {runs.map((r) => (
          <li key={r.id}>
            <div>
              <Text as="div" fontWeight="fontWeightDemiBold">{r.title}</Text>
              <Text as="div" fontColor="gray600">
                {new Date(r.startedAt).toLocaleString()}, {plural(r.changeCount, 'change')} in {plural(r.entryCount, 'entry', 'entries')}
              </Text>
            </div>
            <Badge variant={STATES[r.state].variant}>{STATES[r.state].label}</Badge>
            {r.setup && (
              <Button size="small" aria-label={`Use ${r.title} again`} onClick={() => onAgain(r)}>Use again</Button>
            )}
            <Button
              size="small"
              aria-label={`Open ${r.title}`}
              onClick={() => {
                setError(null);
                history.get(r.id).then(setOpen, (e) => setError(messageOf(e)));
              }}
            >
              Open
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}
