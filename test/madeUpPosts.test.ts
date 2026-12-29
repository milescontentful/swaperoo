import { describe, expect, it } from 'vitest';
import type { EntryData } from '../src/engine';
import { cleanEntry, DEFAULT_STANDARDS, fieldChanges, RULES, searchEntry, tickedByDefault } from '../src/engine';
import { posts, postType } from './madeUpPosts';

const search = (e: EntryData, replace = 'Northwind Cloud') =>
  searchEntry(e, postType, { queries: [{ find: 'Northwind Lakehouse', replace, matchCase: false, wholeWord: true, keepCase: true }], scope: {}, includeSlugs: true, defaultLocale: 'en-US' });
const standards = {
  ...DEFAULT_STANDARDS,
  names: [{ approved: 'Northwind Lakehouse', variants: [] }],
  words: [{ approved: 'email', variants: ['e-mail'] }, { approved: 'healthcare', variants: ['health care', 'health-care'] }],
};
const clean = (e: EntryData) => cleanEntry(e, postType, { ruleIds: RULES.map((r) => r.id), standards, scope: {}, dateFields: [], tags: [], defaultLocale: 'en-US' });
const after = (plan: ReturnType<typeof clean>, field: string, locale = 'en-US') => plan?.changes.find((c) => c.fieldId === field && c.locale === locale)?.after;
/** The entry as it would be after saving. */
const saved = (e: EntryData, plan: ReturnType<typeof clean>, picked = tickedByDefault) => {
  const next = structuredClone(e);
  for (const c of plan ? fieldChanges(plan, picked) : []) next.fields[c.fieldId][c.locale] = c.after;
  return next;
};

describe('posts as real Contentful returns them', () => {
  it('finds a name with two spaces or a hidden character beside it', () => {
    const found = search(posts.start)!.changes;
    expect(found.filter((c) => c.fieldId === 'title').map((c) => c.locale)).toEqual(['de', 'en-US', 'he', 'ja']);
    expect(search(posts.two)!.changes.filter((c) => c.fieldId === 'summary')).toHaveLength(3);
  });
  it('leaves none of the old name behind in text once everything is ticked', () => {
    for (const post of Object.values(posts)) {
      const again = search(saved(post, search(post), (c) => !c.blocked));
      expect((again?.changes ?? []).filter((c) => !c.blocked)).toEqual([]);
    }
  });
  it('explains why a long title can’t change', () => {
    expect(search(posts.long, 'Northwind Analytics Cloud')!.changes.every((c) => c.blocked?.includes('256'))).toBe(true);
  });
  it('cleans everything in one go', () => {
    for (const post of Object.values(posts)) expect(clean(saved(post, clean(post)))).toBeNull();
  });
  it('merges list items that became the same, and follows plurals', () => {
    const plan = clean(posts.hospital);
    expect(after(plan, 'keywords')).toBe('Healthcare, healthcare');
    expect(after(plan, 'body')).toContain('The email queue took days. Now emails, Emails and Email alerts');
    expect(after(clean(posts.start), 'title')).toBe('Getting started with Northwind Lakehouse');
  });
  it('leaves code and addresses in Markdown alone', () => {
    const notes = after(clean(posts.five), 'notes');
    expect(notes).toContain('(https://example.com/northwind-lakehouse)\n- `northwind_lakehouse.connect()`\n- Northwind Lakehouse vs.');
  });
});
