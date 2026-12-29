import type { Change, EntryData, EntryPlan } from './types';
import { isCleanLive } from './types';
import type { FieldChange, Scope } from './plan';
import type { TextQuery } from './text';
import { fieldChanges } from './plan';
import { readField, sameValue, writeField } from './values';

/** What the engine needs from Contentful. */
export interface ContentGateway {
  /** Entries that no longer exist are left out of the answer. */
  getEntries(ids: string[]): Promise<EntryData[]>;
  /** Must fail with `kind: 'conflict'` when the version is out of date. */
  saveEntry(entry: EntryData): Promise<EntryData>;
  publishEntry(entry: EntryData): Promise<EntryData>;
  canPublish(entry: EntryData): Promise<boolean>;
}

export class GatewayError extends Error {
  constructor(
    readonly kind: 'conflict' | 'forbidden' | 'missing' | 'invalid' | 'other',
    message: string,
  ) {
    super(message);
  }
}

export type OutcomeStatus = 'waiting' | 'saved' | 'published' | 'skipped' | 'failed' | 'undone' | 'kept';

export interface Outcome {
  status: OutcomeStatus;
  /** The version our last save produced. Publishing only goes ahead if it is still current. */
  version?: number;
  /** Saved, and nothing but our change is waiting to go live. */
  publishable?: boolean;
  /** Its new words are on the website because of this run. */
  live?: boolean;
  reason?: string;
}

export interface RunEntry {
  id: string;
  title: string;
  contentTypeName: string;
  changes: number;
}

/** The before and after of each entry. Written once, before anything is changed. */
export type RunChanges = Record<string, FieldChange[]>;

/** The choices behind a run, kept so that it can be used again. */
export interface RunSetup {
  /** Only for search and replace. Clean-ups are named by the run's `ruleIds`. */
  queries?: TextQuery[];
  /** How version 0.2 stored it, when a run had one replacement. */
  query?: TextQuery;
  scope: Scope;
}

export interface RunSummary {
  id: string;
  kind: 'replace' | 'clean';
  title: string;
  startedAt: string;
  finishedAt?: string;
  state: 'running' | 'done' | 'stopped' | 'undone';
  ruleIds: string[];
  entryCount: number;
  changeCount: number;
  /** Missing from runs made before version 0.2. */
  setup?: RunSetup;
  /** Named runs are kept past the undo period, so their search or clean-up can be used again. */
  savedAs?: string;
  /** Why a run stopped, when nobody asked it to. */
  stopReason?: string;
}

export interface Run extends RunSummary {
  entries: RunEntry[];
  outcomes: Record<string, Outcome>;
}

export interface RunStore {
  /** Saves the undo record. Nothing is changed in Contentful until this succeeds. */
  create(run: Run, changes: RunChanges): Promise<void>;
  update(run: Run): Promise<void>;
  list(): Promise<RunSummary[]>;
  get(id: string): Promise<Run>;
  changes(id: string): Promise<RunChanges>;
  remove(id: string): Promise<void>;
}

export interface Progress {
  done: number;
  total: number;
}

export interface RunControls {
  gateway: ContentGateway;
  store: RunStore;
  onProgress?: (p: Progress) => void;
  shouldStop?: () => boolean;
}

export const EDITED_SINCE_PREVIEW = 'Someone edited this entry after you previewed it, so it was left alone.';
const EDITED_SINCE_RUN = 'This was edited again after the run, so the newer text was kept.';

export function prepareRun(
  plans: EntryPlan[],
  picked: (c: Change) => boolean,
  info: { id: string; kind: Run['kind']; title: string; ruleIds: string[]; now: Date; setup?: RunSetup },
): { run: Run; changes: RunChanges; versions: Record<string, number> } {
  const changes: RunChanges = {};
  const entries: RunEntry[] = [];
  const outcomes: Record<string, Outcome> = {};
  const versions: Record<string, number> = {};
  for (const plan of plans) {
    if (!plan.canEdit) continue;
    const list = fieldChanges(plan, picked);
    if (!list.length) continue;
    changes[plan.entryId] = list;
    versions[plan.entryId] = plan.version;
    outcomes[plan.entryId] = { status: 'waiting' };
    entries.push({
      id: plan.entryId,
      title: plan.title,
      contentTypeName: plan.contentTypeName,
      changes: plan.changes.filter((c) => !c.blocked && picked(c)).length,
    });
  }
  return {
    changes,
    versions,
    run: {
      id: info.id,
      kind: info.kind,
      title: info.title,
      ruleIds: info.ruleIds,
      setup: info.setup,
      startedAt: info.now.toISOString(),
      state: 'running',
      entryCount: entries.length,
      changeCount: entries.reduce((n, e) => n + e.changes, 0),
      entries,
      outcomes,
    },
  };
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Entries are read in groups to save requests. That is safe because Contentful
 * refuses a save when the entry has changed since it was read.
 */
const GROUP = 40;
const AT_ONCE = 3;
/** This many failures in a row mean the connection is gone, not that the entries are wrong. */
const LOST_AFTER = 6;
export const LOST = 'Contentful stopped answering, so this stopped early. Check your connection and try again.';

async function eachEntry(
  run: Run,
  ids: string[],
  controls: RunControls,
  work: (id: string, entry: EntryData) => Promise<Outcome>,
  onError: (id: string, e: unknown) => Outcome,
): Promise<boolean> {
  let done = 0;
  let failures = 0;
  const isLost = () => failures >= LOST_AFTER;
  run.stopReason = undefined;
  for (let i = 0; i < ids.length; i += GROUP) {
    if (controls.shouldStop?.()) return false;
    const group = ids.slice(i, i + GROUP);
    let found = new Map<string, EntryData>();
    let readError: unknown;
    try {
      found = new Map((await controls.gateway.getEntries(group)).map((e) => [e.sys.id, e]));
    } catch (e) {
      readError = e;
    }
    const queue = [...group];
    const worker = async () => {
      while (queue.length && !controls.shouldStop?.() && !isLost()) {
        const id = queue.shift()!;
        try {
          const entry = found.get(id);
          if (!entry) throw readError ?? new GatewayError('missing', 'This entry no longer exists.');
          run.outcomes[id] = await work(id, entry);
          failures = 0;
        } catch (e) {
          if (e instanceof GatewayError && e.kind !== 'other') failures = 0;
          else failures++;
          run.outcomes[id] = onError(id, e);
        }
        controls.onProgress?.({ done: ++done, total: ids.length });
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    if (isLost()) {
      run.stopReason = LOST;
      return false;
    }
    // A missed progress note is harmless: undo compares real content, not this record.
    if (i + GROUP < ids.length) await controls.store.update(run).catch(() => undefined);
    if (queue.length) return false;
  }
  return true;
}

export async function applyRun(
  run: Run,
  changes: RunChanges,
  versions: Record<string, number>,
  publish: boolean,
  controls: RunControls,
): Promise<Run> {
  const { gateway, store } = controls;
  await store.create(run, changes);
  const finished = await eachEntry(
    run,
    run.entries.map((e) => e.id),
    controls,
    async (id, entry) => {
      if (entry.sys.version !== versions[id]) return { status: 'skipped', reason: EDITED_SINCE_PREVIEW };
      const publishable = isCleanLive(entry);
      for (const c of changes[id]) writeField(entry, c.fieldId, c.locale, c.after);
      const saved = await gateway.saveEntry(entry);
      const outcome: Outcome = { status: 'saved', version: saved.sys.version, publishable };
      return publish && publishable ? publishSaved(saved, outcome, gateway) : outcome;
    },
    (_, e) =>
      e instanceof GatewayError && e.kind === 'conflict'
        ? { status: 'skipped', reason: EDITED_SINCE_PREVIEW }
        : { status: 'failed', reason: messageOf(e) },
  );
  run.state = finished ? 'done' : 'stopped';
  run.finishedAt = new Date().toISOString();
  await store.update(run).catch(() => undefined);
  return run;
}

/** Entries a run was meant to change but didn't reach, or couldn't save. */
export const unfinishedIds = (run: Run) =>
  run.state === 'undone' ? [] : run.entries.map((e) => e.id).filter((id) => ['waiting', 'failed'].includes(run.outcomes[id]?.status ?? 'waiting'));

/**
 * Finishes a run that was stopped or cut off. The preview may be long ago, so
 * an entry only changes when every field still holds the text that was shown.
 */
export async function finishRun(run: Run, controls: RunControls): Promise<Run> {
  const { gateway, store } = controls;
  const changes = await store.changes(run.id);
  const finished = await eachEntry(
    run,
    unfinishedIds(run),
    controls,
    async (id, entry) => {
      const holds = (c: FieldChange, v: unknown) => sameValue(readField(entry, c.fieldId, c.locale), v);
      const list = changes[id] ?? [];
      // The save went through last time, but its answer was lost.
      if (list.every((c) => holds(c, c.after))) return { status: 'saved', version: entry.sys.version };
      if (!list.every((c) => holds(c, c.before))) return { status: 'skipped', reason: EDITED_SINCE_PREVIEW };
      const publishable = isCleanLive(entry);
      for (const c of list) writeField(entry, c.fieldId, c.locale, c.after);
      const saved = await gateway.saveEntry(entry);
      return { status: 'saved', version: saved.sys.version, publishable };
    },
    (_, e) =>
      e instanceof GatewayError && e.kind === 'conflict'
        ? { status: 'skipped', reason: EDITED_SINCE_PREVIEW }
        : { status: 'failed', reason: messageOf(e) },
  );
  run.state = finished ? 'done' : 'stopped';
  run.finishedAt = new Date().toISOString();
  await store.update(run).catch(() => undefined);
  return run;
}

async function publishSaved(entry: EntryData, outcome: Outcome, gateway: ContentGateway): Promise<Outcome> {
  try {
    if (!(await gateway.canPublish(entry))) return { ...outcome, reason: 'Saved, but your role can’t publish this entry.' };
    const live = await gateway.publishEntry(entry);
    return { status: outcome.status === 'undone' ? 'undone' : 'published', version: live.sys.version, live: outcome.status !== 'undone' };
  } catch (e) {
    return { ...outcome, reason: `Saved, but not published. ${messageOf(e)}` };
  }
}

/** Entries this run saved that can go live without releasing anyone else's work. */
export const publishableIds = (run: Run) => run.entries.map((e) => e.id).filter((id) => run.outcomes[id]?.publishable);

export async function publishRun(run: Run, controls: RunControls): Promise<Run> {
  const { gateway, store } = controls;
  await eachEntry(
    run,
    publishableIds(run),
    controls,
    async (id, entry) => {
      const outcome = run.outcomes[id];
      if (entry.sys.version !== outcome.version) {
        return { ...outcome, publishable: false, reason: 'Edited again after this run, so it wasn’t published.' };
      }
      return publishSaved(entry, outcome, gateway);
    },
    (id, e) => ({ ...run.outcomes[id], reason: messageOf(e) }),
  );
  await store.update(run).catch(() => undefined);
  return run;
}

/**
 * Puts the old text back, one field at a time, and only where the field still
 * holds what the run wrote. That makes it safe after a crash, a stopped run or
 * someone else's later edit.
 */
export async function undoRun(run: Run, controls: RunControls, onlyIds?: string[]): Promise<Run> {
  const { gateway, store } = controls;
  const changes = await store.changes(run.id);
  // Skipped entries were never touched by this run, whatever they hold now.
  const done = ['undone', 'skipped'];
  const ids = run.entries
    .map((e) => e.id)
    .filter((id) => changes[id] && !done.includes(run.outcomes[id]?.status) && (!onlyIds || onlyIds.includes(id)));

  const finished = await eachEntry(
    run,
    ids,
    controls,
    async (id, entry) => {
      const old = run.outcomes[id];
      const isOurs = (c: FieldChange) => sameValue(readField(entry, c.fieldId, c.locale), c.after);
      const isOld = (c: FieldChange) => sameValue(readField(entry, c.fieldId, c.locale), c.before);
      const ours = changes[id].filter((c) => isOurs(c) && !isOld(c));
      const newer = changes[id].some((c) => !isOurs(c) && !isOld(c));
      if (!ours.length) return newer ? { ...old, status: 'kept', publishable: false, reason: EDITED_SINCE_RUN } : { status: 'undone' };
      // If our change is live, or was the only thing waiting, publishing the old text releases nothing else.
      const onlyOurs = Boolean(old?.publishable) && entry.sys.version === old.version;
      const publishable = !newer && (isCleanLive(entry) || onlyOurs);
      for (const c of ours) writeField(entry, c.fieldId, c.locale, c.before);
      const saved = await gateway.saveEntry(entry);
      return newer
        ? { status: 'kept', version: saved.sys.version, reason: 'Some fields were edited again after the run. Those were kept, and the rest were undone.' }
        : { status: 'undone', version: saved.sys.version, publishable };
    },
    (id, e) => ({
      ...run.outcomes[id],
      reason:
        e instanceof GatewayError && e.kind === 'conflict'
          ? 'Someone is editing this entry right now. Try the undo again in a moment.'
          : messageOf(e),
    }),
  );
  if (finished && !canUndo(run)) run.state = 'undone';
  await store.update(run).catch(() => undefined);
  return run;
}

/** Waiting entries count, because a run that was cut off may have changed them without saying so. */
export const canUndo = (run: Run) =>
  run.entries.some((e) => ['saved', 'published', 'waiting', 'failed'].includes(run.outcomes[e.id]?.status ?? 'waiting'));
