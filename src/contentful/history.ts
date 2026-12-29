import type { CMAClient } from '@contentful/app-sdk';
import type { ContentFields, ContentTypeProps, EntryProps } from 'contentful-management';
import type { Run, RunChanges, RunStore, RunSummary } from '../engine';
import { GatewayError } from '../engine';
import { toGatewayError } from './errors';
import type { RequestQueue } from './queue';
import { RUN_TYPE_ID } from './space';

/** Contentful allows 2 MB an entry. Records are split well before that. */
const PART_BYTES = 900_000;
const PAGE_OF_RUNS = 100;
const LISTED_RUNS = 500;

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

export function splitChanges(changes: RunChanges, max = PART_BYTES): RunChanges[] {
  const parts: RunChanges[] = [];
  let size = Infinity;
  for (const [id, list] of Object.entries(changes)) {
    const n = bytes(list) + id.length + 4;
    if (size + n > max) {
      parts.push({});
      size = 0;
    }
    parts.at(-1)![id] = list;
    size += n;
  }
  return parts;
}

const summaryOf = ({ entries: _, outcomes: __, ...summary }: Run): RunSummary => summary;

const RUN_FIELDS = [
  { id: 'title', name: 'Title', type: 'Symbol' },
  { id: 'runId', name: 'Run ID', type: 'Symbol' },
  { id: 'part', name: 'Part', type: 'Integer' },
  { id: 'summary', name: 'Summary', type: 'Object' },
  { id: 'results', name: 'Results', type: 'Object' },
  { id: 'changes', name: 'Before and after', type: 'Object' },
].map((f) => ({ ...f, required: false, localized: false, disabled: false, omitted: false })) as ContentFields[];

/** Adds the content type that holds undo records. Safe to call again. */
export async function ensureRunType(cma: CMAClient): Promise<void> {
  const params = { contentTypeId: RUN_TYPE_ID };
  let type: ContentTypeProps | undefined;
  try {
    type = await cma.contentType.get(params);
  } catch (e) {
    const error = toGatewayError(e);
    if (error.kind !== 'missing') throw error;
  }
  try {
    const missing = RUN_FIELDS.filter((f) => !type?.fields.some((x) => x.id === f.id));
    if (!type) {
      type = await cma.contentType.createWithId(params, {
        name: 'Swaperoo run',
        description: 'Undo records kept by the Swaperoo app. Please don’t edit or delete these by hand.',
        displayField: 'title',
        fields: RUN_FIELDS,
      });
    } else if (missing.length) {
      type = await cma.contentType.update(params, { ...type, fields: [...type.fields, ...missing] });
    }
    const { version, publishedVersion } = type.sys;
    if (!publishedVersion || version > publishedVersion + 1) await cma.contentType.publish(params, type);
  } catch (e) {
    throw toGatewayError(e);
  }
}

/** Keeps undo records as entries in the space, so colleagues can see and undo each other's runs. */
export class SpaceHistory implements RunStore {
  constructor(
    private readonly cma: CMAClient,
    private readonly queue: RequestQueue,
    private readonly locale: string,
  ) {}

  private async ask<T>(kind: 'read' | 'write', request: () => Promise<T>): Promise<T> {
    try {
      return await this.queue.send(kind, request);
    } catch (e) {
      throw toGatewayError(e);
    }
  }

  private entryId = (runId: string, part: number) => `swaperoo-${runId}-${part}`;
  private wrap = (fields: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { [this.locale]: v }]));
  private value = <T>(entry: EntryProps, field: string): T | undefined =>
    Object.values((entry.fields[field] ?? {}) as Record<string, T>)[0];

  private put(runId: string, part: number, fields: Record<string, unknown>) {
    const params = { contentTypeId: RUN_TYPE_ID, entryId: this.entryId(runId, part) };
    return this.ask('write', () => this.cma.entry.createWithId(params, { fields: this.wrap({ ...fields, runId, part }) }));
  }

  private heading = (run: Run) => ({
    title: `${run.title} (${run.startedAt.slice(0, 10)})`.slice(0, 250),
    summary: summaryOf(run),
    results: { entries: run.entries, outcomes: run.outcomes },
  });

  async create(run: Run, changes: RunChanges): Promise<void> {
    const parts = splitChanges(changes);
    let made = 0;
    try {
      for (const [i, part] of parts.entries()) {
        await this.put(run.id, i + 1, { title: `${run.title}, part ${i + 1}`.slice(0, 250), changes: part });
        made++;
      }
      // The first part goes in last, so a run that shows up in the list is always complete.
      await this.put(run.id, 0, this.heading(run));
    } catch (e) {
      for (let i = 1; i <= made; i++) await this.drop(this.entryId(run.id, i)).catch(() => undefined);
      throw e;
    }
  }

  async update(run: Run): Promise<void> {
    const params = { entryId: this.entryId(run.id, 0) };
    const entry = await this.ask('read', () => this.cma.entry.get(params));
    const fields = { ...entry.fields, ...this.wrap(this.heading(run)) };
    await this.ask('write', () => this.cma.entry.update(params, { ...entry, fields }));
  }

  async list(): Promise<RunSummary[]> {
    const items: EntryProps[] = [];
    for (;;) {
      const page = await this.ask('read', () =>
        this.cma.entry.getMany({
          query: { content_type: RUN_TYPE_ID, 'fields.part': 0, order: '-sys.createdAt', skip: items.length, limit: PAGE_OF_RUNS, select: 'sys,fields.summary' },
        }),
      );
      items.push(...page.items);
      if (!page.items.length || items.length >= Math.min(page.total, LISTED_RUNS)) break;
    }
    return items.flatMap((e) => this.value<RunSummary>(e, 'summary') ?? []);
  }

  async get(id: string): Promise<Run> {
    const entry = await this.ask('read', () => this.cma.entry.get({ entryId: this.entryId(id, 0) }));
    const summary = this.value<RunSummary>(entry, 'summary');
    const results = this.value<Pick<Run, 'entries' | 'outcomes'>>(entry, 'results');
    if (!summary || !results) throw new GatewayError('missing', 'This run’s record is incomplete.');
    return { ...summary, ...results };
  }

  private async parts(id: string): Promise<EntryProps[]> {
    const out: EntryProps[] = [];
    // One at a time, because a single part can be close to Contentful's limit for an answer.
    for (;;) {
      const page = await this.ask('read', () =>
        this.cma.entry.getMany({
          query: { content_type: RUN_TYPE_ID, 'fields.runId': id, 'fields.part[gte]': 1, order: 'fields.part', skip: out.length, limit: 1 },
        }),
      );
      out.push(...page.items);
      if (!page.items.length || out.length >= page.total) return out;
    }
  }

  async changes(id: string): Promise<RunChanges> {
    const parts = await this.parts(id);
    return Object.assign({}, ...parts.map((e) => this.value<RunChanges>(e, 'changes') ?? {})) as RunChanges;
  }

  private drop = (entryId: string) => this.ask('write', () => this.cma.entry.delete({ entryId }));

  async remove(id: string): Promise<void> {
    for (const part of await this.parts(id)) await this.drop(part.sys.id);
    await this.drop(this.entryId(id, 0));
  }
}

interface StoredRun {
  scope: string;
  id: string;
  run: Run;
  changes: RunChanges;
}

/** Keeps undo records in this browser. Falls back to memory when the browser blocks storage. */
export class BrowserHistory implements RunStore {
  private memory = new Map<string, StoredRun>();
  private db: Promise<IDBDatabase | null> | null = null;

  /** `scope` keeps the runs of different spaces and environments apart. */
  constructor(private readonly scope: string) {}

  private open(): Promise<IDBDatabase | null> {
    this.db ??= new Promise((resolve) => {
      try {
        const request = indexedDB.open('swaperoo', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('runs', { keyPath: ['scope', 'id'] });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.db;
  }

  /** False when records only last until the page closes. */
  async lasts(): Promise<boolean> {
    return Boolean(await this.open());
  }

  private async use<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
    const db = await this.open();
    if (!db) return undefined;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('runs', mode);
      const request = work(tx.objectStore('runs'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(new GatewayError('other', 'This browser has no room left for undo records.'));
    });
  }

  private async read(id: string): Promise<StoredRun> {
    const stored = this.memory.get(id) ?? (await this.use<StoredRun>('readonly', (s) => s.get([this.scope, id])));
    if (!stored) throw new GatewayError('missing', 'This run isn’t stored in this browser.');
    return structuredClone(stored);
  }

  private async write(stored: StoredRun): Promise<void> {
    if (await this.open()) await this.use('readwrite', (s) => s.put(stored));
    else this.memory.set(stored.id, structuredClone(stored));
  }

  create = (run: Run, changes: RunChanges) => this.write({ scope: this.scope, id: run.id, run, changes });
  update = async (run: Run) => this.write({ ...(await this.read(run.id)), run });
  get = async (id: string) => (await this.read(id)).run;
  changes = async (id: string) => (await this.read(id)).changes;

  async list(): Promise<RunSummary[]> {
    const stored = (await this.use<StoredRun[]>('readonly', (s) => s.getAll(IDBKeyRange.bound([this.scope], [this.scope, []])))) ?? [];
    return [...stored, ...this.memory.values()]
      .map((s) => summaryOf(s.run))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async remove(id: string): Promise<void> {
    this.memory.delete(id);
    await this.use('readwrite', (s) => s.delete([this.scope, id]));
  }
}

export type Place = 'space' | 'browser' | 'page';

/**
 * Uses the space when it can, and this browser when the person's role can't
 * save records in the space. Either way there is always an undo.
 */
export class History implements RunStore {
  private places = new Map<string, RunStore>();

  constructor(
    private readonly space: RunStore | null,
    private readonly browser: BrowserHistory,
  ) {}

  private storeOf = (id: string) => this.places.get(id) ?? this.space ?? this.browser;

  async placeOf(id: string): Promise<Place> {
    if (this.storeOf(id) !== this.browser) return 'space';
    return (await this.browser.lasts()) ? 'browser' : 'page';
  }

  async create(run: Run, changes: RunChanges): Promise<void> {
    if (this.space) {
      try {
        await this.space.create(run, changes);
        this.places.set(run.id, this.space);
        return;
      } catch (e) {
        const kind = e instanceof GatewayError ? e.kind : 'other';
        if (kind !== 'forbidden' && kind !== 'missing') throw new GatewayError(kind, `The undo record couldn’t be saved, so nothing was changed. ${(e as Error).message}`);
      }
    }
    await this.browser.create(run, changes);
    this.places.set(run.id, this.browser);
  }

  async list(): Promise<RunSummary[]> {
    const local = await this.browser.list().catch(() => []);
    const shared = this.space
      ? await this.space.list().catch((e: unknown) => {
          // Someone who can't read shared records can still see their own.
          if (e instanceof GatewayError && (e.kind === 'forbidden' || e.kind === 'missing' || e.kind === 'invalid')) return [];
          throw e;
        })
      : [];
    for (const r of local) this.places.set(r.id, this.browser);
    for (const r of shared) this.places.set(r.id, this.space!);
    return [...shared, ...local].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  update = (run: Run) => this.storeOf(run.id).update(run);
  get = (id: string) => this.storeOf(id).get(id);
  changes = (id: string) => this.storeOf(id).changes(id);
  remove = (id: string) => this.storeOf(id).remove(id);
}

const PRUNE_AT_ONCE = 5;

/** Deletes a few records that are past the undo period. Someone else's visit gets the rest. */
export async function pruneHistory(store: RunStore, runs: RunSummary[], days: number, now = Date.now()): Promise<string[]> {
  const cutoff = now - days * 86_400_000;
  const old = runs.filter((r) => !r.savedAs && Date.parse(r.startedAt) < cutoff).slice(0, PRUNE_AT_ONCE);
  const gone: string[] = [];
  for (const r of old) {
    try {
      await store.remove(r.id);
      gone.push(r.id);
    } catch {
      // This role may not be allowed to delete. The record simply stays.
    }
  }
  return gone;
}
