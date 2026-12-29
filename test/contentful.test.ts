import { describe, expect, it, vi } from 'vitest';
import { GatewayError } from '../src/engine';
import type { RunSummary } from '../src/engine';
import { toGatewayError } from '../src/contentful/errors';
import { ensureRunType, pruneHistory, splitChanges } from '../src/contentful/history';
import { RequestQueue } from '../src/contentful/queue';
import { DEFAULT_SETTINGS, readSettings } from '../src/contentful/settings';
import { Space } from '../src/contentful/space';
import { sampleSpace } from '../src/demo/sample';
import { sidebarState, termProblem } from '../src/ui/ConfigScreen';
import { refitScope } from '../src/ui/ScopeFields';
import { field, type } from './helpers';
import { csvCell } from '../src/ui/csv';

const quick = () => new RequestQueue(0, 1);
const limited = Object.assign(new Error('slow down'), { status: 429 });

describe('requests', () => {
  it('waits and tries again when Contentful is busy', async () => {
    const request = vi.fn().mockRejectedValueOnce(limited).mockResolvedValue('ok');
    await expect(quick().send('write', request)).resolves.toBe('ok');
  });
  it('repeats a failed read but never a failed save', async () => {
    const down = Object.assign(new Error('down'), { status: 502 });
    const read = vi.fn().mockRejectedValueOnce(down).mockResolvedValue('ok');
    await expect(quick().send('read', read)).resolves.toBe('ok');
    const save = vi.fn().mockRejectedValue(down);
    await expect(quick().send('write', save)).rejects.toBe(down);
    expect(save).toHaveBeenCalledTimes(1);
  });
  it('gives up in the end', async () => {
    const request = vi.fn().mockRejectedValue(limited);
    await expect(quick().send('read', request)).rejects.toBe(limited);
    expect(request).toHaveBeenCalledTimes(6);
  });
  it('understands every shape of error', () => {
    const kind = (e: unknown) => toGatewayError(e).kind;
    expect(kind(new Error(JSON.stringify({ status: 409, message: 'x' })))).toBe('conflict');
    expect(kind({ code: 'VersionMismatch', message: 'x' })).toBe('conflict');
    expect(kind({ name: 'AccessDenied', message: 'x' })).toBe('forbidden');
    expect(kind({ statusCode: 404 })).toBe('missing');
    expect(kind('odd')).toBe('other');
    const invalid = { status: 422, message: 'Validation error', details: { errors: [{ details: 'Too long', path: ['fields', 'title', 'en-US'] }] } };
    expect(toGatewayError(new Error(JSON.stringify(invalid))).message).toContain('In the field “title”: Too long');
    // These shapes were seen in a real space.
    const real = (id: string, status: number, errors?: unknown[]) => toGatewayError(new Error(JSON.stringify({ sys: { type: 'Error', id }, status, message: id === 'VersionMismatch' ? '' : 'Validation error', ...(errors ? { details: { errors } } : {}) })));
    expect(real('VersionMismatch', 409).message).toBe('This entry was just changed by someone else.');
    expect(real('InvalidEntry', 422, [{ name: 'type', path: ['fields', 'title', 'en-US'] }]).message).toContain('In the field “title”: The value is too long');
    expect(real('InvalidEntry', 422, [{ name: 'required', path: ['fields', 'title'] }]).message).toContain('In the field “title”: A required field is empty.');
    expect(real('ValidationFailed', 422).message).toContain('didn’t accept the entry');
  });
});

describe('reading a space', () => {
  const open = () => {
    const fake = sampleSpace(0);
    return { fake, space: new Space(fake.sdk('page'), fake.cma as never, quick()) };
  };
  it('names the field that editors know when an entry is refused', async () => {
    const { space } = open();
    const [entry] = await space.getEntries(['a6']);
    await expect(space.publishEntry(entry)).rejects.toThrow('In the field “Availability”');
  });
  it('finds page addresses and hides its own content type', async () => {
    const { fake, space } = open();
    await ensureRunType(fake.cma as never);
    const types = await space.contentTypes();
    expect(types.map((t) => t.id)).toEqual(['post', 'page', 'product', '@media']);
    expect(types.find((t) => t.id === 'page')!.slugFields).toEqual(['slug']);
  });
  it('uses smaller pages when entries are long, and still reads each one once', async () => {
    const { fake, space } = open();
    const real = fake.cma.entry.getMany;
    fake.cma.entry.getMany = async (p) => {
      if (p.query.limit > 5) throw Object.assign(new Error('Response size too big. Maximum allowed response size: 7340032B.'), { status: 400 });
      return real(p);
    };
    const seen: string[] = [];
    await space.scan(['page', 'post', 'product'], (e) => void seen.push(e.sys.id), () => undefined, () => false);
    expect(seen).toHaveLength(10);
    expect(new Set(seen).size).toBe(10);
  });
  it('lists the entries that use the ones going live', async () => {
    const { space } = open();
    const { users } = await space.usedBy(['a1', 'a5']);
    expect(users.map((u) => u.id).sort()).toEqual(['a2', 'a3', 'a4', 'a8', 'b2']);
    expect(users.find((u) => u.id === 'a8')!.live).toBe(false);
  });
});

describe('undo records', () => {
  it('are split so that each part fits', () => {
    const changes = Object.fromEntries(['a', 'b', 'c'].map((id) => [id, [{ fieldId: 't', locale: 'en', before: 'x'.repeat(100), after: 'y' }]]));
    const parts = splitChanges(changes, 250);
    expect(parts).toHaveLength(3);
    expect(Object.assign({}, ...parts)).toEqual(changes);
    expect(splitChanges(changes)).toHaveLength(1);
  });
  it('are deleted once they are too old, if the role allows it', async () => {
    const run = (id: string, startedAt: string) => ({ id, startedAt }) as RunSummary;
    const remove = vi.fn().mockRejectedValueOnce(new GatewayError('forbidden', 'no')).mockResolvedValue(undefined);
    const now = Date.parse('2026-12-29');
    const gone = await pruneHistory({ remove } as never, [run('new', '2026-12-20'), run('no', '2026-10-01'), run('old', '2026-10-02')], 30, now);
    expect(gone).toEqual(['old']);
  });
});

describe('using a run again', () => {
  const page = type([field('title'), field('secret')]);
  it('keeps choices that still exist', () => {
    const old = { contentTypes: ['page'], fields: ['title'], locales: ['en-US'], statuses: ['draft' as const], tags: ['howto'] };
    expect(refitScope(old, [page], [], ['en-US'])).toEqual({ scope: old, dropped: false });
  });
  it('warns when something is gone, because the run would cover more', () => {
    expect(refitScope({ contentTypes: ['gone'] }, [page], [], ['en-US'])).toMatchObject({ scope: { contentTypes: [] }, dropped: true });
    expect(refitScope({ fields: ['secret'] }, [page], ['page.secret'], ['en-US']).dropped).toBe(true);
    expect(refitScope({ locales: ['fr'] }, [page], [], ['en-US']).dropped).toBe(true);
  });
});

describe('settings', () => {
  it('fills in anything missing or wrong', () => {
    expect(readSettings(null)).toEqual(DEFAULT_SETTINGS);
    const s = readSettings({ allowPublish: false, undoDays: 5, standards: { names: [{ approved: 'A' }, { approved: ' ' }, null] } });
    expect(s).toMatchObject({ allowPublish: false, undoDays: 30 });
    expect(s.standards.names).toEqual([{ approved: 'A', variants: [] }]);
  });
  it('explains mistakes in the lists of names', () => {
    expect(termProblem([{ approved: 'Acme Router', variants: 'AR, Acme Box' }], 'name')).toBeNull();
    expect(termProblem([{ approved: '', variants: 'AR' }], 'name')).toContain('approved name');
    expect(termProblem([{ approved: 'How-to', variants: '' }, { approved: 'Guide', variants: 'howto' }], 'tag')).toContain('share a spelling');
  });
  it('keeps the entry panel where an admin put it', () => {
    const state = sidebarState({ EditorInterface: { page: { sidebar: { position: 4 } }, old: { sidebar: { position: 0 } } } }, ['page', 'post']);
    expect(state.EditorInterface).toEqual({ page: { sidebar: { position: 4 } }, post: { sidebar: { position: 1 } } });
  });
});

it('keeps entry titles from running as spreadsheet formulas', () => {
  expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
  expect(csvCell('Plain')).toBe('"Plain"');
});
