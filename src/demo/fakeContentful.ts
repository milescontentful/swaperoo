/**
 * A small stand-in for Contentful, for the demo and the screen tests. It keeps
 * versions, refuses out-of-date saves and answers the queries Swaperoo makes.
 */
import type { KnownAppSDK } from '@contentful/app-sdk';
import type { EntryData } from '../engine';

type Json = Record<string, any>;

const clone = <T>(v: T): T => structuredClone(v);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Errors cross into an app as JSON in the message, so the fake does the same. */
const fail = (status: number, name: string, message = name) => Object.assign(new Error(JSON.stringify({ status, message, sys: { type: 'Error', id: name } })), { code: name });

const links = (value: unknown): string[] => {
  if (!value || typeof value !== 'object') return [];
  const v = value as Json;
  if (v.sys?.type === 'Link') return v.sys.linkType === 'Entry' ? [v.sys.id] : [];
  return Object.values(v).flatMap(links);
};

export interface FakeOptions {
  entries: EntryData[];
  contentTypes: Json[];
  tags?: Json[];
  editorInterfaces?: Json[];
  locales?: { default: string; names: Record<string, string> };
  parameters?: unknown;
  delay?: number;
}

export class FakeContentful {
  entries = new Map<string, EntryData>();
  contentTypes = new Map<string, Json>();
  mayPublish = true;
  /** Entry ids this person can't edit. */
  locked = new Set<string>();
  /** Set to refuse new undo records, as a restricted role would. */
  refuseRecords = false;
  calls: string[] = [];
  opened: unknown[] = [];
  notices: string[] = [];
  parameters: unknown;
  editorState: Json | null = null;
  installed: boolean;
  configure: (() => unknown) | null = null;
  private configured: ((e: null) => void) | null = null;

  constructor(private readonly o: FakeOptions) {
    for (const e of o.entries) this.entries.set(e.sys.id, clone(e));
    for (const t of o.contentTypes) this.contentTypes.set(t.sys.id, clone(t));
    this.parameters = o.parameters ?? null;
    this.installed = Boolean(o.parameters);
  }

  private async call<T>(name: string, work: () => T): Promise<T> {
    this.calls.push(name);
    await wait(this.o.delay ?? 0);
    return clone(work());
  }

  private list(items: Json[], q: Json = {}) {
    const skip = q.skip ?? 0;
    const limit = q.limit ?? 100;
    return { items: items.slice(skip, skip + limit), total: items.length, skip, limit, sys: { type: 'Array' } };
  }

  private query(q: Json) {
    const field = (e: Json, id: string) => Object.values(e.fields[id] ?? {})[0] as any;
    let out = [...this.entries.values()] as Json[];
    if (q.content_type) out = out.filter((e) => e.sys.contentType.sys.id === q.content_type);
    for (const [key, v] of Object.entries(q)) {
      const m = /^(sys|fields)\.(.+?)(?:\[(\w+)\])?$/.exec(key);
      if (key === 'links_to_entry') out = out.filter((e) => links(e.fields).includes(v));
      if (!m) continue;
      const [, area, path, op] = m;
      const read = (e: Json) => (area === 'fields' ? field(e, path) : path.split('.').reduce((x: any, k) => x?.[k], e.sys));
      out = out.filter((e) => {
        const x = read(e);
        if (op === 'in') return String(v).split(',').includes(x);
        if (op === 'exists') return (x !== undefined) === v;
        if (op === 'gte') return x >= v;
        return x === v;
      });
    }
    if (q.order === '-sys.createdAt') out.sort((a, b) => String(b.sys.createdAt).localeCompare(String(a.sys.createdAt)));
    else if (q.order === 'fields.part') out.sort((a, b) => field(a, 'part') - field(b, 'part'));
    else out.sort((a, b) => (a.sys.id < b.sys.id ? -1 : 1));
    return this.list(out, q);
  }

  private current(id: string, version?: number): EntryData {
    const e = this.entries.get(id);
    if (!e) throw fail(404, 'NotFound');
    if (version !== undefined && version !== e.sys.version) throw fail(409, 'VersionMismatch');
    return e;
  }

  readonly cma = {
    entry: {
      getMany: ({ query }: Json) => this.call('entry.getMany', () => this.query(query)),
      get: ({ entryId }: Json) => this.call('entry.get', () => this.current(entryId)),
      update: ({ entryId }: Json, body: EntryData) =>
        this.call('entry.update', () => {
          const e = this.current(entryId, body.sys.version);
          if (this.locked.has(entryId)) throw fail(403, 'AccessDenied');
          Object.assign(e, clone({ fields: body.fields, metadata: body.metadata }));
          e.sys.version++;
          return e;
        }),
      publish: ({ entryId }: Json, body: EntryData) =>
        this.call('entry.publish', () => {
          if (!this.mayPublish) throw fail(403, 'AccessDenied');
          const e = this.current(entryId, body.sys.version);
          e.sys.publishedVersion = e.sys.version++;
          return e;
        }),
      createWithId: ({ entryId, contentTypeId }: Json, body: Json) =>
        this.call('entry.create', () => {
          if (this.refuseRecords) throw fail(403, 'AccessDenied');
          if (!this.contentTypes.has(contentTypeId)) throw fail(404, 'NotFound');
          const e = { ...clone(body), sys: { id: entryId, version: 1, createdAt: new Date().toISOString(), contentType: { sys: { id: contentTypeId } } } } as unknown as EntryData;
          this.entries.set(entryId, e);
          return e;
        }),
      delete: ({ entryId }: Json) => this.call('entry.delete', () => (this.current(entryId), this.entries.delete(entryId))),
    },
    contentType: {
      getMany: ({ query }: Json) => this.call('contentType.getMany', () => this.list([...this.contentTypes.values()], query)),
      get: ({ contentTypeId }: Json) =>
        this.call('contentType.get', () => {
          const t = this.contentTypes.get(contentTypeId);
          if (!t) throw fail(404, 'NotFound');
          return t;
        }),
      createWithId: ({ contentTypeId }: Json, body: Json) =>
        this.call('contentType.create', () => {
          const t = { ...body, sys: { id: contentTypeId, version: 1 } };
          this.contentTypes.set(contentTypeId, t);
          return t;
        }),
      publish: ({ contentTypeId }: Json) =>
        this.call('contentType.publish', () => {
          const t = this.contentTypes.get(contentTypeId)!;
          t.sys.publishedVersion = t.sys.version++;
          return t;
        }),
    },
    editorInterface: { getMany: ({ query }: Json) => this.call('editorInterface.getMany', () => this.list(this.o.editorInterfaces ?? [], query)) },
    tag: { getMany: ({ query }: Json) => this.call('tag.getMany', () => this.list(this.o.tags ?? [], query)) },
  };

  /** Someone else edits an entry while Swaperoo is open. */
  editElsewhere(id: string, fieldId: string, value: unknown, locale = 'en-US') {
    const e = this.current(id);
    e.fields[fieldId] = { ...e.fields[fieldId], [locale]: value };
    e.sys.version++;
  }

  /** What pressing Install or Save at the top of the settings screen does. */
  async pressSave(): Promise<boolean> {
    const result = (await this.configure?.()) as Json | false | undefined;
    if (!result) return false;
    this.parameters = clone(result.parameters);
    this.editorState = clone(result.targetState);
    this.installed = true;
    this.configured?.(null);
    return true;
  }

  sdk(location: string, extra: { entryId?: string; path?: string } = {}): KnownAppSDK {
    const names = this.o.locales?.names ?? { 'en-US': 'English' };
    const entry = extra.entryId ? this.current(extra.entryId) : null;
    const typeId = entry?.sys.contentType.sys.id;
    return {
      cma: this.cma,
      location: { is: (l: string) => l === location },
      ids: { space: 'demo', environment: 'master', app: 'swaperoo', entry: extra.entryId, contentType: typeId },
      locales: { default: this.o.locales?.default ?? 'en-US', available: Object.keys(names), names },
      parameters: { installation: this.parameters ?? {}, invocation: { path: extra.path ?? '/' } },
      access: {
        can: async (action: string, e: EntryData) => (action === 'publish' ? this.mayPublish : !this.locked.has(e.sys.id)),
        canEditAppConfig: async () => true,
      },
      navigator: {
        openEntry: async (id: string) => void this.opened.push(id),
        openAppConfig: async () => void this.opened.push('config'),
        openCurrentAppPage: async (o: unknown) => void this.opened.push(o),
      },
      notifier: Object.fromEntries(['success', 'error', 'warning'].map((k) => [k, (m: string) => void this.notices.push(m)])),
      window: { startAutoResizer: () => undefined, stopAutoResizer: () => undefined },
      entry: entry && {
        fields: Object.fromEntries(
          (this.contentTypes.get(typeId!)?.fields ?? []).map((f: Json) => [f.id, { id: f.id, locales: Object.keys(names), getValue: (l: string) => entry.fields[f.id]?.[l] }]),
        ),
      },
      app: {
        getParameters: async () => clone(this.parameters),
        getCurrentState: async () => clone(this.editorState),
        isInstalled: async () => this.installed,
        setReady: async () => undefined,
        onConfigure: (h: () => unknown) => void (this.configure = h),
        onConfigurationCompleted: (h: (e: null) => void) => void (this.configured = h),
      },
    } as unknown as KnownAppSDK;
  }
}
