import { Button, Heading, Note, Paragraph, Text } from '@contentful/f36-components';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Change, ContentTypeDef, EntryData, EntryPlan, Run, RunSetup } from '../engine';
import { applyRun, combinedProblems, fieldKey, isAddressChange, prepareRun, tickedByDefault } from '../engine';
import { Arrive } from './Arrive';
import { ChangeList } from './ChangeList';
import type { Confirm } from './ConfirmDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { RunResult } from './RunResult';
import { newRunId, plural, useServices } from './services';
import { ProgressPanel, useWork } from './work';

/** What to look for. Search and Clean up each build one of these; everything after is shared. */
export interface Job {
  kind: Run['kind'];
  /** Names the run in the history, such as “Starter Plan” to “Everyday Plan”. */
  title: string;
  ruleIds: string[];
  setup: RunSetup;
  contentTypes: string[];
  find: (entry: EntryData, type: ContentTypeDef) => EntryPlan | null;
  /** Save as soon as the scan ends. Only for clean-up rules that were previewed before. */
  withoutReview?: boolean;
  note?: string;
}

/** At the pace the request queue allows. */
const SAVES_A_MINUTE = 350;

/** What the person ticked or unticked, by entry and then by change. */
type Picks = Map<string, Map<string, boolean>>;

interface Count {
  /** Fields whose ticked changes break a rule together. */
  problems: Map<string, string>;
  /** Changes that are ticked and can be saved. */
  ready: Set<string>;
  addresses: number;
}

interface Props {
  job: Job | null;
  /** The form is hidden while results are on screen. */
  children: ReactNode;
  /** False while another tab is on screen. */
  isOpen: boolean;
  onBusy: (busy: boolean) => void;
  onReset: () => void;
  /** Something was saved, so earlier counts are out of date. */
  onSaved?: () => void;
}

export function Workflow({ job, children, isOpen, onBusy, onReset, onSaved }: Props) {
  const { space, controls, settings, typeById } = useServices();
  const [plans, setPlans] = useState<EntryPlan[] | null>(null);
  const [cutShort, setCutShort] = useState(false);
  const [picks, setPicks] = useState<Picks>(new Map());
  const [confirm, setConfirm] = useState<(Confirm & { publish: boolean }) | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const work = useWork();
  const started = useRef<Job | null>(null);
  const saved = useRef(onSaved);
  saved.current = onSaved;
  const [resultBusy, setResultBusy] = useState(false);
  const isBusy = Boolean(work.busy) || resultBusy;

  useEffect(() => onBusy(isBusy), [isBusy, onBusy]);

  const isPicked = useCallback((c: Change) => !c.blocked && (picks.get(c.entryId)?.get(c.id) ?? tickedByDefault(c)), [picks]);

  /**
   * What is ticked in each entry. Kept per entry, so one tick in a run of
   * many thousands of changes only recounts the entry it belongs to.
   */
  const counted = useRef(new WeakMap<EntryPlan, { picks: Map<string, boolean> | undefined; count: Count }>());
  const countOf = useCallback(
    (plan: EntryPlan): Count => {
      const mine = picks.get(plan.entryId);
      const known = counted.current.get(plan);
      if (known && known.picks === mine) return known.count;
      const type = typeById.get(plan.contentTypeId);
      const problems = type && plan.changes.length > 1 ? combinedProblems(plan, type, isPicked) : new Map<string, string>();
      const ready = plan.canEdit ? plan.changes.filter((c) => isPicked(c) && !problems.has(fieldKey(c.fieldId, c.locale))) : [];
      const count = { problems, ready: new Set(ready.map((c) => c.id)), addresses: ready.filter(isAddressChange).length };
      counted.current.set(plan, { picks: mine, count });
      return count;
    },
    [picks, isPicked, typeById],
  );

  // The list may hold only part of an entry's changes, but a problem comes from all of them together.
  const byEntry = useMemo(() => new Map((plans ?? []).map((plan) => [plan.entryId, plan])), [plans]);
  const problemsOf = useCallback((shown: EntryPlan) => countOf(byEntry.get(shown.entryId) ?? shown).problems, [byEntry, countOf]);

  const readyOf = useCallback((plan: EntryPlan) => countOf(plan).ready, [countOf]);

  const totals = useMemo(() => {
    const t = { changes: 0, addresses: 0, entries: 0, found: 0, publishIds: [] as string[], live: 0, waiting: 0, drafts: 0 };
    for (const plan of plans ?? []) {
      t.found += plan.changes.length;
      const { ready, addresses } = countOf(plan);
      if (!ready.size) continue;
      t.addresses += addresses;
      t.changes += ready.size;
      t.entries++;
      if (plan.status === 'draft') t.drafts++;
      else if (!plan.cleanLive) t.waiting++;
      else t.live++;
      if (plan.cleanLive && plan.canPublish) t.publishIds.push(plan.entryId);
    }
    return t;
  }, [plans, countOf]);

  const apply = useCallback(
    async (list: EntryPlan[], ready: (c: Change) => boolean, theJob: Job, publish: boolean) => {
      const { run: next, changes, versions } = prepareRun(list, ready, { id: newRunId(), kind: theJob.kind, title: theJob.title, ruleIds: theJob.ruleIds, setup: theJob.setup, now: new Date() });
      if (!next.entryCount) return;
      saved.current?.();
      await work.start(publish ? 'Saving and publishing' : 'Saving changes', async (onProgress, shouldStop) => {
        setRun(await applyRun(next, changes, versions, publish, { ...controls, onProgress, shouldStop }));
      });
    },
    [controls, work.start],
  );

  // A new job object means the person pressed the button, so start looking.
  useEffect(() => {
    if (!job || started.current === job) return;
    started.current = job;
    setPlans(null);
    setRun(null);
    setPicks(new Map());
    void (async () => {
      const found: EntryPlan[] = [];
      let stopped = false;
      let finished = false;
      await work.start('Checking your content', async (onProgress, shouldStop) => {
        if (job.contentTypes.length) {
          await space.scan(
            job.contentTypes,
            async (entry) => {
              const type = typeById.get(entry.sys.contentType.sys.id);
              const plan = type && job.find(entry, type);
              if (!plan) return;
              await space.addPermissions(plan, entry, settings.allowPublish);
              found.push(plan);
            },
            (done, total) => onProgress({ done, total }),
            shouldStop,
          );
        }
        stopped = shouldStop();
        finished = true;
      });
      if (!finished) return;
      found.sort((a, b) => a.title.localeCompare(b.title));
      setCutShort(stopped);
      setPlans(found);
      if (job.withoutReview && !stopped) await apply(found, tickedByDefault, job, false);
    })();
  }, [job, space, settings.allowPublish, typeById, work.start, apply]);

  const reset = () => {
    started.current = null;
    setPlans(null);
    setRun(null);
    onReset();
  };
  // Another tab may undo or finish this run, so its result is not kept. A preview is.
  useEffect(() => {
    if (!isOpen && run) reset();
  }, [isOpen]);
  const pick = useCallback((changes: Change[], on: boolean) =>
    setPicks((old) => {
      const next = new Map(old);
      const copied = new Set<string>();
      for (const c of changes) {
        if (!copied.has(c.entryId)) {
          copied.add(c.entryId);
          next.set(c.entryId, new Map(next.get(c.entryId)));
        }
        next.get(c.entryId)!.set(c.id, on);
      }
      return next;
    }), []);

  if (work.busy) return <ProgressPanel work={work} />;
  if (run) {
    return (
      <>
        <RunResult run={run} onBusy={setResultBusy} />
        {!resultBusy && (
          <div className="sw-foot">
            <Button onClick={reset}>Start again</Button>
          </div>
        )}
      </>
    );
  }

  const ask = (publish: boolean) => {
    if (!job) return;
    const n = plural(totals.changes, 'change');
    const live = totals.publishIds.length;
    const lines = [`${n} in ${plural(totals.entries, 'entry', 'entries')} will be saved.`];
    if (totals.addresses) lines.push(`This includes ${plural(totals.addresses, 'page or link address', 'page and link addresses')}. Links to the old addresses may stop working.`);
    if (totals.found > totals.changes) lines.push(`${plural(totals.found - totals.changes, 'other', 'others')} will be left alone.`);
    if (publish) {
      lines.push(`${plural(live, 'live entry goes', 'live entries go')} out on your website right away.`);
      if (totals.waiting) lines.push(`${plural(totals.waiting, 'entry has', 'entries have')} someone’s unpublished edits, so ${totals.waiting === 1 ? 'it is' : 'they are'} only saved.`);
      if (totals.drafts) lines.push(`${plural(totals.drafts, 'draft stays', 'drafts stay')} unpublished.`);
      if (totals.live > live) lines.push(`${plural(totals.live - live, 'live entry', 'live entries')} can’t be published with your role, so ${totals.live - live === 1 ? 'it is' : 'they are'} only saved.`);
    } else {
      lines.push('Your website stays as it is until someone publishes.');
    }
    const minutes = Math.round((totals.entries + (publish ? live : 0)) / SAVES_A_MINUTE);
    if (minutes > 0) lines.push(`This takes about ${plural(minutes, 'minute')}. Keep the page open until it’s done.`);
    setConfirm({
      publish,
      title: publish ? `Save and publish ${n}?` : `Save ${n}?`,
      action: publish ? `Publish ${plural(live, 'entry', 'entries')}` : `Save ${n}`,
      lines,
      publishIds: publish ? totals.publishIds : [],
    });
  };

  return (
    <>
      {!plans && children}
      {work.error && (
        <Note variant="negative" className="sw-gap" title="That didn’t work">
          {work.error}
        </Note>
      )}
      {plans && !plans.length && (
        <section className="sw-gap">
          <Arrive><Heading as="h2">{job?.kind === 'clean' ? 'Everything is already tidy' : 'No matches'}</Heading></Arrive>
          <Paragraph>
            {cutShort
              ? 'You stopped before every entry was checked.'
              : job?.kind === 'clean'
                ? 'These clean-ups found nothing to change in the content you chose.'
                : 'Try other words, turn off “Whole words only”, or include more content types and languages.'}
          </Paragraph>
          <Button onClick={reset}>Go back</Button>
        </section>
      )}
      {plans && plans.length > 0 && (
        <>
          <div className="sw-between">
            <Text fontWeight="fontWeightDemiBold">{job?.title}</Text>
            <Button size="small" onClick={reset}>Change {job?.kind === 'clean' ? 'clean-up' : 'search'}</Button>
          </div>
          {job?.note && <Note className="sw-gap">{job.note}</Note>}
          {cutShort && (
            <Note variant="warning" className="sw-gap">
              You stopped before every entry was checked, so there may be more matches than these.
            </Note>
          )}
          <ChangeList noun={job?.kind === 'clean' ? ['possible change', 'possible changes'] : ['match', 'matches']} plans={plans} isPicked={isPicked} problemsOf={problemsOf} readyOf={readyOf} onPick={pick} />
          <div className="sw-foot sw-between">
            <Text>
              <b>{plural(totals.changes, 'change')}</b> ready in {plural(totals.entries, 'entry', 'entries')}
            </Text>
            <div className="sw-actions">
              {totals.publishIds.length > 0 && <Button onClick={() => ask(true)}>Save and publish</Button>}
              <Button variant="primary" isDisabled={!totals.changes} onClick={() => ask(false)}>
                Save {plural(totals.changes, 'change')}
              </Button>
            </div>
          </div>
        </>
      )}
      {confirm && (
        <ConfirmDialog
          confirm={confirm}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const { publish } = confirm;
            setConfirm(null);
            if (!plans || !job) return;
            const ready = new Set(plans.flatMap((plan) => [...countOf(plan).ready]));
            void apply(plans, (c) => ready.has(c.id), job, publish);
          }}
        />
      )}
    </>
  );
}
