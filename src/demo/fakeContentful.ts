/**
 * A stand-in for Contentful, for the demo and the tests. It keeps versions,
 * refuses out-of-date saves, unknown query settings, fields that don't exist and
 * answers that are too big, and checks each field's rules when publishing.
 */
import type { KnownAppSDK } from '@contentful/app-sdk';
import type { EntryData, FieldValidation } from '../engine';

type Json = Record<string, any>;

const clone = <T>(v: T): T => structuredClone(v);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Errors cross into an app as JSON in the message, so the fake does the same. */
const fail = (status: number, name: string, message = name) => Object.assign(new Error(JSON.stringify({ status, message, sys: { type: 'Error', id: name } })), { code: name });

const MAX_ANSWER = 7_340_032;
const QUERY_KEYS = ['content_type', 'links_to_entry', 'links_to_asset', 'skip', 'limit', 'order', 'select', 'cursor', 'pageNext'];

/** Contentful checks the kind of value on every save. */
function wrongKind(f: Json, v: unknown): string | null {
  if (v == null) return null;
  const isText = typeof v === 'string';
  if (f.type === 'Symbol') return !isText || v.length > 256 ? 'type' : null;
  if (f.type === 'Text') return !isText || v.length > 50_000 ? 'type' : null;
  if (f.type === 'Array') return !Array.isArray(v) || (f.items.type === 'Symbol' && v.some((x) => typeof x !== 'string' || x.length > 256)) ? 'type' : null;
  if (f.type === 'RichText') return (v as Json).nodeType === 'document' && wellFormed(v as Json) ? null : 'type';
  if (f.type === 'Integer') return Number.isInteger(v) ? null : 'type';
  return null;
}
const wellFormed = (n: Json): boolean =>
  n.nodeType === 'text' ? typeof n.value === 'string' && Array.isArray(n.marks) : Array.isArray(n.content) && typeof n.data === 'object' && n.content.every(wellFormed);

/** The field's own rules only count when an entry is published. */
function brokenRule(f: Json, values: Json, locale: string): string | null {
  const v = values?.[locale];
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return f.required ? 'required' : null;
  const breaks = (x: string, rules: FieldValidation[] = []) =>
    rules.map((r) =>
      r.in && !r.in.includes(x)
        ? 'in'
        : r.size && (x.length > (r.size.max ?? Infinity) || x.length < (r.size.min ?? 0))
          ? 'size'
          : r.regexp && !new RegExp(r.regexp.pattern, r.regexp.flags ?? '').test(x)
            ? 'regexp'
            : null,
    ).find(Boolean) ?? null;
  if (typeof v === 'string') return breaks(v, f.validations);
  if (f.type === 'Array' && f.items.type === 'Symbol') return v.map((x: string) => breaks(x, f.items.validations)).find(Boolean) ?? null;
  return null;
}
const invalid = (details: string, path: unknown[]) =>
  Object.assign(new Error(JSON.stringify({ status: 422, message: 'Validation error', sys: { type: 'Error', id: 'InvalidEntry' }, details: { errors: [{ name: details, path }] } })), { code: 'InvalidEntry' });

const links = (value: unknown, kind = 'Entry'): string[] => {
  if (!value || typeof value !== 'object') return [];
  const v = value as Json;
  if (v.sys?.type === 'Link') return v.sys.linkType === kind ? [v.sys.id] : [];
  return Object.values(v).flatMap((x) => links(x, kind));
};

const ASSET_FIELDS = [{ id: 'title', type: 'Symbol' }, { id: 'description', type: 'Text' }, { id: 'file', type: 'File' }];

export interface FakeOptions {
  entries: EntryData[];
  contentTypes: Json[];
  assets?: Json[];
  /** Refuse more requests than this in one second, as Contentful does. */
  perSecond?: number;
  tags?: Json[];
  editorInterfaces?: Json[];
  locales?: { default: string; names: Record<string, string> };
  parameters?: unknown;
  delay?: number;
}

export class FakeContentful {
  entries = new Map<string, EntryData>();
  assets = new Map<string, EntryData>();
  contentTypes = new Map<string, Json>();
  /** Turn off to answer page by page only, without cursors. */
  cursors = true;
  refused = 0;
  private recent: number[] = [];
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
  failStateReads = false;
  installed: boolean;
  configure: (() => unknown) | null = null;
  private configured: ((e: null) => void) | null = null;

  constructor(private readonly o: FakeOptions) {
    for (const e of o.entries) this.entries.set(e.sys.id, clone(e));
    for (const a of o.assets ?? []) this.assets.set(a.sys.id, clone(a) as EntryData);
    for (const t of o.contentTypes) this.contentTypes.set(t.sys.id, clone(t));
    this.parameters = o.parameters ?? null;
    this.installed = Boolean(o.parameters);
  }

  private async call<T>(name: string, work: () => T): Promise<T> {
    this.calls.push(name);
    await wait(this.o.delay ?? 0);
    if (this.o.perSecond) {
      const now = Date.now();
      this.recent = this.recent.filter((t) => t > now - 1000);
      if (this.recent.length >= this.o.perSecond) {
        this.refused++;
        throw fail(429, 'RateLimitExceeded');
      }
      this.recent.push(now);
    }
    const answer = work();
    if (/getMany/.test(name) && JSON.stringify(answer).length > MAX_ANSWER) throw fail(400, 'BadRequest', `Response size too big. Maximum allowed response size: ${MAX_ANSWER}B.`);
    return clone(answer);
  }

  private list(items: Json[], q: Json = {}) {
    const skip = q.skip ?? 0;
    const limit = q.limit ?? 100;
    if (limit > 1000 || skip < 0) throw fail(400, 'InvalidQuery');
    return { items: items.slice(skip, skip + limit), total: items.length, skip, limit, sys: { type: 'Array' } };
  }

  private query(all: Map<string, EntryData>, q: Json): Json {
    if (q.pageNext) {
      // A cursor remembers the query it came from. Only the page size may change.
      if (Object.keys(q).some((k) => !['cursor', 'pageNext', 'limit'].includes(k))) throw fail(400, 'InvalidQuery', 'The cursor already holds the query.');
      const { at, ...rest } = JSON.parse(atob(q.pageNext));
      return this.pageAt(all, { ...rest, limit: q.limit ?? rest.limit }, at);
    }
    for (const k of Object.keys(q)) if (!QUERY_KEYS.includes(k) && !/^(sys|fields)\./.test(k)) throw fail(400, 'InvalidQuery', k);
    if (Object.keys(q).some((k) => k.startsWith('fields.')) && !q.content_type) throw fail(400, 'BadRequest', 'A Content Type ID is required.');
    if (q.cursor && this.cursors) {
      if (q.skip) throw fail(400, 'InvalidQuery', 'skip and cursor');
      const { cursor: _, ...rest } = q;
      return this.pageAt(all, rest, 0);
    }
    return this.page(all, q);
  }

  private pageAt(all: Map<string, EntryData>, q: Json, at: number): Json {
    const { items, total, limit } = this.page(all, { ...q, skip: at });
    const next = at + items.length;
    return { items, limit, sys: { type: 'Array' }, pages: next < total ? { next: `/entries?cursor=true&pageNext=${encodeURIComponent(btoa(JSON.stringify({ ...q, at: next })))}` } : {} };
  }

  private page(all: Map<string, EntryData>, q: Json) {
    const field = (e: Json, id: string) => Object.values(e.fields[id] ?? {})[0] as any;
    let out = [...all.values()] as Json[];
    if (q.content_type) out = out.filter((e) => e.sys.contentType.sys.id === q.content_type);
    for (const [key, v] of Object.entries(q)) {
      const m = /^(sys|fields)\.(.+?)(?:\[(\w+)\])?$/.exec(key);
      if (key === 'links_to_entry') out = out.filter((e) => links(e.fields).includes(v));
      if (key === 'links_to_asset') out = out.filter((e) => links(e.fields, 'Asset').includes(v));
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

  /** Refuses what Contentful refuses on save, so a mistake in the app can't hide. */
  private check(typeFields: Json[], fields: Json) {
    const known = Object.keys(this.o.locales?.names ?? { 'en-US': '' });
    for (const [id, values] of Object.entries(fields)) {
      const f = typeFields.find((x) => x.id === id);
      if (!f) throw invalid('unknown', ['fields', id]);
      for (const [locale, v] of Object.entries(values as Json)) {
        if (!known.includes(locale)) throw invalid('unknown', ['fields', id, locale]);
        const wrong = wrongKind(f, v);
        if (wrong) throw invalid(wrong, ['fields', id, locale]);
      }
    }
  }

  private save(e: EntryData, body: EntryData, typeFields: Json[]) {
    if (this.locked.has(e.sys.id)) throw fail(403, 'AccessDenied');
    this.check(typeFields, body.fields);
    e.fields = clone(body.fields);
    if (body.metadata) e.metadata = clone(body.metadata);
    e.sys.version++;
    return e;
  }

  private release(e: EntryData, typeFields: Json[]) {
    if (!this.mayPublish) throw fail(403, 'AccessDenied');
    const main = this.o.locales?.default ?? 'en-US';
    for (const f of typeFields) {
      for (const l of new Set([main, ...Object.keys(e.fields[f.id] ?? {})])) {
        const broken = brokenRule({ ...f, required: f.required && l === main }, e.fields[f.id], l);
        if (broken) throw invalid(broken, broken === 'required' ? ['fields', f.id] : ['fields', f.id, l]);
      }
    }
    e.sys.publishedVersion = e.sys.version++;
    return e;
  }

  private current(id: string, version?: number, all = this.entries): EntryData {
    const e = all.get(id);
    if (!e) throw fail(404, 'NotFound');
    if (version !== undefined && version !== e.sys.version) throw fail(409, 'VersionMismatch', '');
    return e;
  }

  readonly cma = {
    entry: {
      getMany: ({ query }: Json) => this.call('entry.getMany', () => this.query(this.entries, query)),
      get: ({ entryId }: Json) => this.call('entry.get', () => this.current(entryId)),
      update: ({ entryId }: Json, body: EntryData) =>
        this.call('entry.update', () => {
          const e = this.current(entryId, body.sys.version);
          return this.save(e, body, this.contentTypes.get(e.sys.contentType.sys.id)!.fields);
        }),
      publish: ({ entryId }: Json, body: EntryData) =>
        this.call('entry.publish', () => {
          const e = this.current(entryId, body.sys.version);
          return this.release(e, this.contentTypes.get(e.sys.contentType.sys.id)!.fields);
        }),
      createWithId: ({ entryId, contentTypeId }: Json, body: Json) =>
        this.call('entry.create', () => {
          if (this.refuseRecords) throw fail(403, 'AccessDenied');
          if (!this.contentTypes.has(contentTypeId)) throw fail(404, 'NotFound');
          this.check(this.contentTypes.get(contentTypeId)!.fields, body.fields);
          const e = { ...clone(body), sys: { id: entryId, version: 1, createdAt: new Date().toISOString(), contentType: { sys: { id: contentTypeId } } } } as unknown as EntryData;
          this.entries.set(entryId, e);
          return e;
        }),
      delete: ({ entryId }: Json) => this.call('entry.delete', () => (this.current(entryId), this.entries.delete(entryId))),
    },
    asset: {
      getMany: ({ query }: Json) => this.call('asset.getMany', () => this.query(this.assets, query)),
      update: ({ assetId }: Json, body: EntryData) => this.call('asset.update', () => this.save(this.current(assetId, body.sys.version, this.assets), body, ASSET_FIELDS)),
      publish: ({ assetId }: Json, body: EntryData) => this.call('asset.publish', () => this.release(this.current(assetId, body.sys.version, this.assets), ASSET_FIELDS)),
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
        openAsset: async (id: string) => void this.opened.push(`asset ${id}`),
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
        getCurrentState: async () => {
          if (this.failStateReads) throw new Error('The network connection was lost.');
          return clone(this.editorState);
        },
        isInstalled: async () => this.installed,
        setReady: async () => undefined,
        onConfigure: (h: () => unknown) => void (this.configure = h),
        onConfigurationCompleted: (h: (e: null) => void) => void (this.configured = h),
      },
    } as unknown as KnownAppSDK;
  }
}
