import { Badge, Button, Note, Paragraph, Spinner, Subheading, Text, TextInput } from '@contentful/f36-components';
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

export function HistoryTab({ onAgain, onBusy }: { onAgain: (run: RunSummary) => void; onBusy: (busy: boolean) => void }) {
  const { history, settings } = useServices();
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [open, setOpen] = useState<Run | null>(null);
  const [naming, setNaming] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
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

  const rename = async (id: string, savedAs: string | undefined) => {
    setError(null);
    setNaming(null);
    try {
      await history.update({ ...(await history.get(id)), savedAs });
      setRuns((list) => list && list.map((r) => (r.id === id ? { ...r, savedAs } : r)));
    } catch (e) {
      setError(`That couldn’t be saved. ${messageOf(e)}`);
    }
  };

  useEffect(() => {
    onBusy(busy);
    return () => onBusy(false);
  }, [busy, onBusy]);

  if (open) {
    return (
      <>
        <Button size="small" className="sw-gap" isDisabled={busy} onClick={() => { setOpen(null); void load(); }}>Back to past runs</Button>
        <RunResult run={open} onBusy={setBusy} />
      </>
    );
  }
  if (!runs) return <Spinner />;
  const row = (r: RunSummary) => (
    <li key={r.id}>
      <div>
        <Text as="div" fontWeight="fontWeightDemiBold">{r.savedAs ?? r.title}</Text>
        <Text as="div" fontColor="gray600">
          {r.savedAs && `${r.title}. `}
          {new Date(r.startedAt).toLocaleString()}, {plural(r.changeCount, 'change')} in {plural(r.entryCount, 'entry', 'entries')}
        </Text>
      </div>
      <Badge variant={STATES[r.state].variant}>{STATES[r.state].label}</Badge>
      {r.setup && <Button size="small" aria-label={`Use again: ${r.savedAs ?? r.title}`} onClick={() => onAgain(r)}>Use again</Button>}
      {r.setup && r.state !== 'running' && (
        <Button
          size="small"
          aria-label={`${r.savedAs ? 'Stop saving' : 'Save'} ${r.savedAs ?? r.title}`}
          onClick={() => (r.savedAs ? void rename(r.id, undefined) : setNaming({ id: r.id, name: r.title }))}
        >
          {r.savedAs ? 'Stop saving' : 'Save'}
        </Button>
      )}
      <Button
        size="small"
        aria-label={`Open ${r.savedAs ?? r.title}`}
        onClick={() => {
          setError(null);
          history.get(r.id).then(setOpen, (e) => setError(messageOf(e)));
        }}
      >
        Open
      </Button>
      {naming?.id === r.id && (
        <form
          className="sw-naming"
          onSubmit={(e) => {
            e.preventDefault();
            if (naming.name.trim()) void rename(r.id, naming.name.trim().slice(0, 100));
          }}
        >
          <TextInput size="small" aria-label="Name for this run" value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.target.value })} autoFocus />
          <Button size="small" type="submit" variant="primary" isDisabled={!naming.name.trim()}>Save name</Button>
          <Button size="small" variant="transparent" onClick={() => setNaming(null)}>Cancel</Button>
        </form>
      )}
    </li>
  );
  return (
    <>
      {error && <Note variant="negative" className="sw-gap" title={runs.length ? 'That didn’t work' : 'Past runs couldn’t be loaded'}>{error}</Note>}
      {!runs.length && !error && <Paragraph>Nothing has been changed yet. Each run is listed here, so you can undo it or use it again.</Paragraph>}
      {runs.length > 0 && <Paragraph>Runs are kept for {settings.undoDays} days. After that they can’t be undone or used again, unless you save them under a name.</Paragraph>}
      {[true, false].map((saved) => {
        const list = runs.filter((r) => Boolean(r.savedAs) === saved);
        if (!list.length) return null;
        return (
          <section key={String(saved)} className="sw-gap">
            {runs.some((r) => r.savedAs) && <Subheading marginBottom="none">{saved ? 'Saved' : 'Other runs'}</Subheading>}
            <ul className="sw-rows">{list.map(row)}</ul>
          </section>
        );
      })}
    </>
  );
}
