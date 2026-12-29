import type { CMAClient, KnownAppSDK } from '@contentful/app-sdk';
import type { EntryProps } from 'contentful-management';
import type { ContentGateway, ContentTypeDef, EntryData, EntryPlan, FieldDef, SpaceTag } from '../engine';
import { entryTitle, statusOf } from '../engine';
import { toGatewayError } from './errors';
import { RequestQueue } from './queue';

export const RUN_TYPE_ID = 'swaperooRun';

export interface UsedBy {
  /** Entries that directly use the ones we asked about. */
  users: { id: string; title: string; contentTypeName: string; live: boolean }[];
  /** True when there were too many to check them all. */
  partial: boolean;
  checked: number;
}

const PAGE = 200;
const SMALLEST_PAGE = 5;
/** One lookup per entry, so a very large run only checks the first ones before asking. */
export const MAX_LINK_CHECKS = 200;
const USERS_PER_ENTRY = 100;

const asData = (e: unknown) => e as EntryData;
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
    return types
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
    const seen = new Set<string>();
    let limit = PAGE;
    let skip = 0;
    while (!shouldStop()) {
      const query = {
        order: 'sys.id',
        skip,
        limit,
        'sys.archivedAt[exists]': false,
        'sys.contentType.sys.id[in]': contentTypes.join(','),
      };
      let page;
      try {
        page = await this.ask('read', () => this.cma.entry.getMany({ query }));
      } catch (e) {
        // Contentful limits how much text one answer can hold, so long entries need smaller pages.
        if (!/response size|too big|too large/i.test((e as Error).message) || limit <= SMALLEST_PAGE) throw e;
        limit = Math.max(SMALLEST_PAGE, Math.floor(limit / 2));
        continue;
      }
      const fresh = page.items.filter((item) => !seen.has(item.sys.id));
      for (const item of fresh) seen.add(item.sys.id);
      await Promise.all(fresh.map((item) => visit(asData(item))));
      skip += page.items.length;
      onProgress(Math.min(skip, page.total), page.total);
      if (!page.items.length || skip >= page.total) return;
    }
  }

  /** Marks what this person may edit and publish. Contentful checks again when we save. */
  async addPermissions(plan: EntryPlan, entry: EntryData, mayPublish: boolean): Promise<void> {
    plan.canEdit = await this.sdk.access.can('update', entry).catch(() => true);
    plan.canPublish = mayPublish && plan.canEdit && (await this.canPublish(entry));
  }

  async canPublish(entry: EntryData): Promise<boolean> {
    return this.sdk.access.can('publish', entry).catch(() => false);
  }

  async getEntries(ids: string[]): Promise<EntryData[]> {
    try {
      const page = await this.ask('read', () => this.cma.entry.getMany({ query: { 'sys.id[in]': ids.join(','), limit: ids.length } }));
      return page.items.map(asData);
    } catch (e) {
      if (ids.length === 1 || !/response size|too big|too large/i.test((e as Error).message)) throw e;
      const half = Math.ceil(ids.length / 2);
      return [...(await this.getEntries(ids.slice(0, half))), ...(await this.getEntries(ids.slice(half)))];
    }
  }

  async saveEntry(entry: EntryData): Promise<EntryData> {
    return asData(await this.ask('write', () => this.cma.entry.update({ entryId: entry.sys.id }, asProps(entry))));
  }

  async publishEntry(entry: EntryData): Promise<EntryData> {
    return asData(await this.ask('write', () => this.cma.entry.publish({ entryId: entry.sys.id }, asProps(entry))));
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
        const page = await this.ask('read', () => this.cma.entry.getMany({ query: { links_to_entry: id, limit: USERS_PER_ENTRY } }));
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
