import { Badge, Button, Heading, Note, Paragraph, Subheading, Text, TextLink } from '@contentful/f36-components';
import { useEffect, useState } from 'react';
import type { Place } from '../contentful/history';
import type { OutcomeStatus, Run } from '../engine';
import { canUndo, finishRun, publishableIds, publishRun, undoRun, unfinishedIds } from '../engine';
import { plainId } from '../contentful/space';
import { Arrive } from './Arrive';
import type { Confirm } from './ConfirmDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { downloadCsv } from './csv';
import { ProgressPanel, useWork } from './work';
import { openItem, plural, useServices } from './services';

const LABELS: Record<OutcomeStatus, string> = {
  waiting: 'Not reached',
  saved: 'Saved, not published',
  published: 'Published',
  skipped: 'Left alone',
  failed: 'Failed',
  undone: 'Undone',
  kept: 'Newer edit kept',
};
const VARIANTS: Record<OutcomeStatus, 'positive' | 'secondary' | 'warning' | 'negative' | 'primary'> = {
  waiting: 'secondary',
  saved: 'primary',
  published: 'positive',
  skipped: 'warning',
  failed: 'negative',
  undone: 'secondary',
  kept: 'warning',
};
const SHOWN = 50;

export function RunResult({ run: first, onBusy }: { run: Run; onBusy: (busy: boolean) => void }) {
  const { sdk, controls, settings, history } = useServices();
  const [run, setRun] = useState(first);
  const [place, setPlace] = useState<Place>('space');
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [shown, setShown] = useState(SHOWN);
  const work = useWork();

  const isBusy = Boolean(work.busy);
  useEffect(() => {
    onBusy(isBusy);
    return () => onBusy(false);
  }, [isBusy, onBusy]);
  useEffect(() => {
    void history.placeOf(run.id).then(setPlace);
  }, [history, run.id]);

  const statusOf = (id: string): OutcomeStatus => run.outcomes[id]?.status ?? 'waiting';
  const count = (...s: OutcomeStatus[]) => run.entries.filter((e) => s.includes(statusOf(e.id))).length;
  const undone = run.state === 'undone';
  const changed = count('saved', 'published');
  const left = count('skipped', 'kept');
  const failed = count('failed');
  const waiting = count('waiting');
  const number = (n: number) => n.toLocaleString('en-US');
  const ready = settings.allowPublish ? publishableIds(run) : [];

  const finish = (next: Run) => {
    setRun({ ...next });
  };
  const undo = (ids?: string[]) =>
    work.start(ids ? 'Undoing one entry' : 'Undoing the run', async (progress, shouldStop) => {
      finish(await undoRun(structuredClone(run), { ...controls, onProgress: progress, shouldStop }, ids));
    });
  const complete = () =>
    work.start('Finishing the run', async (progress, shouldStop) => {
      finish(await finishRun(structuredClone(run), { ...controls, onProgress: progress, shouldStop }));
    });
  const unfinished = unfinishedIds(run).length;
  const publish = () => {
    setConfirm(null);
    void work.start('Publishing', async (progress, shouldStop) => {
      finish(await publishRun(structuredClone(run), { ...controls, onProgress: progress, shouldStop }));
    });
  };

  if (work.busy) return <ProgressPanel work={work} />;

  const heading = undone
    ? 'This run was undone'
    : run.state === 'stopped'
      ? 'This run was stopped partway'
      : run.state === 'running'
        ? 'This run was cut off before it finished'
        : `Done. ${plural(changed, 'entry', 'entries')} changed`;

  return (
    <section>
      <Arrive><Heading as="h2" marginBottom="spacing2Xs">{heading}</Heading></Arrive>
      <Text fontColor="gray600">
        {run.title}, {new Date(run.startedAt).toLocaleString()}
      </Text>
      {work.error && <Note variant="negative" className="sw-gap" title="That didn’t work">{work.error}</Note>}
      <div className="sw-numbers">
        {undone ? (
          <div><b>{number(count('undone'))}</b>put back</div>
        ) : (
          <>
            <div><b>{number(count('published'))}</b>published</div>
            <div><b>{number(count('saved'))}</b>saved, not published</div>
          </>
        )}
        <div><b>{number(left)}</b>left alone</div>
        {failed > 0 && <div><b>{number(failed)}</b>failed</div>}
        {waiting > 0 && <div><b>{number(waiting)}</b>not reached</div>}
      </div>
      {run.stopReason && <Note variant="warning" className="sw-gap">{run.stopReason}</Note>}
      {run.state === 'running' && (
        <Note variant="warning" className="sw-gap">
          The page was probably closed while this was running, so the list below may be out of date. Undo is still safe: it
          checks each entry and only puts back what this run changed.
        </Note>
      )}
      {ready.length > 0 && (
        <Paragraph>
          {undone
            ? `The old words are back in Contentful. ${plural(ready.length, 'live entry still needs', 'live entries still need')} publishing to finish the undo.`
            : `${plural(ready.length, 'live entry is', 'live entries are')} saved with the new words, but your website still shows the old ones.`}
        </Paragraph>
      )}
      {!undone && place !== 'space' && (
        <Note className="sw-gap">
          {place === 'browser'
            ? 'The undo record for this run is kept in this browser only. To undo it, come back on this computer.'
            : 'This browser blocks storage, so undo only works until you close this page.'}
        </Note>
      )}
      <div className="sw-actions sw-gap">
        {ready.length > 0 && (
          <Button
            variant="primary"
            onClick={() =>
              setConfirm({
                title: `Publish ${plural(ready.length, 'entry', 'entries')} now?`,
                action: `Publish ${plural(ready.length, 'entry', 'entries')}`,
                lines: ['They go live on your website right away. Any entry you aren’t allowed to publish stays saved.'],
                publishIds: ready,
              })
            }
          >
            Publish {plural(ready.length, 'entry', 'entries')}
          </Button>
        )}
        {unfinished > 0 && <Button onClick={() => void complete()}>Finish the other {plural(unfinished, 'entry', 'entries')}</Button>}
        {canUndo(run) && <Button onClick={() => void undo()}>Undo this run</Button>}
        <Button variant="transparent" onClick={() => downloadCsv(`swaperoo-${run.startedAt.slice(0, 10)}-${run.id}`, reportRows(run))}>Download report</Button>
      </div>
      <Subheading marginBottom="none">Entries</Subheading>
      <ul className="sw-rows">
        {run.entries.slice(0, shown).map((e) => {
          const status = statusOf(e.id);
          const reason = run.outcomes[e.id]?.reason;
          return (
            <li key={e.id}>
              <div>
                <TextLink as="button" onClick={() => openItem(sdk, e.id)}>{e.title}</TextLink>
                <Text as="div" fontColor="gray600" fontSize="fontSizeS">
                  {e.contentTypeName}, {plural(e.changes, 'change')}
                  {reason ? `. ${reason}` : ''}
                </Text>
              </div>
              <Badge variant={VARIANTS[status]}>{LABELS[status]}</Badge>
              {(status === 'saved' || status === 'published') && (
                <Button size="small" aria-label={`Undo ${e.title}`} onClick={() => void undo([e.id])}>Undo</Button>
              )}
            </li>
          );
        })}
      </ul>
      {run.entries.length > shown && (
        <Button size="small" onClick={() => setShown(shown + SHOWN)}>Show more</Button>
      )}
      {confirm && <ConfirmDialog confirm={confirm} onCancel={() => setConfirm(null)} onConfirm={publish} />}
    </section>
  );
}

const reportRows = (run: Run) => [
  ['Entry', 'Content type', 'Entry ID', 'Changes', 'Result', 'Note'],
  ...run.entries.map((e) => {
    const o = run.outcomes[e.id];
    return [e.title, e.contentTypeName, plainId(e.id), e.changes, LABELS[o?.status ?? 'waiting'], o?.reason ?? ''];
  }),
];
