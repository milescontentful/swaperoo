import type { ContentGateway, ContentTypeDef, EntryData, FieldDef, Run, RunChanges, RunStore } from '../src/engine';
import { GatewayError } from '../src/engine';

export const field = (id: string, type = 'Symbol', extra: Partial<FieldDef> = {}): FieldDef => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  type,
  ...(type === 'Array' ? { items: { type: 'Symbol' } } : {}),
  ...extra,
});

export const type = (fields: FieldDef[], extra: Partial<ContentTypeDef> = {}): ContentTypeDef => ({
  id: 'page',
  name: 'Page',
  displayField: 'title',
  slugFields: ['slug'],
  fields,
  ...extra,
});

export const entry = (fields: Record<string, unknown>, sys: Partial<EntryData['sys']> = {}, locale = 'en-US'): EntryData => ({
  sys: { id: 'e1', version: 3, publishedVersion: 2, contentType: { sys: { id: 'page' } }, ...sys },
  fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { [locale]: v }])),
});

export const text = (value: string, ...marks: string[]) => ({ nodeType: 'text', value, marks: marks.map((type) => ({ type })), data: {} });
export const node = (nodeType: string, content: unknown[], data = {}) => ({ nodeType, content, data });
export const doc = (...content: unknown[]) => node('document', content);
export const p = (...content: unknown[]) => node('paragraph', content);

export class FakeSpace implements ContentGateway {
  entries = new Map<string, EntryData>();
  saves: string[] = [];
  publishes: string[] = [];
  mayPublish = true;
  failSave = new Map<string, Error>();

  constructor(list: EntryData[]) {
    for (const e of list) this.entries.set(e.sys.id, structuredClone(e));
  }
  peek = (id: string) => this.entries.get(id)!;
  async getEntries(ids: string[]) {
    return ids.flatMap((id) => (this.entries.has(id) ? [structuredClone(this.peek(id))] : []));
  }
  async saveEntry(e: EntryData) {
    const id = e.sys.id;
    if (this.failSave.has(id)) throw this.failSave.get(id)!;
    if (this.peek(id).sys.version !== e.sys.version) throw new GatewayError('conflict', 'version');
    const next = structuredClone(e);
    next.sys.version++;
    this.entries.set(id, next);
    this.saves.push(id);
    return structuredClone(next);
  }
  async publishEntry(e: EntryData) {
    const next = structuredClone(this.peek(e.sys.id));
    if (next.sys.version !== e.sys.version) throw new GatewayError('conflict', 'version');
    next.sys.publishedVersion = next.sys.version;
    next.sys.version++;
    this.entries.set(e.sys.id, next);
    this.publishes.push(e.sys.id);
    return structuredClone(next);
  }
  async canPublish() {
    return this.mayPublish;
  }
  /** Someone else edits a field. */
  edit(id: string, fieldId: string, value: unknown, locale = 'en-US') {
    const e = this.peek(id);
    e.fields[fieldId] = { ...e.fields[fieldId], [locale]: value };
    e.sys.version++;
  }
}

export class MemoryStore implements RunStore {
  runs = new Map<string, { run: Run; changes: RunChanges }>();
  failCreate = false;
  async create(run: Run, changes: RunChanges) {
    if (this.failCreate) throw new Error('no room');
    this.runs.set(run.id, structuredClone({ run, changes }));
  }
  async update(run: Run) {
    this.runs.get(run.id)!.run = structuredClone(run);
  }
  async list() {
    return [...this.runs.values()].map((r) => r.run);
  }
  async get(id: string) {
    return structuredClone(this.runs.get(id)!.run);
  }
  async changes(id: string) {
    return structuredClone(this.runs.get(id)!.changes);
  }
  async remove(id: string) {
    this.runs.delete(id);
  }
}
