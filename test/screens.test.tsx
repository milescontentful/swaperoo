// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RUN_TYPE_ID } from '../src/contentful/space';
import { ensureRunType } from '../src/contentful/history';
import type { FakeContentful } from '../src/demo/fakeContentful';
import { sampleSpace } from '../src/demo/sample';
import { App } from '../src/ui/App';

vi.mock('../src/contentful/queue', async (load) => {
  const { RequestQueue } = await load<typeof import('../src/contentful/queue')>();
  return { RequestQueue: class extends RequestQueue { constructor() { super(0, 1); } } };
});

afterEach(cleanup);
const user = userEvent.setup({ delay: null });
const wait = { timeout: 5000 };
const button = (name: string | RegExp) => screen.findByRole('button', { name }, wait);
const heading = (name: string | RegExp) => screen.findByRole('heading', { name }, wait);
const press = async (name: string | RegExp) => user.click(await button(name));
const inDialog = async (name: RegExp) => {
  const b = await within(await screen.findByRole('dialog', {}, wait)).findByRole('button', { name }, wait);
  await vi.waitFor(() => expect((b as HTMLButtonElement).disabled).toBe(false), wait);
  return b;
};

async function open(change: (f: FakeContentful) => void = () => undefined, location = 'page', extra = {}) {
  const fake = sampleSpace(0);
  await ensureRunType(fake.cma as never);
  change(fake);
  render(<App sdk={fake.sdk(location, extra)} />);
  return fake;
}
const search = async (find: string, replace: string) => {
  await user.type(await screen.findByLabelText(/^Find/, {}, wait), find);
  await user.type(screen.getByLabelText('Replace with'), replace);
  await press('Find matches');
};
const title = (f: FakeContentful, id: string) => f.entries.get(id)!.fields.title['en-US'];
const records = (f: FakeContentful) => [...f.entries.values()].filter((e) => e.sys.contentType.sys.id === RUN_TYPE_ID);

describe('search and replace', () => {
  it('saves without publishing, then undoes the run', async () => {
    const fake = await open();
    await search('Starter Plan', 'Everyday Plan');
    // The keyboard and screen reader follow along to the results.
    expect(document.activeElement!.contains(await heading('17 matches in 8 entries'))).toBe(true);
    expect(document.activeElement!.className).toBe('sw-arrive');
    await press(/^Save 13 changes/);
    await user.click(await inDialog(/^Save 13/));
    await heading(/^Done. 7 entries changed/);
    expect(title(fake, 'a1')).toBe('Everyday Plan');
    expect(fake.entries.get('a1')!.fields.slug['en-US']).toBe('starter-plan');
    expect(fake.calls).not.toContain('entry.publish');
    expect(records(fake)).toHaveLength(2);
    await press('Undo this run');
    await heading('This run was undone');
    expect(title(fake, 'a1')).toBe('Starter Plan');
  });

  it('names the entries that use the ones going live before publishing', async () => {
    const fake = await open();
    await search('Starter Plan', 'Everyday Plan');
    await press('Save and publish');
    const go = await inDialog(/^Publish 5 entries/);
    expect(screen.getByRole('dialog').textContent).toContain('3 other entries use them');
    expect(fake.calls).not.toContain('entry.update');
    await user.click(go);
    await heading(/^Done/);
    expect(fake.calls.filter((c) => c === 'entry.publish')).toHaveLength(5);
    expect(fake.entries.get('a3')!.sys.publishedVersion).toBe(5);
  });

  it('lists where words are used without ticking their removal', async () => {
    const fake = await open();
    await user.type(await screen.findByLabelText(/^Find/, {}, wait), 'Starter Plan');
    await press('Find matches');
    await heading('17 matches in 8 entries');
    await screen.findByText(/nothing is ticked yet/);
    expect(screen.queryByText('After')).toBeNull();
    expect((await button('Save 0 changes') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save and publish' })).toBeNull();
    await press('Tick all');
    await press(/^Save 1\d changes/);
    await user.click(await inDialog(/^Save/));
    await heading(/^Done/);
    expect(fake.entries.get('a5')!.fields.title['en-US']).not.toMatch(/starter plan/i);
  });

  it('narrows a search to entries with a tag', async () => {
    await open();
    await user.click(await button(/^Entry tags/));
    await user.click(await screen.findByLabelText('how to', {}, wait));
    await search('Starter Plan', 'Everyday Plan');
    await heading(/ in 1 entry$/);
  });

  it('keeps a preview and its ticks while another tab is open', async () => {
    const fake = await open();
    await search('Starter Plan', 'Everyday Plan');
    await heading('17 matches in 8 entries');
    await user.click(screen.getAllByRole('checkbox', { checked: true })[0]);
    const label = (await button(/^Save \d+ change/)).textContent!;
    await user.click(screen.getByRole('tab', { name: 'Past runs' }));
    expect(screen.queryByRole('heading', { name: '17 matches in 8 entries' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Search and replace' }));
    await press(label);
    await user.click(await inDialog(/^Save/));
    await heading(/^Done/);
    // A finished run can be undone from the other tab, so its result isn't kept here.
    const past = screen.getByRole('tab', { name: 'Past runs' });
    await vi.waitFor(() => expect(past.hasAttribute('data-disabled')).toBe(false), wait);
    await user.click(past);
    await user.click(screen.getByRole('tab', { name: 'Search and replace' }));
    await button('Find matches');
    expect(screen.queryByRole('heading', { name: /^Done/ })).toBeNull();
    expect(records(fake)).toHaveLength(2);
  });

  it('hides publishing from people whose role does not allow it', async () => {
    await open((f) => (f.mayPublish = false));
    await search('Starter Plan', 'Everyday Plan');
    await button(/^Save 13/);
    expect(screen.queryByRole('button', { name: 'Save and publish' })).toBeNull();
  });

  it('leaves an entry alone when a colleague edits it during the review', async () => {
    const fake = await open();
    await search('Starter Plan', 'Everyday Plan');
    await button(/^Save 13/);
    fake.editElsewhere('a1', 'title', 'Edited by a colleague');
    await press(/^Save 13/);
    await user.click(await inDialog(/^Save 13/));
    await heading(/^Done. 6 entries/);
    expect(title(fake, 'a1')).toBe('Edited by a colleague');
    expect(screen.getByText(/edited this entry after you previewed it/)).toBeTruthy();
  });

  it('still offers undo when the role cannot save records in the space', async () => {
    const fake = await open((f) => (f.refuseRecords = true));
    await search('Starter Plan', 'Everyday Plan');
    await press(/^Save 13/);
    await user.click(await inDialog(/^Save 13/));
    await screen.findByText(/undo only works until you close this page/, {}, wait);
    await press('Undo this run');
    await heading('This run was undone');
    expect(title(fake, 'a1')).toBe('Starter Plan');
  });

  it('makes several replacements in one run, from a pasted list', async () => {
    const fake = await open();
    await press('Paste a list');
    await user.click(await screen.findByLabelText('Your list'));
    await user.paste('Starter Plan\tFamily Plan\nFamily Plan\tStarter Plan');
    await press('Add these');
    await press('Find matches');
    await press(/^Save \d/);
    await user.click(await inDialog(/^Save \d/));
    await heading(/^Done/);
    expect([title(fake, 'a1'), title(fake, 'b2')]).toEqual(['Family Plan', 'Starter Plan']);
    await press('Start again');
    expect((screen.getByLabelText('Find, row 2') as HTMLInputElement).value).toBe('Family Plan');
  });

  it('never ticks a page or link address unless asked', async () => {
    const fake = await open();
    await search('Starter Plan', 'Everyday Plan');
    await press('Untick all');
    await button(/^Save 0 changes/);
    await press('Tick all');
    await button(/^Save 14 changes/); // The half-bold one too.
    await user.selectOptions(screen.getByLabelText('Show'), 'address');
    await press(/^Tick \d+ address/);
    await press(/^Save 1[5-9] changes/);
    expect((await screen.findByRole('dialog', {}, wait)).textContent).toContain('Links to the old addresses may stop working');
    await user.click(await inDialog(/^Save/));
    await heading(/^Done/);
    expect(fake.entries.get('a1')!.fields.slug['en-US']).toBe('everyday-plan');
  });

  it('filters the results, and ticks only what is shown', async () => {
    await open();
    await search('Starter Plan', 'Everyday Plan');
    await heading('17 matches in 8 entries');
    await press('Untick all');
    await user.selectOptions(screen.getByLabelText('Filter by language'), 'es');
    await heading('2 matches in 1 entry');
    await press('Tick all');
    await button(/^Save 2 changes/);
    await user.type(screen.getByLabelText('Filter by words'), 'no such words');
    await screen.findByText('Nothing matches these filters.');
  });

  it('judges a field by all its ticked changes, also those a filter hides', async () => {
    await open((f) => {
      f.contentTypes.get('page')!.fields.find((x: { id: string }) => x.id === 'title').validations = [{ size: { max: 14 } }];
      f.entries.get('a5')!.fields.title['en-US'] = 'Zap Zap Zap';
    });
    await search('Zap', 'Zapped');
    await heading('3 matches in 1 entry');
    const rows = () => screen.getAllByRole('checkbox', { name: /^Title/ });
    await press('Untick all');
    await user.click(rows()[0]);
    await button('Save 1 change');
    await user.selectOptions(screen.getByLabelText('Show'), 'unticked');
    await heading('2 matches in 1 entry');
    await screen.findByText('1 ticked change is hidden by these filters and will be saved too.');
    await user.click(rows()[0]);
    await screen.findByText(/Untick some changes in this field/);
    expect(((await button('Save 0 changes')) as HTMLButtonElement).disabled).toBe(true);
  });

  it('starts with the words passed on by the entry panel', async () => {
    await open(undefined, 'page', { path: '/?find=Family%20Plan' });
    expect(((await screen.findByLabelText(/^Find/, {}, wait)) as HTMLInputElement).value).toBe('Family Plan');
  });
});

describe('clean up', () => {
  const cleanTab = async () => user.click(await screen.findByRole('tab', { name: 'Clean up' }, wait));
  it('shows what each clean-up would change, and changes nothing', async () => {
    const fake = await open();
    await cleanTab();
    await press('Check my content');
    await screen.findByText(/entries were checked/, {}, wait);
    const rule = screen.getByRole('checkbox', { name: 'Remove spaces at the start and end' }).closest('.sw-rule')!;
    const count = Number(/(\d+) changes? in/.exec(rule.textContent!)![1]);
    expect(fake.calls).not.toContain('entry.update');
    // The preview of that one clean-up finds the same number, and the other counts are still there afterwards.
    await press('Show them: Remove spaces at the start and end');
    await heading(new RegExp(`^${count} possible change`));
    await press('Change clean-up');
    await screen.findByText(/entries were checked/, {}, wait);
    await button('Show them: Remove spaces at the start and end');
  });
  it('doesn’t start a failed run again when checking', async () => {
    const fake = await open();
    await cleanTab();
    const real = fake.cma.entry.getMany;
    fake.cma.entry.getMany = async () => { throw Object.assign(new Error('No way in'), { status: 400 }); };
    await press('Preview changes');
    await screen.findByText('That didn’t work', {}, wait);
    fake.cma.entry.getMany = real;
    await press('Check my content');
    await screen.findByText(/entries were checked/, {}, wait);
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByRole('heading', { name: /possible change/ })).toBeNull();
    await button('Preview changes');
  });
  it('previews first, and can save straight away after that', async () => {
    const fake = await open();
    await cleanTab();
    await button('Preview changes');
    expect(screen.queryByRole('button', { name: 'Save without a preview' })).toBeNull();
    await press('Preview changes');
    await press(/^Save \d+ change/);
    await user.click(await inDialog(/^Save/));
    await heading(/^Done/);
    expect(title(fake, 'a6')).toBe('Lark Box knife set');
    expect(fake.entries.get('a6')!.fields.stock['en-US']).toBe('In stock');

    fake.editElsewhere('b2', 'title', 'Family  Plan ');
    await press('Start again');
    await press('Save without a preview');
    await heading(/^Done. 1 entry changed/);
    expect(title(fake, 'b2')).toBe('Family Plan');
    expect(fake.calls).not.toContain('entry.publish');
  });
});

describe('past runs and the entry panel', () => {
  const makeRun = async () => {
    const fake = await open();
    await search('Starter Plan', 'Everyday Plan');
    await press(/^Save 13/);
    await user.click(await inDialog(/^Save 13/));
    await heading(/^Done/);
    cleanup();
    return fake;
  };
  it('undoes a run from the list after the page was closed', async () => {
    const fake = await makeRun();
    render(<App sdk={fake.sdk('page')} />);
    await user.click(await screen.findByRole('tab', { name: 'Past runs' }, wait));
    await press(/^Open “Starter Plan”/);
    await press('Undo this run');
    await heading('This run was undone');
    expect(title(fake, 'a1')).toBe('Starter Plan');
  });
  it('fills in the form from an earlier run, and waits to be started', async () => {
    const fake = await makeRun();
    render(<App sdk={fake.sdk('page')} />);
    await user.click(await screen.findByRole('tab', { name: 'Past runs' }, wait));
    fake.calls.length = 0;
    await press(/^Use again: “Starter Plan”/);
    expect(((await screen.findByLabelText(/^Find/, {}, wait)) as HTMLInputElement).value).toBe('Starter Plan');
    expect((screen.getByLabelText('Replace with') as HTMLInputElement).value).toBe('Everyday Plan');
    expect(fake.calls.filter((c) => c !== 'tag.getMany')).toEqual([]);
    fake.editElsewhere('b2', 'title', 'A new Starter Plan page');
    await press('Find matches');
    // Page addresses, a half-bold phrase and a locked entry were left out last time, and the new title is found.
    await heading(/^5 matches/);
  });
  it('saves a run under a name, and keeps it past the undo period', async () => {
    const fake = await makeRun();
    const page = () => render(<App sdk={fake.sdk('page')} />);
    page();
    await user.click(await screen.findByRole('tab', { name: 'Past runs' }, wait));
    await press(/^Save “Starter Plan”/);
    await user.clear(screen.getByLabelText('Name for this run'));
    await user.type(screen.getByLabelText('Name for this run'), 'Plan rename');
    await press('Save name');
    await button('Stop saving Plan rename');
    for (const r of records(fake)) if (r.fields.summary) (r.fields.summary['en-US'] as { startedAt: string }).startedAt = '2020-01-01T00:00:00.000Z';
    cleanup();
    page();
    await user.click(await screen.findByRole('tab', { name: 'Past runs' }, wait));
    await press('Use again: Plan rename');
    expect(((await screen.findByLabelText(/^Find/, {}, wait)) as HTMLInputElement).value).toBe('Starter Plan');
    expect(records(fake)).toHaveLength(2);
  });
  it('keeps the person on the screen while an undo is running', async () => {
    const fake = await makeRun();
    render(<App sdk={fake.sdk('page')} />);
    await user.click(await screen.findByRole('tab', { name: 'Past runs' }, wait));
    await press(/^Open “Starter Plan”/);
    let release = () => undefined as void;
    const real = fake.cma.entry.update;
    fake.cma.entry.update = (p, b) => new Promise<void>((r) => (release = r)).then(() => ((fake.cma.entry.update = real), real(p, b)));
    await press('Undo this run');
    await heading('Undoing the run');
    expect((screen.getByRole('tab', { name: 'Clean up' }) as HTMLButtonElement).disabled || screen.getByRole('tab', { name: 'Clean up' }).getAttribute('aria-disabled') === 'true' || screen.getByRole('tab', { name: 'Clean up' }).hasAttribute('data-disabled')).toBe(true);
    expect((screen.getByRole('button', { name: 'Back to past runs' }) as HTMLButtonElement).disabled).toBe(true);
    release();
    cleanup();
  });
  it('undoes the last change to one entry from its panel', async () => {
    const fake = await makeRun();
    render(<App sdk={fake.sdk('entry-sidebar', { entryId: 'a1' })} />);
    await press('Undo it in this entry');
    await screen.findByText(/The old words are back/, {}, wait);
    expect(title(fake, 'a1')).toBe('Starter Plan');
    expect(title(fake, 'a5')).toBe('Can I pause my everyday plan?');
  });
  it('opens the full page with the words typed in the panel', async () => {
    const fake = await open(undefined, 'entry-sidebar', { entryId: 'a1' });
    await user.type(await screen.findByLabelText('Find in every entry', {}, wait), 'starter plan');
    expect(screen.getByText('Found 6 times in this entry.')).toBeTruthy();
    await press('Open search and replace');
    expect(fake.opened).toEqual([{ path: '/?find=starter%20plan' }]);
  });
});

describe('when Contentful does not answer', () => {
  it('can try again to load', async () => {
    let down = true;
    await open((f) => {
      const real = f.cma.contentType.getMany;
      f.cma.contentType.getMany = async (p) => {
        if (down) throw Object.assign(new Error('no'), { status: 403 });
        return real(p);
      };
    });
    await screen.findByText('Swaperoo couldn’t load', {}, wait);
    down = false;
    await press('Try again');
    await button('Find matches');
  });
  it('keeps the form when a search fails', async () => {
    await open((f) => {
      f.cma.entry.getMany = async () => {
        throw new Error('Network Error');
      };
    });
    await search('Starter Plan', 'Everyday Plan');
    await screen.findByText('That didn’t work', {}, wait);
    expect((screen.getByLabelText(/^Find/) as HTMLInputElement).value).toBe('Starter Plan');
  });
  it('shows further links in the publish dialog when asked', async () => {
    await open();
    await search('Starter Plan', 'Everyday Plan');
    await press('Save and publish');
    await inDialog(/^Publish 5/);
    await press('Check what uses those, too');
    await screen.findByText(/more entr(y uses|ies use) those|Nothing else uses those/, {}, wait);
  });
});

describe('settings', () => {
  const install = async (change?: (f: FakeContentful) => void) => {
    const fake = sampleSpace(0);
    fake.parameters = null;
    fake.installed = false;
    change?.(fake);
    render(<App sdk={fake.sdk('app-config')} />);
    await heading('Set up Swaperoo');
    return fake;
  };
  it('installs with the choices as they are', async () => {
    const fake = await install();
    expect(await fake.pressSave()).toBe(true);
    expect(fake.contentTypes.get(RUN_TYPE_ID)!.sys.publishedVersion).toBeTruthy();
    expect(fake.parameters).toMatchObject({ allowPublish: true, historyIn: 'space', undoDays: 30 });
    expect(fake.editorState).toEqual({ EditorInterface: {} });
    // Saving again must not add the content type twice.
    expect(await fake.pressSave()).toBe(true);
    expect(fake.calls.filter((c) => c === 'contentType.create')).toHaveLength(1);
  });
  it('says why when the current settings can’t be read', async () => {
    const fake = await install();
    fake.failStateReads = true;
    expect(await fake.pressSave()).toBe(false);
    expect(fake.notices.at(-1)).toMatch(/couldn’t be saved/);
    fake.failStateReads = false;
    expect(await fake.pressSave()).toBe(true);
  });
  it('saves names and shows the panel where asked', async () => {
    const fake = await install();
    await press('Add a name');
    await user.type(screen.getByLabelText('Product and brand names: approved form'), 'Larkbox');
    await user.type(screen.getByLabelText('Product and brand names: also written as'), 'Lark Box, LBX');
    await user.click(screen.getByLabelText('Show it for every content type'));
    expect(await fake.pressSave()).toBe(true);
    expect(fake.parameters).toMatchObject({ standards: { names: [{ approved: 'Larkbox', variants: ['Lark Box', 'LBX'] }] } });
    expect(Object.keys(fake.editorState!.EditorInterface)).toEqual(['post', 'page', 'product']);
  });
  it('finds misspellings and adds the ones that are chosen', async () => {
    const fake = await install((f) => f.editElsewhere('b2', 'title', 'Larkbx family plan'));
    expect(screen.queryByRole('button', { name: /^Look for/ })).toBeNull();
    await press('Add a name');
    await user.type(screen.getByLabelText('Product and brand names: approved form'), 'Larkbox');
    await press(/^Look for misspellings/);
    await press('Add Larkbx');
    expect(await fake.pressSave()).toBe(true);
    expect(fake.parameters).toMatchObject({ standards: { names: [{ approved: 'Larkbox', variants: ['Larkbx'] }] } });
  });
  it('asks what a preferred word replaces', async () => {
    const fake = await install();
    await press('Add a word');
    await user.type(screen.getByLabelText('Preferred words: approved form'), 'email');
    expect(await fake.pressSave()).toBe(false);
    expect(fake.notices[0]).toContain('should replace');
  });
  it('adds nothing to the space when records stay in the browser', async () => {
    const fake = await install();
    await user.selectOptions(screen.getByLabelText('Keep them in'), 'browser');
    expect(await fake.pressSave()).toBe(true);
    expect(fake.contentTypes.has(RUN_TYPE_ID)).toBe(false);
  });
  it('stops the install and says why when the content type cannot be added', async () => {
    const fake = await install((f) => {
      f.cma.contentType.createWithId = async () => {
        throw Object.assign(new Error('no'), { status: 403 });
      };
    });
    expect(await fake.pressSave()).toBe(false);
    expect(fake.notices[0]).toContain('Your role doesn’t allow this change');
  });
});
