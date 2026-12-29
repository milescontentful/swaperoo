import { describe, expect, it } from 'vitest';
import type { ContentTypeDef, EntryData, Scope, TextQuery } from '../src/engine';
import { combinedProblems, fieldChanges, searchEntry, tickedByDefault } from '../src/engine';
import { doc, entry, field, node, p, text, type } from './helpers';

const q = (find: string, replace: string, extra: Partial<TextQuery> = {}): TextQuery => ({ find, replace, matchCase: false, wholeWord: true, keepCase: true, ...extra });
const search = (e: EntryData, t: ContentTypeDef, query: TextQuery, scope: Scope = {}, includeSlugs = true) =>
  searchEntry(e, t, { queries: [query], scope, includeSlugs, defaultLocale: 'en-US' });
/** Searches one short text field and returns it after the change, or null for no match. */
const swap = (value: string, query: TextQuery, ty = 'Symbol') => {
  const plan = search(entry({ title: value }), type([field('title', ty)]), query);
  return plan && fieldChanges(plan, () => true)[0]?.after;
};

describe('matching', () => {
  it('treats what people type as plain text', () => {
    expect(swap('We use C++ daily', q('C++', 'Rust'))).toBe('We use Rust daily');
    expect(swap('Only $5.00 today', q('$5.00', '$6.00'))).toBe('Only $6.00 today');
    expect(swap('Acme (UK) Ltd', q('Acme (UK)', 'Nimbus'))).toBe('Nimbus Ltd');
    expect(swap('Room 315', q('3.5', '4'))).toBeNull();
    expect(swap('Price here', q('here', '$& $1'))).toBe('Price $& $1');
  });
  it('matches whole words unless told not to', () => {
    expect(swap('category cat', q('cat', 'dog'))).toBe('category dog');
    expect(swap('category', q('cat', 'dog', { wholeWord: false }))).toBe('dogegory');
    expect(swap('café', q('caf', 'x'))).toBeNull();
  });
  it('finds words in languages that do not put spaces between them', () => {
    expect(swap('欢迎使用入门计划吧', q('入门计划', '日常计划'))).toBe('欢迎使用日常计划吧');
  });
  it('copies the original capitals, but respects an exact match', () => {
    expect(swap('STARTER PLAN', q('Starter Plan', 'Everyday Plan'))).toBe('EVERYDAY PLAN');
    expect(swap('my starter plan', q('Starter Plan', 'Everyday Plan'))).toBe('my everyday plan');
    expect(swap('buy an iphone', q('iphone', 'iPhone'))).toBe('buy an iPhone');
    expect(swap('STARTER PLAN', q('Starter Plan', 'Everyday Plan', { keepCase: false }))).toBe('Everyday Plan');
    expect(swap('starter plan', q('Starter Plan', 'X', { matchCase: true }))).toBeNull();
  });
  it('sees through non-breaking spaces and curly apostrophes', () => {
    expect(swap('Starter\u00a0Plan', q('Starter Plan', 'New Plan'))).toBe('New Plan');
    expect(swap('children’s menu', q("children's", 'kids’'))).toBe('kids’ menu');
  });
  it('ignores an empty search and a replacement that changes nothing', () => {
    expect(swap('a b', q('  ', 'x'))).toBeNull();
    expect(swap('Acme', q('Acme', 'Acme'))).toBeNull();
  });
  it('changes every match in a field', () => {
    expect(swap('cat, cat and cat', q('cat', 'horse'))).toBe('horse, horse and horse');
  });
});

describe('fields', () => {
  it('changes list items on their own', () => {
    const plan = search(entry({ tags: ['Starter Plan', 'Other'] }), type([field('tags', 'Array')]), q('Starter Plan', 'New'))!;
    expect(fieldChanges(plan, () => true)[0].after).toEqual(['New', 'Other']);
  });
  it('covers every language and says which one', () => {
    const e = entry({ title: 'Plan' });
    e.fields.title.es = 'Plan';
    const t = type([field('title')]);
    expect(search(e, t, q('Plan', 'X'))!.changes.map((c) => c.locale)).toEqual(['en-US', 'es']);
    expect(search(e, t, q('Plan', 'X'), { locales: ['es'] })!.changes.map((c) => c.locale)).toEqual(['es']);
  });
  it('leaves archived entries, protected fields and read-only fields alone', () => {
    const t = type([field('title')]);
    expect(search(entry({ title: 'Plan' }, { archivedVersion: 1 }), t, q('Plan', 'X'))).toBeNull();
    expect(search(entry({ title: 'Plan' }), t, q('Plan', 'X'), { excludedFields: ['page.title'] })).toBeNull();
    expect(search(entry({ title: 'Plan' }), type([field('title', 'Symbol', { disabled: true })]), q('Plan', 'X'))).toBeNull();
  });
  it('uses hyphens in page addresses and leaves them unticked', () => {
    const plan = search(entry({ slug: 'starter-plan-faq' }), type([field('slug')]), q('Starter Plan', 'Everyday Plan'))!;
    expect(plan.changes[0].caution).toBe('slug');
    expect(tickedByDefault(plan.changes[0])).toBe(false);
    expect(fieldChanges(plan, () => true)[0].after).toBe('everyday-plan-faq');
    expect(search(entry({ slug: 'starter-plan' }), type([field('slug')]), q('Starter Plan', 'X'), {}, false)).toBeNull();
  });
  it('leaves words inside links unticked', () => {
    const plan = search(entry({ body: 'Acme: see https://acme.com/x, [site](/acme) or hi@acme.com' }), type([field('body', 'Text')]), q('Acme', 'Nimbus'))!;
    expect(plan.changes.map((c) => c.caution)).toEqual([undefined, 'link', 'link', 'link']);
    expect(fieldChanges(plan, tickedByDefault)[0].after).toBe('Nimbus: see https://acme.com/x, [site](/acme) or hi@acme.com');
  });
});

describe('field rules', () => {
  it('blocks text that would be too long', () => {
    const plan = search(entry({ title: 'a'.repeat(250) + ' b' }), type([field('title')]), q('b', 'long word'))!;
    expect(plan.changes[0].blocked).toContain('256');
    expect(fieldChanges(plan, () => true)).toEqual([]);
  });
  it('blocks values outside a fixed list, and clearing a required field', () => {
    const t = type([field('title', 'Symbol', { validations: [{ in: ['Red', 'Blue'] }] })]);
    expect(search(entry({ title: 'Red' }), t, q('Red', 'Green'))!.changes[0].blocked).toBeTruthy();
    expect(search(entry({ title: 'Red' }), t, q('Red', 'Blue'))!.changes[0].blocked).toBeUndefined();
    const r = type([field('title', 'Symbol', { required: true })]);
    expect(search(entry({ title: 'Red' }), r, q('Red', ''))!.changes[0].blocked).toBeTruthy();
  });
  it('notices when changes only fit one at a time', () => {
    const t = type([field('title', 'Symbol', { validations: [{ size: { max: 10 } }] })]);
    const plan = search(entry({ title: 'ab ab ab' }), t, q('ab', 'abcd'))!;
    expect(plan.changes.every((c) => !c.blocked)).toBe(true);
    expect(combinedProblems(plan, t, () => true).size).toBe(1);
    expect(combinedProblems(plan, t, (c) => c === plan.changes[0]).size).toBe(0);
  });
});

describe('rich text', () => {
  const t = type([field('body', 'RichText')]);
  const run = (d: unknown, query: TextQuery) => search(entry({ body: d }), t, query);

  it('changes text and keeps its formatting', () => {
    const plan = run(doc(p(text('Get the '), text('Starter Plan', 'bold'), text(' now'))), q('Starter Plan', 'New Plan'))!;
    expect(fieldChanges(plan, () => true)[0].after).toEqual(doc(p(text('Get the '), text('New Plan', 'bold'), text(' now'))));
  });
  it('offers a half-bold phrase unticked, and gives it the look of the longest part', () => {
    const plan = run(doc(p(text('Get the '), text('Starter', 'bold'), text(' Plan now'))), q('Starter Plan', 'New Plan'))!;
    expect(plan.changes[0]).toMatchObject({ caution: 'format' });
    expect(tickedByDefault(plan.changes[0])).toBe(false);
    expect(fieldChanges(plan, () => true)[0].after).toEqual(doc(p(text('Get the '), text('New Plan', 'bold'), text(' now'))));
  });
  it('leaves a phrase that is half link or half code to a person', () => {
    const link = node('hyperlink', [text('Starter')], { uri: 'https://acme.com' });
    expect(run(doc(p(link, text(' Plan'))), q('Starter Plan', 'New Plan'))!.changes[0].blocked).toBeTruthy();
    expect(run(doc(p(text('Starter', 'code'), text(' Plan'))), q('Starter Plan', 'New Plan'))!.changes[0].blocked).toBeTruthy();
  });
  it('joins pieces that look the same', () => {
    const plan = run(doc(p(text('Star'), text('ter Plan'))), q('Starter Plan', 'New Plan'))!;
    expect(fieldChanges(plan, () => true)[0].after).toEqual(doc(p(text('New Plan'), text(''))));
  });
  it('reaches lists, tables and links, and keeps link addresses unticked', () => {
    const link = node('hyperlink', [text('Acme site')], { uri: 'https://acme.com' });
    const plan = run(doc(node('unordered-list', [node('list-item', [p(text('See '), link)])])), q('Acme', 'Nimbus'))!;
    expect(plan.changes.map((c) => [c.fieldName, c.caution])).toEqual([['Body', undefined], ['Body, link address', 'link']]);
    const after = JSON.stringify(fieldChanges(plan, () => true)[0].after);
    expect(after).toContain('https://nimbus.com');
    expect(after).toContain('Nimbus site');
  });
  it('never matches across an embedded entry', () => {
    expect(run(doc(p(text('Starter '), node('embedded-entry-inline', []), text('Plan'))), q('Starter Plan', 'X'))).toBeNull();
  });
  it('does not change the original', () => {
    const d = doc(p(text('Acme')));
    const copy = structuredClone(d);
    fieldChanges(run(d, q('Acme', 'X'))!, () => true);
    expect(d).toEqual(copy);
  });
});
