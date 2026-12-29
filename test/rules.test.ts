import { describe, expect, it } from 'vitest';
import type { Standards, ValueContext } from '../src/engine';
import { cleanEntry, DEFAULT_STANDARDS, diffWords, fieldChanges, normalizeValue, parseDate, RULES, sentenceCase } from '../src/engine';
import { doc, entry, field, p, text, type } from './helpers';

const standards: Standards = {
  ...DEFAULT_STANDARDS,
  names: [{ approved: 'Acme Router', variants: ['Acme Box'] }],
  tags: [{ approved: 'How-to', variants: ['tutorial'] }],
};
const run = (ids: string[], value: unknown, extra: Partial<ValueContext> = {}) =>
  normalizeValue(value, { type: Array.isArray(value) ? 'Array' : 'Symbol', locale: 'en-US', standards, ...extra }, ids).value;

describe('tidy up', () => {
  it('cleans spacing and hidden characters in short text', () => {
    expect(run(['hidden', 'trim', 'spaces'], '\u200b Acme  Router ')).toBe('Acme Router');
    expect(run(['trim', 'spaces'], [' a ', 'b  c'])).toEqual(['a', 'b c']);
  });
  it('leaves long text and empty values alone', () => {
    expect(run(['trim', 'spaces'], ' a  b ', { type: 'Text' })).toBe(' a  b ');
    expect(run(['trim'], '  ')).toBe('  ');
  });
  it('matches allowed values by capitals only', () => {
    const approvedValues = ['In stock', 'Sold out'];
    expect(run(['values'], 'IN STOCK', { approvedValues })).toBe('In stock');
    expect(run(['values'], 'In-stock', { approvedValues })).toBe('In-stock');
    expect(run(['values'], 'a', { approvedValues: ['A', 'Á', 'a'] })).toBe('a');
  });
  it('lowercases only the site name', () => {
    expect(run(['address'], 'HTTPS://WWW.Acme.example/Support')).toBe('https://www.acme.example/Support');
    expect(run(['address'], 'See HTTPS://Acme.example')).toBe('See HTTPS://Acme.example');
    expect(run(['address'], 'https://Me@Acme.example/')).toBe('https://Me@Acme.example/');
  });
  it('removes exact repeats', () => {
    expect(run(['repeats'], ['router', 'wifi', 'router', 'Router'])).toEqual(['router', 'wifi', 'Router']);
  });
});

describe('make consistent', () => {
  const title = (t: string, locale = 'en-US') => run(['titles'], t, { isTitle: true, locale });
  it('puts titles in sentence case', () => {
    expect(title('SPRING SALE ON USB HUBS')).toBe('Spring sale on USB hubs');
    expect(title('How To Choose The Right Plan')).toBe('How to choose the right plan');
    expect(title('Meet Our New iPhone Case On Monday: Order Yours Today')).toBe('Meet our new iPhone case on Monday: Order yours today');
    expect(title('Setting Up Your Acme Router Today')).toBe('Setting up your Acme Router today');
  });
  it('leaves good titles and German alone', () => {
    expect(title('Visit Paris in spring')).toBe('Visit Paris in spring');
    expect(title('Compare plans')).toBe('Compare plans');
    expect(title('Neue Angebote Für Kunden', 'de-DE')).toBe('Neue Angebote Für Kunden');
    expect(sentenceCase('Router', 'en-US', [])).toBe('Router');
  });
  it('reads dates and refuses to guess', () => {
    const d = (t: string, s: Partial<Standards> = {}) => run(['dates'], t, { isDate: true, standards: { ...standards, ...s } });
    for (const t of ['March 5, 2026', '5 March 2026', 'Mar 5th 2026', '2026/3/5', '2026-03-05']) expect(d(t)).toBe('2026-03-05');
    expect(d('03/25/2026')).toBe('2026-03-25');
    expect(d('25/03/2026')).toBe('2026-03-25');
    expect(d('03/05/2026')).toBe('03/05/2026');
    expect(d('03/05/2026', { dateOrder: 'dmy' })).toBe('2026-05-03');
    expect(d('February 30, 2026')).toBe('February 30, 2026');
    expect(d('Spring 2026')).toBe('Spring 2026');
    expect(d('2026-03-05', { dateFormat: 'us' })).toBe('March 5, 2026');
    expect(parseDate('03/05/2026', 'ask')).toHaveProperty('unclear');
  });
  it('uses the approved name however it was spaced', () => {
    const n = (t: string, ty = 'Symbol') => run(['names'], t, { type: ty });
    expect(n('AcmeRouter and ACME router')).toBe('Acme Router and Acme Router');
    expect(n('The Acme Box is here')).toBe('The Acme Router is here');
    expect(n('AcmeRouters')).toBe('AcmeRouters');
    expect(n('Go to acme-router.com/acmerouter or https://x.io/acmerouter `acmerouter`', 'Text')).toBe('Go to acme-router.com/acmerouter or https://x.io/acmerouter `acmerouter`');
  });
  it('does not repeat a word when a variant is part of the approved name', () => {
    const s = { ...standards, names: [{ approved: 'Acme Router Pro', variants: ['Acme Router'] }] };
    expect(run(['names'], 'Acme Router Pro and Acme Router', { standards: s })).toBe('Acme Router Pro and Acme Router Pro');
  });
  it('uses approved names in rich text', () => {
    expect(run(['names'], doc(p(text('An '), text('acmerouter', 'bold'))), { type: 'RichText' })).toEqual(doc(p(text('An '), text('Acme Router', 'bold'))));
  });
  it('merges list variants without repeats', () => {
    expect(run(['tags'], ['how to', 'HowTo', 'Tutorial', 'wifi'])).toEqual(['How-to', 'wifi']);
    expect(run(['tags'], ['wifi', 'wifi'])).toEqual(['wifi', 'wifi']);
  });
});

it('changes nothing the second time', () => {
  const all = RULES.map((r) => r.id);
  const samples: [unknown, Partial<ValueContext>][] = [
    [' THE  ACMEROUTER\u200b GUIDE ', { isTitle: true }],
    ['March 5, 2026', { isDate: true }],
    [['how to', ' HowTo', 'wifi', 'wifi'], {}],
    ['HTTPS://ACME.Example/A', {}],
    ['Why  Your Acme Box Needs A New Home', { isTitle: true }],
  ];
  for (const [value, ctx] of samples) {
    const once = run(all, value, ctx);
    expect(run(all, once, ctx)).toEqual(once);
  }
});

describe('cleaning entries', () => {
  const options = { ruleIds: RULES.map((r) => r.id), standards, scope: {}, dateFields: ['page.date'], tags: [], defaultLocale: 'en-US' };
  it('never touches page addresses and explains unclear dates', () => {
    const plan = cleanEntry(entry({ slug: ' acmerouter ', date: '03/05/2026' }), type([field('slug'), field('date')]), options)!;
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0].blocked).toContain('May 3, 2026');
  });
  it('merges entry tags and keeps public and private apart', () => {
    const e = entry({ title: 'Fine' });
    e.metadata = { tags: ['t1', 't2', 't3'].map((id) => ({ sys: { type: 'Link', linkType: 'Tag', id } })) };
    const tags = [
      { id: 't0', name: 'How-to', visibility: 'public' },
      { id: 't1', name: 'how to', visibility: 'public' },
      { id: 't2', name: 'Tutorial', visibility: 'public' },
      { id: 't3', name: 'wifi', visibility: 'public' },
    ];
    const plan = cleanEntry(e, type([field('title')]), { ...options, tags })!;
    expect(fieldChanges(plan, () => true)[0].after).toEqual(['t0', 't3']);
    expect(plan.changes[0].after).toBe('How-to, wifi');
    const mixed = cleanEntry(e, type([field('title')]), { ...options, tags: tags.map((t) => (t.id === 't0' ? { ...t, visibility: 'private' } : t)) })!;
    expect(mixed.changes[0].blocked).toContain('private');
  });
  it('returns nothing for clean content', () => {
    expect(cleanEntry(entry({ title: 'All good here' }), type([field('title')]), options)).toBeNull();
  });
});

it('shows only the words that changed', () => {
  expect(diffWords('a b c d', 'a x c d')).toEqual([
    { kind: 'same', text: 'a ' },
    { kind: 'removed', text: 'b' },
    { kind: 'added', text: 'x' },
    { kind: 'same', text: ' c d' },
  ]);
});
