import { describe, expect, it } from 'vitest';
import { cleanEntry, DEFAULT_STANDARDS, normalizeValue, searchEntry, SpellingFinder } from '../src/engine';
import { MEDIA_ID, plainId, Space } from '../src/contentful/space';
import { RequestQueue } from '../src/contentful/queue';
import { largeSpace } from '../src/demo/large';
import { pairProblem, pairsTitle, readPairs } from '../src/ui/pairs';
import { doc, entry, field, p, text, type } from './helpers';

const standards = { ...DEFAULT_STANDARDS, words: [{ approved: 'email', variants: ['e-mail'] }, { approved: 'website', variants: ['site', 'web site'] }, { approved: 'our site map', variants: ['site map'] }] };
const run = (value: unknown, ids: string[], kind = 'Text', locale = 'en-US') => normalizeValue(value, { type: kind, locale, standards }, ids).value;
const many = (pairs: [string, string][]) => pairs.map(([find, replace]) => ({ find, replace, wholeWord: true, matchCase: false, keepCase: true }));
const search = (value: string, pairs: [string, string][], id = 'title') =>
  searchEntry(entry({ [id]: value }), type([field('title'), field('slug')]), { queries: many(pairs), scope: {}, includeSlugs: true, defaultLocale: 'en-US' })?.changes.map((c) => c.mark!.text);

describe('several replacements at once', () => {
  it('takes the longest phrase first', () => {
    expect(search('Starter Plan Plus and Starter Plan', [['Starter Plan', 'Basic'], ['Starter Plan Plus', 'Pro']])).toEqual(['Pro', 'Basic']);
  });
  it('can swap two names', () => {
    expect(search('Red then Blue', [['Red', 'Blue'], ['Blue', 'Red']])).toEqual(['Blue', 'Red']);
    expect(search('red-then-blue', [['Red', 'Blue'], ['Blue', 'Red']], 'slug')).toEqual(['blue', 'red']);
  });
  it('reads a pasted list', () => {
    expect(readPairs('Old\tNew\r\n"Say ""hi"""\tHello\n\nA → B\nC -> D\njust words\nE\t')).toEqual({
      pairs: [{ find: 'Old', replace: 'New' }, { find: 'Say "hi"', replace: 'Hello' }, { find: 'A', replace: 'B' }, { find: 'C', replace: 'D' }],
      skipped: 2,
    });
  });
  it('explains what is wrong with a list', () => {
    expect(pairProblem([{ find: 'a', replace: 'b' }, { find: 'A', replace: 'c' }], false)).toContain('listed twice');
    expect(pairProblem([{ find: 'a', replace: 'b' }, { find: 'A', replace: 'c' }], true)).toBeNull();
    expect(pairProblem([{ find: '', replace: 'c' }], true)).toContain('what to find');
    expect(pairsTitle([{ find: 'a', replace: 'b' }, { find: 'c', replace: '' }])).toBe('“a” to “b” and 1 more');
  });
});

describe('languages without spaces', () => {
  it('finds a Latin name that touches Japanese or Korean', () => {
    expect(search('Acmeを使う。新しいAcmeの話。AcmeBoxは別', [['Acme', 'Nova']])).toEqual(['Nova', 'Nova']);
    expect(search('Acme는 빠르다. 우리Acme가 AcmeX', [['Acme', 'Nova']])).toEqual(['Nova', 'Nova']);
  });
});

describe('newer clean-ups', () => {
  it('uses preferred words with the capitals they had', () => {
    expect(run('E-mail us. An e-mail, an E-MAIL.', ['words'])).toBe('Email us. An email, an EMAIL.');
    expect(run('See the site map on our web site.', ['words'])).toBe('See the our site map on our website.');
    expect(run('See our site map.', ['words'])).toBe('See our site map.');
  });
  it('fixes spaces in longer text but not in code, tables or links', () => {
    expect(run('One  two , three .', ['body'])).toBe('One two, three.');
    const md = '    a  b\n| a  | b |\n`x  y`\n```\nq  r\n```\nend  \nnext';
    expect(run(md, ['body'])).toBe(md);
    expect(run('Bonjour : ça va ? Oui .', ['body'], 'Text', 'fr-CA')).toBe('Bonjour : ça va ? Oui.');
    expect(run('a  b', ['body'], 'Symbol')).toBe('a  b');
    const rich = doc(p(text('One  two'), text('let  x', 'code')));
    expect(run(rich, ['body'], 'RichText')).toEqual(doc(p(text('One two'), text('let  x', 'code'))));
  });
  it('spaces units, and leaves codes and versions alone', () => {
    expect(run('10GB, 1.5TB and 20 GB', ['units'])).toBe('10 GB, 1.5 TB and 20 GB');
    expect(run('AB-10GB x10GB 10GBs www.a.example/10GB `10GB`', ['units'])).toBe('AB-10GB x10GB 10GBs www.a.example/10GB `10GB`');
  });
});

describe('titles together with other clean-ups', () => {
  const s = { ...DEFAULT_STANDARDS, names: [{ approved: 'Acme Router', variants: [] }], words: [{ approved: 'iPhone', variants: ['i-phone'] }] };
  const clean = (t: string) => normalizeValue(t, { type: 'Symbol', locale: 'en-US', isTitle: true, standards: s }, ['names', 'words', 'units', 'titles']).value;
  it('still recognizes a title in capitals once a name in it is corrected', () => {
    expect(clean('SPRING SALE ON ACMEROUTER HUBS')).toBe('Spring sale on Acme Router hubs');
    expect(clean('SAVE YOUR I-PHONE BACKUP IN 10GB')).toBe('Save your iPhone backup in 10 GB');
  });
  it('keeps an acronym beside a name', () => {
    for (const t of ['Acme Router API', 'Acme Router FAQ', 'Acme Router API FAQ', 'iPhone 10 GB SSD']) expect(clean(t)).toBe(t);
  });
  it('gives the same answer the second time', () => {
    for (const t of ['SPRING SALE ON ACMEROUTER HUBS', 'Five Things To Know About acme router', 'Visit the Acme Router shop', 'ACME ROUTER']) expect(clean(clean(t) as string)).toBe(clean(t));
    expect(clean('Visit the Acme Router shop')).toBe('Visit the Acme Router shop');
  });
});

describe('looking for misspellings', () => {
  it('finds near misses, and not what the names rule already fixes', () => {
    const f = new SpellingFinder({ approved: 'Acme Router', variants: ['AR-100'] });
    f.addText('Acme Router, acme-router, AcmeRouter, Acme Ruoter, Akme Router and Acme Rooter. Acme Rooter! acme.example');
    expect(f.spellings()).toEqual([{ text: 'Acme Rooter', count: 2 }, { text: 'Acme Ruoter', count: 1 }, { text: 'Akme Router', count: 1 }]);
  });
  it('leaves short names alone', () => {
    const f = new SpellingFinder({ approved: 'Arc', variants: [] });
    f.addText('Arc art are arc');
    expect(f.spellings()).toEqual([]);
  });
});

describe('media', () => {
  it('reads, saves and publishes images next to entries', async () => {
    const fake = largeSpace(30);
    const space = new Space(fake.sdk('page'), fake.cma as never, new RequestQueue(0, 1));
    const [image] = await space.getEntries(['media:img1', 'art1'].slice(0, 1));
    expect(image.sys.contentType.sys.id).toBe(MEDIA_ID);
    image.fields.title['en-US'] = 'New title';
    const saved = await space.saveEntry(image);
    await space.publishEntry(saved);
    const stored = fake.assets.get(plainId(image.sys.id))!;
    expect(stored.fields.title['en-US']).toBe('New title');
    expect(stored.fields.file).toBeTruthy();
    expect(stored.sys.publishedVersion).toBe(7);
    expect(cleanEntry(image, (await space.contentTypes()).at(-1)!, { ruleIds: ['trim'], standards, scope: {}, dateFields: [], tags: [], defaultLocale: 'en-US' })).toBeNull();
  });
});
