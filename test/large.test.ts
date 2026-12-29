import { describe, expect, it } from 'vitest';
import type { Change, ContentTypeDef, EntryData, EntryPlan, Scope } from '../src/engine';
import { applyRun, cleanEntry, prepareRun, publishRun, RULES, searchEntry, tickedByDefault, undoRun } from '../src/engine';
import { RequestQueue } from '../src/contentful/queue';
import { ensureRunType, SpaceHistory } from '../src/contentful/history';
import type { Settings } from '../src/contentful/settings';
import { RUN_TYPE_ID, Space } from '../src/contentful/space';
import type { FakeContentful } from '../src/demo/fakeContentful';
import { largeSpace, random } from '../src/demo/large';

type Finder = (e: EntryData, t: ContentTypeDef) => EntryPlan | null;
type Content = Map<string, { fields: string; tags: string }>;

const content = (f: FakeContentful): Content =>
  new Map(
    [...f.entries, ...[...f.assets].map(([id, a]) => [`media:${id}`, a] as const)]
      .filter(([, e]) => e.sys.contentType?.sys.id !== RUN_TYPE_ID)
      .map(([id, e]) => [id, { fields: JSON.stringify(e.fields), tags: JSON.stringify(e.metadata?.tags ?? []) }]),
  );
const changedIds = (a: Content, b: Content) => [...a].filter(([id, v]) => v.fields !== b.get(id)!.fields || v.tags !== b.get(id)!.tags).map(([id]) => id);

async function open(count: number, seed: number) {
  const fake = largeSpace(count, { seed });
  await ensureRunType(fake.cma as never);
  const queue = new RequestQueue(0, 1);
  const space = new Space(fake.sdk('page'), fake.cma as never, queue);
  const types = await space.contentTypes();
  const store = new SpaceHistory(fake.cma as never, queue, 'en-US');
  const scan = async (find: Finder) => {
    const plans: EntryPlan[] = [];
    await space.scan(types.map((t) => t.id), (e) => void plans.push(...[find(e, types.find((t) => t.id === e.sys.contentType.sys.id)!) ?? []].flat()), () => undefined, () => false);
    return plans;
  };
  const go = async (plans: EntryPlan[], picked: (c: Change) => boolean = tickedByDefault, publish = false) => {
    const { run, changes, versions } = prepareRun(plans, picked, { id: `r${Math.round(performance.now() * 1000)}`, kind: 'replace', title: 'Test', ruleIds: [], now: new Date() });
    return applyRun(run, changes, versions, publish, { gateway: space, store });
  };
  return { fake, space, types, store, scan, go, controls: { gateway: space, store } };
}

const finder = (find: string, replace: string, scope: Scope = {}): Finder => (e, t) =>
  searchEntry(e, t, { queries: [{ find, replace, wholeWord: true, matchCase: false, keepCase: true }], scope, includeSlugs: true, defaultLocale: 'en-US' });
const cleaner = (f: FakeContentful, ruleIds = RULES.map((r) => r.id)): Finder => {
  const s = f.parameters as Settings;
  const tags = [{ id: 'bestPractices', name: 'Best practices', visibility: 'public' }, { id: 'bestPractices2', name: 'best-practices', visibility: 'public' }];
  return (e, t) => cleanEntry(e, t, { ruleIds, standards: s.standards, scope: {}, dateFields: s.dateFields, tags, defaultLocale: 'en-US' });
};
/** Everything in a field except its words: the structure, links, embeds and formatting. */
const shape = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(shape) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'value' ? '' : shape(x)])) : v;

describe.each([1, 2, 3])('a large, untidy space (seed %i)', (seed) => {
  it('changes only what was ticked, keeps the structure, and undo restores every character', async () => {
    const { fake, scan, go, controls } = await open(400, seed);
    const before = content(fake);
    const plans = await scan(finder('Lakeside', 'Harbor'));
    expect(plans.length).toBeGreaterThan(100);
    expect(plans.some((p) => p.entryId.startsWith('media:'))).toBe(true);
    const run = await go(plans);
    const failed = Object.entries(run.outcomes).filter(([, o]) => o.status !== 'saved');
    expect(failed).toEqual([]);

    const after = content(fake);
    expect(changedIds(before, after).sort()).toEqual(run.entries.map((e) => e.id).sort());
    for (const [id, e] of fake.entries) {
      if (!before.has(id)) continue;
      const old = JSON.parse(before.get(id)!.fields);
      for (const fieldId of ['body', 'answer']) expect(shape(e.fields[fieldId])).toEqual(shape(old[fieldId]));
      for (const fieldId of ['tracking', 'internal', 'slug', 'related', 'hero', 'code']) expect(e.fields[fieldId]).toEqual(old[fieldId]);
    }
    // Looking again finds only what was shown but left alone the first time.
    const left = (await scan(finder('Lakeside', 'Harbor'))).flatMap((p) => p.changes);
    expect(left.filter(tickedByDefault)).toEqual([]);

    const undone = await undoRun(run, controls);
    expect(undone.state).toBe('undone');
    expect(changedIds(before, content(fake))).toEqual([]);
  });

  it('cleans up once, finds nothing the second time, and undoes it all', async () => {
    const { fake, scan, go, controls } = await open(400, seed);
    const before = content(fake);
    const run = await go(await scan(cleaner(fake)));
    expect(Object.values(run.outcomes).filter((o) => o.status !== 'saved')).toEqual([]);
    const again = (await scan(cleaner(fake))).flatMap((p) => p.changes).filter(tickedByDefault);
    expect(again.slice(0, 3)).toEqual([]);
    await undoRun(run, controls);
    expect(changedIds(before, content(fake))).toEqual([]);
  });

  it('survives colleagues editing, lost connections and a stop halfway', async () => {
    const { fake, space, store, scan } = await open(300, seed);
    const next = random(seed + 100);
    const plans = await scan(finder('Lakeside', 'Harbor'));
    const edited = new Set<string>();
    for (const p of plans) if (!p.entryId.startsWith('media:') && next() < 0.1) { fake.editElsewhere(p.entryId, p.contentTypeId === 'author' ? 'bio' : 'topics', p.contentTypeId === 'author' ? 'New Lakeside words' : ['Edited']); edited.add(p.entryId); }
    // Product pages have no topics, so put those edits where they are allowed.
    for (const id of edited) if (id.startsWith('pro')) { delete fake.entries.get(id)!.fields.topics; }
    const before = content(fake);
    const real = fake.cma.entry.update;
    fake.cma.entry.update = async (p, b) => {
      if (p.entryId.startsWith('swaperoo')) return real(p, b);
      const r = next();
      if (r < 0.05) throw Object.assign(new Error('down'), { status: 502 });
      const saved = await real(p, b);
      // The save went through, but the answer was lost.
      if (r < 0.1) throw new Error('Network Error');
      return saved;
    };
    let saves = 0;
    const { run, changes, versions } = prepareRun(plans, tickedByDefault, { id: 'stopped', kind: 'replace', title: 'T', ruleIds: [], now: new Date() });
    await applyRun(run, changes, versions, false, { gateway: space, store, onProgress: () => void saves++, shouldStop: () => saves > plans.length / 2 });
    expect(run.state).toBe('stopped');
    for (const id of edited) expect(run.outcomes[id]?.status ?? 'waiting').not.toBe('saved');
    fake.cma.entry.update = real;
    // The page was closed, so undo works from the stored record alone.
    const undone = await undoRun(await store.get('stopped'), { gateway: space, store });
    expect(undone.state).toBe('undone');
    expect(changedIds(before, content(fake))).toEqual([]);
  });
});

describe('publishing in a large space', () => {
  it('only publishes entries that were live and clean, and undo can be published too', async () => {
    const { fake, scan, go, controls } = await open(300, 5);
    const live = new Map([...fake.entries].map(([id, e]) => [id, e.sys.publishedVersion]));
    const plans = (await scan(finder('Lakeside', 'Harbor'))).map((p) => ({ ...p, canPublish: true }));
    const status = new Map(plans.map((p) => [p.entryId, p.status]));
    const run = await go(plans, tickedByDefault, true);
    for (const [id, o] of Object.entries(run.outcomes)) {
      if (o.status === 'published') expect(status.get(id)).toBe('published');
      else expect(id.startsWith('media:') || fake.entries.get(id)!.sys.publishedVersion === live.get(id)).toBe(true);
    }
    const count = Object.values(run.outcomes).filter((o) => o.status === 'published').length;
    expect(count).toBeGreaterThan(40);
    const refused = Object.values(run.outcomes).filter((o) => o.reason).map((o) => o.reason);
    // Some made-up product pages already break their own rules, and Contentful won't publish those.
    for (const r of refused) expect(r).toMatch(/Saved, but not published/);
    const undone = await publishRun(await undoRun(run, controls), controls);
    expect(Object.values(undone.outcomes).filter((o) => o.publishable && !o.reason)).toEqual([]);
  });
});

describe('reading every entry', () => {
  it.each([[true, 'with cursors'], [false, 'page by page']])('reads each entry once (%s: %s)', async (cursors) => {
    const { fake, space, types } = await open(900, 9);
    fake.cursors = cursors as boolean;
    const seen: string[] = [];
    let last = { done: 0, total: 0 };
    await space.scan(types.map((t) => t.id), (e) => void seen.push(e.sys.id), (done, total) => (last = { done, total }), () => false);
    const active = [...fake.entries.values()].filter((e) => !e.sys.archivedVersion).length + 40;
    expect(new Set(seen).size).toBe(active);
    expect(seen).toHaveLength(active);
    expect(last).toEqual({ done: active, total: active });
  });
  it('stays under Contentful’s request limit at normal speed', async () => {
    const fake = largeSpace(120, { perSecond: 7 });
    const space = new Space(fake.sdk('page'), fake.cma as never, new RequestQueue());
    const ids = [...fake.entries.keys()].slice(0, 12);
    for (const e of await space.getEntries(ids)) await space.saveEntry(e);
    expect(fake.refused).toBe(0);
  });
});
