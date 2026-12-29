import type { EntryData } from '../engine';
import { DEFAULT_SETTINGS } from '../contentful/settings';
import { FakeContentful } from './fakeContentful';

/**
 * A large, untidy, made-up space: the blog and product pages of a data company
 * that wrote its own product names in many ways, in five languages. The same
 * seed always gives the same space.
 */
export const LARGE_LOCALES = { 'en-US': 'English', de: 'German', 'fr-CA': 'French (Canada)', ja: 'Japanese', ar: 'Arabic' };
const LOCALES = Object.keys(LARGE_LOCALES);

const f = (id: string, name: string, type: string, extra = {}) => ({ id, name, type, localized: true, required: false, disabled: false, omitted: false, ...extra });
const LIST = { items: { type: 'Symbol' } };
const LINKS = { items: { type: 'Link', linkType: 'Entry' } };
const type = (id: string, name: string, displayField: string, fields: ReturnType<typeof f>[]) => ({ sys: { id, version: 2, publishedVersion: 1 }, name, displayField, fields });

const contentTypes = [
  type('article', 'Blog article', 'title', [
    f('title', 'Title', 'Symbol', { required: true }),
    f('slug', 'Address', 'Symbol', { validations: [{ regexp: { pattern: '^[a-z0-9-]+$' } }] }),
    f('excerpt', 'Excerpt', 'Text'),
    f('body', 'Body', 'RichText'),
    f('markdown', 'Technical notes', 'Text'),
    f('date', 'Publish date', 'Symbol', { localized: false }),
    f('topics', 'Topics', 'Array', LIST),
    f('author', 'Author', 'Link', { linkType: 'Entry', localized: false }),
    f('related', 'Related', 'Array', { ...LINKS, localized: false }),
    f('hero', 'Main image', 'Link', { linkType: 'Asset', localized: false }),
    f('tracking', 'Tracking', 'Object', { localized: false }),
    f('internal', 'Internal note', 'Symbol', { disabled: true }),
  ]),
  type('author', 'Author', 'name', [f('name', 'Name', 'Symbol', { localized: false }), f('bio', 'Biography', 'Text')]),
  type('product', 'Product page', 'name', [
    f('name', 'Name', 'Symbol'),
    f('status', 'Status', 'Symbol', { localized: false, validations: [{ in: ['Generally available', 'Preview', 'Retired'] }] }),
    f('seoTitle', 'Search title', 'Symbol', { validations: [{ size: { max: 60 } }] }),
    f('seoDescription', 'Search description', 'Text', { validations: [{ size: { min: 20, max: 160 } }] }),
    f('docs', 'Documentation link', 'Symbol', { localized: false }),
    f('code', 'Product code', 'Symbol', { localized: false, validations: [{ regexp: { pattern: '^[A-Z]{2}-\\d{3}$' } }] }),
  ]),
  type('question', 'Common question', 'question', [f('question', 'Question', 'Symbol'), f('answer', 'Answer', 'RichText'), f('topics', 'Topics', 'Array', LIST)]),
];

const NAMES = ['Lakeside', 'LakeSide', 'Lake Side', 'lakeside', 'LAKESIDE', 'Lake-Side', 'Lakesíde'];
const TOPICS = ['Data engineering', 'data engineering', 'Data Engineering ', 'Data-engineering', 'AI', 'ai', 'Governance', 'governance', 'Best practices', 'Best Practices', 'best-practices'];
const START = ['Getting started with', 'What’s new in', 'HOW TO MIGRATE TO', 'Five Things To Know About', 'Why we built', 'Lessons from a year of', 'A Deep Dive Into'];
const END = ['for retail teams', 'at 10TB a day', '(part 2)', '– the short version', 'in C++ & SQL', 'without downtime 🚀', 'for $5.00 a month'];
const LINES = [
  'Teams move faster when everyone reads from the same table.',
  'The pipeline runs every 15  minutes and costs less than $5.00 a day.',
  'Before the migration, reports took 3hrs; now they take 40 sec.',
  'Don’t forget to log-in with your work email before you login to the console .',
  'Set the timeout to 30s, then e-mail sales@lakeside.example or visit www.lakeside.example/start.',
  'It isn\u00a0hard: open the workspace, pick a cluster and press Run.',
  'We saw a 40 % drop in cost , and nobody noticed the switch.',
];
const OTHER: Record<string, string[]> = {
  de: ['Mit {n} lesen alle Teams dieselben Daten.', 'Die Größe des {n}-Clusters passt sich an.'],
  'fr-CA': ['Avec {n}, chaque équipe lit les mêmes données\u00a0: c’est simple.', 'L’accès à {n} est gratuit.'],
  ja: ['{n}を使えば、すべてのチームが同じデータを読めます。', 'データ基盤の{n}をご紹介します。'],
  ar: ['يقرأ الجميع البيانات نفسها مع {n} كل يوم.', 'ابدأ مع {n} اليوم.'],
};

/** A small random number generator, so that a failing test can be repeated. */
export function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const t = (value: string, ...marks: string[]) => ({ nodeType: 'text', value, marks: marks.map((m) => ({ type: m })), data: {} });
const n = (nodeType: string, content: unknown[], data = {}) => ({ nodeType, data, content });
const link = (linkType: string, id: string) => ({ sys: { type: 'Link', linkType, id } });

export function largeSpace(count = 1200, { seed = 7, delay = 0, perSecond = 0 } = {}): FakeContentful {
  const next = random(seed);
  const one = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const some = (chance: number) => next() < chance;
  const name = () => one(NAMES);
  const line = (l = 'en-US'): string => (l === 'en-US' ? `${one(LINES)}${some(0.4) ? ` ${name()} does the rest.` : ''}` : one(OTHER[l]).replace('{n}', name()));
  const words = (l: string) => {
    const s = line(l);
    if (some(0.25)) return [t(s)];
    const at = Math.floor(s.length / 2);
    return [t(s.slice(0, at)), t(s.slice(at), one(['bold', 'italic', 'code']))];
  };
  const paragraph = (l: string) => {
    const parts: unknown[] = words(l);
    if (some(0.3)) parts.push(n('hyperlink', [t(`${name()} guide`)], { uri: `https://www.lakeside.example/${one(['docs', 'Blog'])}/lakeside` }), t('.'));
    if (some(0.1)) parts.push(n('embedded-entry-inline', [], { target: link('Entry', 'art1') }), t(' again.'));
    if (some(0.15)) parts.push(t(name().slice(0, 4), 'bold'), t(name().slice(4)));
    return n('paragraph', parts);
  };
  const item = (l: string): unknown => n('list-item', [paragraph(l), ...(some(0.2) ? [n('ordered-list', [n('list-item', [paragraph(l)])])] : [])]);
  const block = (l: string) => {
    const r = next();
    if (r < 0.55) return paragraph(l);
    if (r < 0.7) return n('heading-2', [t(`${one(START)} ${name()}`)]);
    if (r < 0.82) return n('unordered-list', [item(l), item(l)]);
    if (r < 0.88) return n('blockquote', [paragraph(l)]);
    if (r < 0.94) return n('table', [n('table-row', [n('table-header-cell', [paragraph(l)]), n('table-cell', [paragraph(l)])])]);
    if (r < 0.97) return n('hr', []);
    return n('embedded-asset-block', [], { target: link('Asset', 'img1') });
  };
  const doc = (l: string) => n('document', Array.from({ length: 1 + Math.floor(next() * 7) }, () => block(l)));
  const markdown = () => `## ${name()}\n\n${line()}\n\n    indented  code\n\n\`\`\`sql\nSELECT  *  FROM lakeside.sales;  -- ${name()}\n\`\`\`\n\n- ${line()}\n  - ${line()}  \n\n| a  | b |\n|----|---|\n\nSee [${name()}](https://lakeside.example/LakeSide "x") and \`lakeside  run\`.`;
  const each = (localized: boolean, make: (l: string) => unknown) =>
    Object.fromEntries(LOCALES.filter((_, i) => i === 0 || (localized && some(0.45))).map((l) => [l, make(l)]));

  const entries: EntryData[] = [];
  const add = (id: string, typeId: string, fields: EntryData['fields']) => {
    const r = next();
    const sys = r < 0.6 ? { version: 6, publishedVersion: 5 } : r < 0.75 ? { version: 9, publishedVersion: 5 } : r < 0.95 ? { version: 3 } : { version: 7, archivedVersion: 6, archivedAt: '2026-01-01T00:00:00Z' };
    entries.push({
      // Contentful lists every language here, also the ones without a value.
      sys: { id, ...sys, fieldStatus: { '*': Object.fromEntries(LOCALES.map((l) => [l, r < 0.6 ? 'published' : r < 0.75 ? one(['changed', 'published']) : 'draft'])) }, contentType: { sys: { id: typeId } } },
      metadata: { tags: some(0.3) ? [link('Tag', one(['bestPractices', 'bestPractices2', 'news']))] : [] },
      fields,
    } as EntryData);
  };
  for (let i = 1; i <= count; i++) {
    const r = next();
    if (r < 0.6 || i === 1) {
      const title = `${some(0.1) ? ' ' : ''}${one(START)} ${name()}${some(0.1) ? '  ' : ' '}${one(END)}`;
      add(`art${i}`, 'article', {
        title: each(true, (l) => (l === 'en-US' ? title : line(l))),
        slug: { 'en-US': `lakeside-${i}` },
        ...(some(0.9) ? { excerpt: each(true, line) } : {}),
        body: each(true, doc),
        ...(some(0.4) ? { markdown: each(false, markdown) } : {}),
        date: { 'en-US': one(['2026-03-05', 'March 5, 2026', '5 March 2026', '03/04/2026', '31/12/2025', 'soon', 'Feb 30, 2026']) },
        topics: { 'en-US': Array.from({ length: Math.floor(next() * 5) }, () => one(TOPICS)) },
        related: { 'en-US': [link('Entry', `art${1 + Math.floor(next() * count)}`)] },
        hero: { 'en-US': link('Asset', `img${1 + Math.floor(next() * 40)}`) },
        tracking: { 'en-US': { campaign: 'Lakeside launch', nested: ['Lakeside'] } },
        internal: { 'en-US': 'Lakeside internal' },
      });
    } else if (r < 0.7) add(`aut${i}`, 'author', { name: { 'en-US': one(['Ana Ruiz', 'Lee  Park', 'Zoë Müller']) }, bio: each(true, line) });
    else if (r < 0.85) {
      add(`pro${i}`, 'product', {
        name: each(true, () => `${name()} ${one(['SQL', 'Streams', 'Vault'])}`),
        status: { 'en-US': one(['Generally available', 'GENERALLY AVAILABLE', 'preview', 'Retired']) },
        seoTitle: { 'en-US': `${name()} makes shared data simple for every single team`.slice(0, 60) },
        seoDescription: { 'en-US': `${name()}: ${LINES[0]} ${LINES[2]}`.slice(0, 160) },
        docs: { 'en-US': one(['HTTPS://Docs.Lakeside.example/SQL', 'https://docs.lakeside.example/sql']) },
        code: { 'en-US': 'LS-100' },
      });
    } else add(`que${i}`, 'question', { question: each(true, (l) => (l === 'en-US' ? `Can I use ${name()} on my own cloud?` : line(l))), answer: each(true, doc), topics: { 'en-US': [one(TOPICS)] } });
  }

  const assets = Array.from({ length: 40 }, (_, i) => ({
    sys: { id: `img${i + 1}`, type: 'Asset', version: 6, publishedVersion: 5 },
    metadata: { tags: [] },
    fields: { title: { 'en-US': `${name()} dashboard ${i + 1}` }, description: { 'en-US': line() }, file: { 'en-US': { url: '//images.example/x.png', fileName: 'Lakeside.png', contentType: 'image/png' } } },
  }));
  const tag = (id: string, text: string) => ({ sys: { id, visibility: 'public', version: 1 }, name: text });
  return new FakeContentful({
    entries,
    assets,
    contentTypes,
    tags: [tag('bestPractices', 'Best practices'), tag('bestPractices2', 'best-practices'), tag('news', 'News')],
    editorInterfaces: [{ sys: { contentType: { sys: { id: 'article' } } }, controls: [{ fieldId: 'slug', widgetId: 'slugEditor' }] }],
    locales: { default: 'en-US', names: LARGE_LOCALES },
    delay,
    perSecond,
    parameters: {
      ...DEFAULT_SETTINGS,
      dateFields: ['article.date'],
      standards: {
        ...DEFAULT_SETTINGS.standards,
        names: [{ approved: 'Lakeside', variants: ['Lake Side'] }],
        words: [{ approved: 'email', variants: ['e-mail'] }, { approved: 'log in', variants: ['log-in', 'login'] }],
        tags: [{ approved: 'Best practices', variants: [] }, { approved: 'Data engineering', variants: [] }],
      },
    },
  });
}
