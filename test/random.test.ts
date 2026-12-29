import { expect, it } from 'vitest';
import type { EntryData, EntryPlan } from '../src/engine';
import { cleanEntry, searchEntry, fieldChanges, RULES, DEFAULT_STANDARDS } from '../src/engine';
import { postType } from './madeUpPosts';

let seed = 7;
const r = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor(seed / 65536) % n;
};
const W = ['Acme Router', 'acme-router', 'ACME ROUTER', 'AcmeRouter', 'Acme  Router', 'Acme\u00a0Router', "Acme Router's", 'e-mail', 'E-mails', 'EMAIL', 'web site', '10GB', '2.5TB', 'API', 'How', 'to', 'THE', 'Big', 'Sale', ',', ' ,', ' .', '!', '?', ':', '\u200b', '\u200c', '  ', '(', ')', '"', '“', '”', '👩\u200d💻', '日本', '한국', 'を', 'https://acme-router.com/Acme-Router', 'a@acme.com', '`acme router`', '[Acme Router](/acme-router)', '\n', '\n- ', '| a |', 'É', 'ß', 'İ', 'ǅ', 'I', "i'm", '&nbsp;', '<b>', '$&', '$1', '2026', 'IPHONE', 'iPhone', '-', '—', 'x', 'may'];
const text = (n: number) => Array.from({ length: 1 + r(n) }, () => W[r(W.length)] + (r(4) ? ' ' : '')).join('');
const marks = [[], [], [], ['bold'], ['italic'], ['code'], ['bold', 'italic']];
const tn = () => ({ nodeType: 'text', value: r(12) ? text(3) : '', marks: marks[r(7)].map((type) => ({ type })), data: {} });
const doc = () => ({ nodeType: 'document', data: {}, content: Array.from({ length: 1 + r(3) }, () => ({ nodeType: 'paragraph', data: {}, content: Array.from({ length: 1 + r(5) }, () => r(6) ? tn() : { nodeType: 'hyperlink', data: { uri: 'https://x.com/acme router' }, content: [tn()] }) })) });

/** The same random mess on every run, so a failure can be repeated. */
it('handles random messy content without leftovers or surprises', () => {
  const standards = { ...DEFAULT_STANDARDS, names: [{ approved: 'Acme Router', variants: ['AR-1'] }, { approved: 'iPhone', variants: [] }], words: [{ approved: 'email', variants: ['e-mail'] }, { approved: 'website', variants: ['web site'] }] };
  const type = { ...postType, fields: postType.fields.map((f) => ({ ...f, required: false, validations: [] })) };
  const save = (e: EntryData, plan: EntryPlan | null) => {
    const next = structuredClone(e);
    for (const c of plan ? fieldChanges(plan, (x) => !x.blocked) : []) {
      expect(c.before).toEqual(e.fields[c.fieldId][c.locale]); // What an undo puts back.
      next.fields[c.fieldId][c.locale] = c.after;
    }
    return next;
  };
  const clean = (e: EntryData) => cleanEntry(e, type, { ruleIds: RULES.map((x) => x.id), standards, scope: {}, dateFields: [], tags: [], defaultLocale: 'en-US' });
  for (let i = 0; i < 1500; i++) {
    const locale = ['en-US', 'de', 'fr', 'tr', 'ja'][r(5)];
    const fields = { title: { [locale]: text(7) }, notes: { [locale]: text(14) }, keywords: { [locale]: [text(2), text(2), text(2)] }, body: { [locale]: doc() } };
    const e = { sys: { id: 'x', version: 1, contentType: { sys: { id: type.id } } }, metadata: { tags: [] }, fields } as unknown as EntryData;
    expect(clean(save(e, clean(e)))?.changes ?? []).toEqual([]);

    const query = { find: 'Acme Router', replace: ['Nimbus Box', '$& $1', ''][r(3)], matchCase: !r(3), wholeWord: !!r(3), keepCase: !!r(2) };
    const search = (x: EntryData) => searchEntry(x, type, { queries: [query], scope: {}, includeSlugs: true, defaultLocale: 'en-US' });
    const left = search(save(e, search(e)))?.changes.filter((c) => !c.blocked) ?? [];
    if (query.replace === 'Nimbus Box') expect(left).toEqual([]);
  }
});
