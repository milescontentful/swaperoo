import type { CMAClient, KnownAppSDK } from '@contentful/app-sdk';
import type { AssetProps, EntryProps } from 'contentful-management';
import type { ContentGateway, ContentTypeDef, EntryData, EntryPlan, FieldDef, SpaceTag } from '../engine';
import { entryTitle, statusOf } from '../engine';
import { GatewayError } from '../engine';
import { toGatewayError } from './errors';
import { RequestQueue } from './queue';

export const RUN_TYPE_ID = 'swaperooRun';

/** Media is handled like one more content type, so every screen and rule works on it. */
export const MEDIA_ID = '@media';
const MEDIA: ContentTypeDef = {
  id: MEDIA_ID,
  name: 'Media (images and files)',
  displayField: 'title',
  slugFields: [],
  fields: [
    { id: 'title', name: 'Media title', type: 'Symbol', localized: true },
    { id: 'description', name: 'Media description', type: 'Text', localized: true },
  ],
};
/** An image and an entry may share an ID. A colon can't appear in a Contentful ID, so this keeps them apart. */
const MEDIA_PREFIX = 'media:';
export const isMedia = (id: string) => id.startsWith(MEDIA_PREFIX);
export const plainId = (id: string) => (isMedia(id) ? id.slice(MEDIA_PREFIX.length) : id);

const fromAsset = (a: unknown): EntryData => {
  const asset = a as EntryData;
  return { ...asset, sys: { ...asset.sys, id: MEDIA_PREFIX + asset.sys.id, contentType: { sys: { id: MEDIA_ID } } } };
};
const toAsset = (e: EntryData) => {
  const { contentType: _, ...sys } = e.sys;
  return { ...e, sys: { ...sys, id: plainId(e.sys.id) } } as unknown as AssetProps;
};

export interface UsedBy {
  /** Entries that directly use the ones we asked about. */
  users: { id: string; title: string; contentTypeName: string; live: boolean }[];
  /** True when there were too many to check them all. */
  partial: boolean;
  checked: number;
}

const PAGE = 200;
/** One lookup per entry, so a very large run only checks the first ones before asking. */
export const MAX_LINK_CHECKS = 200;
const USERS_PER_ENTRY = 100;

/** The next page's token, whether Contentful sent the token itself or a link that holds it. */
const nextToken = (pages?: { next?: string }) => pages?.next && (new URLSearchParams(pages.next.split('?')[1] ?? '').get('pageNext') ?? pages.next);

interface Answer {
  items: unknown[];
  total?: number;
  pages?: { next?: string };
}

const tooBig = (e: unknown) => /response size|too big|too large/i.test((e as Error).message);
const asData = (e: unknown) => e as EntryData;
const forAccess = (e: EntryData) => (isMedia(e.sys.id) ? toAsset(e) : e) as unknown as EntryData;
const asProps = (e: EntryData) => e as unknown as EntryProps;

/** Everything Swaperoo asks of Contentful goes through here, using the signed-in person's own permissions. */
export class Space implements ContentGateway {
  private types: Promise<ContentTypeDef[]> | null = null;

  constructor(
    private readonly sdk: Pick<KnownAppSDK, 'access' | 'locales'>,
    private readonly cma: CMAClient,
    readonly queue = new RequestQueue(),
  ) {}

  private async ask<T>(kind: 'read' | 'write', request: () => Promise<T>): Promise<T> {
    try {
      return await this.queue.send(kind, request);
    } catch (e) {
      throw toGatewayError(e);
    }
  }

  /** The space's content types, without the one Swaperoo adds. */
  contentTypes(): Promise<ContentTypeDef[]> {
    this.types ??= this.loadTypes().catch((e) => {
      this.types = null;
      throw e;
    });
    return this.types;
  }

  private async loadTypes(): Promise<ContentTypeDef[]> {
    const [types, slugs] = await Promise.all([
      this.all((query) => this.cma.contentType.getMany({ query })),
      this.slugFields(),
    ]);
    const own: ContentTypeDef[] = types
      .filter((t) => t.sys.id !== RUN_TYPE_ID)
      .map((t) => ({
        id: t.sys.id,
        name: t.name,
        displayField: t.displayField,
        fields: t.fields as unknown as FieldDef[],
        slugFields: t.fields
          .filter((f) => f.type === 'Symbol' && (slugs.has(`${t.sys.id}.${f.id}`) || /^(url)?slug$/i.test(f.id)))
          .map((f) => f.id),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return [...own, MEDIA];
  }

  /** Fields shown with Contentful's slug editor hold page addresses, whatever they are called. */
  private async slugFields(): Promise<Set<string>> {
    try {
      const list = await this.all((query) => this.cma.editorInterface.getMany({ query }));
      return new Set(
        list.flatMap((ui) =>
          (ui.controls ?? []).filter((c) => c.widgetId === 'slugEditor').map((c) => `${ui.sys.contentType.sys.id}.${c.fieldId}`),
        ),
      );
    } catch {
      // Not every role can read this. Field names still catch most page addresses.
      return new Set();
    }
  }

  private async all<T>(page: (query: { skip: number; limit: number }) => Promise<{ items: T[]; total: number }>): Promise<T[]> {
    const out: T[] = [];
    for (;;) {
      const { items, total } = await this.ask('read', () => page({ skip: out.length, limit: 1000 }));
      out.push(...items);
      if (!items.length || out.length >= total) return out;
    }
  }

  async tags(): Promise<SpaceTag[]> {
    const list = await this.all((query) => this.cma.tag.getMany({ query }));
    return list.map((t) => ({ id: t.sys.id, name: t.name, visibility: t.sys.visibility }));
  }

  /**
   * Reads every entry in the chosen content types. Contentful's own search
   * ignores symbols and only matches the start of words, so relying on it
   * would silently miss some matches.
   */
  async scan(
    contentTypes: string[],
    visit: (entry: EntryData) => void | Promise<void>,
    onProgress: (done: number, total: number) => void,
    shouldStop: () => boolean,
  ): Promise<void> {
    const parts: { ask: (query: Record<string, unknown>) => Promise<Answer>; filter: Record<string, unknown>; read: (item: unknown) => EntryData }[] = [];
    const types = contentTypes.filter((id) => id !== MEDIA_ID);
    const active = { order: 'sys.id', 'sys.archivedAt[exists]': false };
    if (types.length) {
      parts.push({ ask: (query) => this.cma.entry.getMany({ query }), filter: { ...active, 'sys.contentType.sys.id[in]': types.join(',') }, read: asData });
    }
    if (contentTypes.includes(MEDIA_ID)) parts.push({ ask: (query) => this.cma.asset.getMany({ query }), filter: { order: 'sys.id' }, read: fromAsset });

    // Cursors don't say how much there is, so ask first. It is only used to show progress.
    let total = 0;
    for (const p of parts) total += (await this.ask('read', () => p.ask({ ...p.filter, limit: 1 }))).total ?? 0;
    let done = 0;
    for (const p of parts) {
      const seen = new Set<string>();
      let limit = PAGE;
      let skip = 0;
      let cursor: string | undefined;
      while (!shouldStop()) {
        // Following a cursor doesn't slow down or miss entries in a large space, as counting from the start can.
        const query = cursor ? { cursor: true, pageNext: cursor, limit } : { ...p.filter, limit, ...(skip ? { skip } : { cursor: true }) };
        let page: Answer;
        try {
          page = await this.ask('read', () => p.ask(query));
        } catch (e) {
          // Contentful limits how much text one answer can hold, so long entries need smaller pages.
          // A page can also be so long that it never arrives, which looks like a lost connection.
          const mayBeSize = (e as GatewayError).kind === 'other' && limit > 25;
          if (!(tooBig(e) || mayBeSize) || limit <= 1) throw e;
          limit = Math.max(1, Math.floor(limit / 2));
          continue;
        }
        const fresh = page.items
          .map(p.read)
          .filter((item) => !seen.has(item.sys.id));
        for (const item of fresh) seen.add(item.sys.id);
        await Promise.all(fresh.map(visit));
        done += fresh.length;
        onProgress(done, Math.max(total, done));
        cursor = nextToken(page.pages);
        if (cursor) continue;
        skip += page.items.length;
        // Without a total this was the last page of a cursor.
        if (!page.items.length || page.total === undefined || skip >= page.total) break;
      }
    }
  }

  /** Marks what this person may edit and publish. Contentful checks again when we save. */
  async addPermissions(plan: EntryPlan, entry: EntryData, mayPublish: boolean): Promise<void> {
    plan.canEdit = await this.sdk.access.can('update', forAccess(entry)).catch(() => true);
    plan.canPublish = mayPublish && plan.canEdit && (await this.canPublish(entry));
  }

  async canPublish(entry: EntryData): Promise<boolean> {
    return this.sdk.access.can('publish', forAccess(entry)).catch(() => false);
  }

  async getEntries(ids: string[]): Promise<EntryData[]> {
    const media = ids.filter(isMedia);
    const entries = ids.filter((id) => !isMedia(id));
    return [
      ...(entries.length ? await this.readGroup(entries, async (query) => (await this.cma.entry.getMany({ query })).items.map(asData)) : []),
      ...(media.length ? await this.readGroup(media.map(plainId), async (query) => (await this.cma.asset.getMany({ query })).items.map(fromAsset)) : []),
    ];
  }

  private async readGroup(ids: string[], read: (query: Record<string, unknown>) => Promise<EntryData[]>): Promise<EntryData[]> {
    try {
      return await this.ask('read', () => read({ 'sys.id[in]': ids.join(','), limit: ids.length }));
    } catch (e) {
      if (ids.length === 1 || !tooBig(e)) throw e;
      const half = Math.ceil(ids.length / 2);
      return [...(await this.readGroup(ids.slice(0, half), read)), ...(await this.readGroup(ids.slice(half), read))];
    }
  }

  async saveEntry(entry: EntryData): Promise<EntryData> {
    const id = plainId(entry.sys.id);
    return this.write(entry, async () =>
      isMedia(entry.sys.id) ? fromAsset(await this.cma.asset.update({ assetId: id }, toAsset(entry))) : asData(await this.cma.entry.update({ entryId: id }, asProps(entry))),
    );
  }

  async publishEntry(entry: EntryData): Promise<EntryData> {
    const id = plainId(entry.sys.id);
    return this.write(entry, async () =>
      isMedia(entry.sys.id) ? fromAsset(await this.cma.asset.publish({ assetId: id }, toAsset(entry))) : asData(await this.cma.entry.publish({ entryId: id }, asProps(entry))),
    );
  }

  /** Errors name a field by its ID, so this swaps in the name that editors know. */
  private async write(entry: EntryData, request: () => Promise<EntryData>): Promise<EntryData> {
    try {
      return await this.ask('write', request);
    } catch (e) {
      if (!(e instanceof GatewayError) || e.kind !== 'invalid') throw e;
      const types = await this.contentTypes().catch(() => []);
      const fields = types.find((t) => t.id === entry.sys.contentType.sys.id)?.fields ?? [];
      throw new GatewayError('invalid', e.message.replace(/(?<=In the field “)[^”]+(?=”)/, (id) => fields.find((f) => f.id === id)?.name ?? id));
    }
  }

  /** Other entries that use these ones, and so may show the new words once they are published. */
  async usedBy(ids: string[], shouldStop: () => boolean = () => false): Promise<UsedBy> {
    const types = new Map((await this.contentTypes()).map((t) => [t.id, t]));
    const users = new Map<string, UsedBy['users'][number]>();
    const toCheck = ids.slice(0, MAX_LINK_CHECKS);
    let partial = toCheck.length < ids.length;
    let checked = 0;
    const queue = [...toCheck];
    const worker = async () => {
      while (queue.length && !shouldStop()) {
        const id = queue.shift()!;
        const page = await this.ask('read', () => this.cma.entry.getMany({ query: { [isMedia(id) ? 'links_to_asset' : 'links_to_entry']: plainId(id), limit: USERS_PER_ENTRY } }));
        checked++;
        if (page.total > page.items.length) partial = true;
        for (const item of page.items) {
          const e = asData(item);
          const type = types.get(e.sys.contentType.sys.id);
          if (!type || ids.includes(e.sys.id) || e.sys.archivedVersion) continue;
          users.set(e.sys.id, {
            id: e.sys.id,
            title: entryTitle(e, type, this.sdk.locales.default),
            contentTypeName: type.name,
            live: statusOf(e) !== 'draft',
          });
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return { users: [...users.values()].sort((a, b) => a.title.localeCompare(b.title)), partial, checked };
  }
}
