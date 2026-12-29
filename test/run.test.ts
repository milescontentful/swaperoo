import { finishRun, GatewayError, LOST, unfinishedIds } from '../src/engine';
import { describe, expect, it } from 'vitest';
import type { EntryData } from '../src/engine';
import { applyRun, canUndo, isCleanLive, prepareRun, publishableIds, publishRun, searchEntry, tickedByDefault, undoRun } from '../src/engine';
import { entry, FakeSpace, field, MemoryStore, type } from './helpers';

const t = type([field('title'), field('intro')]);
const setup = (entries: EntryData[]) => {
  const space = new FakeSpace(entries);
  const store = new MemoryStore();
  const plans = entries.flatMap(
    (e) =>
      searchEntry(e, t, { queries: [{ find: 'Old', replace: 'New', matchCase: false, wholeWord: true, keepCase: true }], scope: {}, includeSlugs: true, defaultLocale: 'en-US' }) ?? [],
  );
  const prepared = prepareRun(plans, tickedByDefault, { id: 'r1', kind: 'replace', title: 'Old to New', ruleIds: [], now: new Date() });
  const controls = { gateway: space, store };
  const go = (publish = false, extra = {}) => applyRun(prepared.run, prepared.changes, prepared.versions, publish, { ...controls, ...extra });
  return { space, store, controls, go };
};
const title = (s: FakeSpace, id = 'e1') => s.peek(id).fields.title['en-US'];

describe('a run that did not finish', () => {
  const many = () => Array.from({ length: 30 }, (_, i) => entry({ title: 'Old', intro: 'Hi' }, { id: `e${i}` }));
  it('stops when the connection is gone, then finishes later', async () => {
    const { space, store, controls, go } = setup(many());
    const save = space.saveEntry.bind(space);
    let n = 0;
    space.saveEntry = async (e) => {
      if (++n > 10) throw new Error('Network Error');
      return save(e);
    };
    const run = await go();
    expect(run).toMatchObject({ state: 'stopped', stopReason: LOST });
    // It gave up quickly and didn't try all 30.
    expect(n).toBeLessThan(25);
    expect(unfinishedIds(run)).toHaveLength(20);

    space.saveEntry = save;
    space.edit('e29', 'title', 'Old but edited');
    space.edit('e28', 'intro', 'Another field');
    const done = await finishRun(await store.get('r1'), controls);
    expect(done.state).toBe('done');
    expect(done.stopReason).toBeUndefined();
    expect(title(space, 'e29')).toBe('Old but edited');
    expect(done.outcomes.e29.status).toBe('skipped');
    expect([title(space, 'e28'), space.peek('e28').fields.intro['en-US']]).toEqual(['New', 'Another field']);
    expect(unfinishedIds(done)).toEqual([]);
    await undoRun(done, controls);
    expect(title(space, 'e3')).toBe('Old');
  });
  it('recognizes a save whose answer was lost', async () => {
    const { space, controls, go } = setup([entry({ title: 'Old' })]);
    const save = space.saveEntry.bind(space);
    space.saveEntry = async (e) => {
      await save(e);
      throw new Error('Network Error');
    };
    const run = await go();
    expect(run.outcomes.e1.status).toBe('failed');
    space.saveEntry = save;
    const done = await finishRun(run, controls);
    expect(done.outcomes.e1.status).toBe('saved');
    expect(space.saves).toHaveLength(1);
  });
  it('does not stop for entries that are refused one by one', async () => {
    const { space, go } = setup(many());
    for (let i = 0; i < 20; i++) space.failSave.set(`e${i}`, new GatewayError('forbidden', 'no'));
    const run = await go();
    expect(run.state).toBe('done');
    expect(title(space, 'e25')).toBe('New');
  });
});

describe('applying', () => {
  it('saves without publishing, then publishes when asked', async () => {
    const { space, controls, go } = setup([entry({ title: 'Old' })]);
    const run = await go();
    expect(title(space)).toBe('New');
    expect(space.publishes).toEqual([]);
    expect(publishableIds(run)).toEqual(['e1']);
    await publishRun(run, controls);
    expect(space.publishes).toEqual(['e1']);
    expect(run.outcomes.e1).toMatchObject({ status: 'published', live: true });
    expect(publishableIds(run)).toEqual([]);
  });
  it('only publishes entries that were live with nothing else waiting', async () => {
    const { space, go } = setup([
      entry({ title: 'Old' }, { id: 'live' }),
      entry({ title: 'Old' }, { id: 'draft', publishedVersion: undefined }),
      entry({ title: 'Old' }, { id: 'changed', version: 9 }),
      entry({ title: 'Old' }, { id: 'oneLanguage', fieldStatus: { '*': { 'en-US': 'published', de: 'draft' } } }),
    ]);
    const run = await go(true);
    expect(space.publishes).toEqual(['live']);
    expect(['draft', 'changed', 'oneLanguage'].map((id) => run.outcomes[id].status)).toEqual(['saved', 'saved', 'saved']);
  });
  it('checks the role before publishing', async () => {
    const { space, go } = setup([entry({ title: 'Old' })]);
    space.mayPublish = false;
    const run = await go(true);
    expect(space.publishes).toEqual([]);
    expect(run.outcomes.e1).toMatchObject({ status: 'saved', publishable: true });
  });
  it('never overwrites an edit made after the preview', async () => {
    const { space, go } = setup([entry({ title: 'Old' })]);
    space.edit('e1', 'intro', 'Colleague was here');
    const run = await go();
    expect(run.outcomes.e1.status).toBe('skipped');
    expect(title(space)).toBe('Old');
    expect(space.peek('e1').fields.intro['en-US']).toBe('Colleague was here');
  });
  it('changes nothing if the undo record cannot be saved', async () => {
    const { space, store, go } = setup([entry({ title: 'Old' })]);
    store.failCreate = true;
    await expect(go()).rejects.toThrow('no room');
    expect(space.saves).toEqual([]);
  });
  it('carries on after a failure', async () => {
    const { space, go } = setup([entry({ title: 'Old' }, { id: 'a' }), entry({ title: 'Old' }, { id: 'b' })]);
    space.failSave.set('a', new Error('Contentful said no'));
    const run = await go();
    expect(run.outcomes.a).toMatchObject({ status: 'failed', reason: 'Contentful said no' });
    expect(run.outcomes.b.status).toBe('saved');
  });
});

describe('undo', () => {
  it('puts the old text back', async () => {
    const { space, controls, go } = setup([entry({ title: 'Old', intro: 'Old and old' })]);
    const run = await undoRun(await go(), controls);
    expect(title(space)).toBe('Old');
    expect(space.peek('e1').fields.intro['en-US']).toBe('Old and old');
    expect(run.state).toBe('undone');
    expect(canUndo(run)).toBe(false);
    expect(publishableIds(run)).toEqual(['e1']);
  });
  it('can take a published change back off the website', async () => {
    const { space, controls, go } = setup([entry({ title: 'Old' })]);
    const run = await undoRun(await go(true), controls);
    expect(publishableIds(run)).toEqual(['e1']);
    await publishRun(run, controls);
    expect(title(space)).toBe('Old');
    expect(isCleanLive(space.peek('e1'))).toBe(true);
    expect(run.outcomes.e1.status).toBe('undone');
  });
  it('keeps newer edits and restores the other fields', async () => {
    const { space, controls, go } = setup([entry({ title: 'Old', intro: 'Old' })]);
    const run = await go();
    space.edit('e1', 'title', 'Better title');
    await undoRun(run, controls);
    expect(title(space)).toBe('Better title');
    expect(space.peek('e1').fields.intro['en-US']).toBe('Old');
    expect(run.outcomes.e1.status).toBe('kept');
  });
  it('works after a run was stopped or cut off', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const { space, store, controls, go } = setup(ids.map((id) => entry({ title: 'Old' }, { id })));
    const run = await go(false, { shouldStop: () => space.saves.length > 0 });
    expect(run.state).toBe('stopped');
    expect([title(space, 'a'), title(space, 'f')]).toEqual(['New', 'Old']);
    // A closed tab leaves a record that says nothing about what was reached.
    const lost = await store.get('r1');
    for (const id of ids) lost.outcomes[id] = { status: 'waiting' };
    await undoRun(lost, controls);
    expect(ids.map((id) => title(space, id))).toEqual(ids.map(() => 'Old'));
    expect(lost.state).toBe('undone');
  });
  it('can undo one entry', async () => {
    const { space, controls, go } = setup(['a', 'b'].map((id) => entry({ title: 'Old' }, { id })));
    const run = await undoRun(await go(), controls, ['a']);
    expect([title(space, 'a'), title(space, 'b')]).toEqual(['Old', 'New']);
    expect(run.state).toBe('done');
  });
});
