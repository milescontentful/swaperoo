import type { ContentTypeDef, EntryData } from '../src/engine';

/** Made-up posts as Contentful returned them from a test environment, traps included. */
const link = (id: string) => ({ sys: { type: 'Link', linkType: 'Entry', id } });
const t = (value: string, ...marks: string[]) => ({ nodeType: 'text', value, marks: marks.map((type) => ({ type })), data: {} });
const n = (nodeType: string, content: unknown[], data: unknown = {}) => ({ nodeType, data, content });
const p = (...c: unknown[]) => n('paragraph', c);

const field = (id: string, name: string, type: string, extra = {}) => ({ id, name, type, localized: false, required: false, disabled: false, omitted: false, ...extra });
export const postType = {
  id: 'swTestPost',
  slugFields: ['slug'],
  name: 'Blog post',
  displayField: 'title',
  fields: [
    field('title', 'Title', 'Symbol', { localized: true, required: true }),
    field('slug', 'Slug', 'Symbol', { required: true, validations: [{ unique: true }, { regexp: { pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$', flags: null } }] }),
    field('summary', 'Summary', 'Text', { localized: true, validations: [{ size: { max: 200 } }] }),
    field('category', 'Category', 'Symbol', { validations: [{ in: ['Product', 'Engineering', 'Company'] }] }),
    field('keywords', 'Keywords', 'Array', { items: { type: 'Symbol' } }),
    field('body', 'Body', 'RichText', { localized: true }),
    field('notes', 'Notes (Markdown)', 'Text', { localized: true }),
    field('author', 'Author', 'Link', { linkType: 'Entry' }),
    field('settings', 'Settings', 'Object'),
  ],
} as unknown as ContentTypeDef;

const post = (id: string, version: number, publishedVersion: number | undefined, fields: object) =>
  ({ sys: { id, type: 'Entry', version, publishedVersion, contentType: { sys: { id: 'swTestPost' } } }, metadata: { tags: [] }, fields }) as unknown as EntryData;

export const posts = {
  start: post('start', 3, 1, {
    title: { de: 'Erste Schritte mit NorthWind  Lakehouse', 'en-US': 'Getting started with NorthWind Lakehouse\u200c', he: 'צעדים ראשונים עם Northwind Lakehouse', ja: 'Northwind Lakehouseの使い方' },
    slug: { 'en-US': 'getting-started-northwind-lakehouse' },
    summary: { de: 'So bringt Northwind Lakehouse Ihre Daten zusammen.', 'en-US': '  Learn how Northwind Lakehouse brings your data together.  It’s quick—really.' },
    category: { 'en-US': 'Product' },
    keywords: { 'en-US': ['Lakehouse', 'lakehouse', ' Lakehouse ', 'data-engineering'] },
    body: { 'en-US': n('document', [
      n('heading-2', [t('What is Northwind Lakehouse?')]),
      p(t('With '), t('North', 'bold'), t('wind Lakehouse you can '), n('hyperlink', [t('load data')], { uri: 'https://example.com/northwind-lakehouse' }), t(' in minutes.')),
      p(t('')),
      n('unordered-list', [n('list-item', [p(t('northwind lakehouse in lower case'))])]),
    ]) },
    author: { 'en-US': link('a') },
    settings: { 'en-US': { layout: 'wide', product: 'Northwind Lakehouse' } },
  }),
  two: post('two', 1, undefined, {
    title: { 'en-US': 'northwind lakehouse 2.0: What\'s new', 'es-ES': 'Northwind Lakehouse 2.0: novedades', ko: 'Northwind Lakehouse를 새롭게' },
    slug: { 'en-US': 'northwind-lakehouse-2-0' },
    summary: { 'en-US': 'Everything new in Northwind Lakehouse 2.0, including the Northwind  Lakehouse SQL editor, faster Northwind Lakehouse jobs, safer sharing and a simpler setup for every team that uses it day to day today.' },
    category: { 'en-US': 'Product' },
    body: {
      de: n('document', [p(t('Northwind Lakehouse-Nutzer erhalten einen neuen SQL-Editor .'))]),
      'en-US': n('document', [
        p(t('Read the '), n('entry-hyperlink', [t('Northwind Lakehouse starter guide')], { target: link('start') }), t(' first. Northwind'), t(' Lakehouse', 'bold'), t('’s SQL editor is new.')),
        n('embedded-entry-block', [], { target: link('start') }),
      ]),
    },
  }),
  long: post('long', 1, undefined, {
    title: { 'en-US': 'Choosing between batch and streaming in Northwind Lakehouse, with everything we learned moving forty-two pipelines, nine teams and one very old scheduler to Northwind Lakehouse without losing a single row, a single weekend or a single colleague on the way' },
    slug: { 'en-US': 'batch-and-streaming' },
    summary: { 'en-US': 'auto-scaling, Autoscaling and Auto-Scaling: which is it?' },
    keywords: { 'en-US': ['auto-scaling', 'Autoscaling', 'Streaming'] },
  }),
  hospital: post('hospital', 1, undefined, {
    title: { de: 'Wie eine Klinikgruppe ihre Daten modernisierte', 'en-US': 'How a hospital group modernised its health care data' },
    slug: { 'en-US': 'hospital-health-care-data' },
    summary: { 'en-US': '\u00a0' },
    keywords: { 'en-US': ['Healthcare', 'Health Care', 'health-care'] },
    body: { 'en-US': n('document', [
      p(t('The e-mail queue took days. Now e-mails, Emails and E-Mail alerts arrive at once.  ')),
      n('blockquote', [p(t('"We couldn\'t  do this before" said the team\'s lead…', 'italic'))]),
      n('table', [
        n('table-row', [n('table-header-cell', [p(t('Before'))]), n('table-header-cell', [p(t('With Northwind Lakehouse'))])]),
        n('table-row', [n('table-cell', [p(t('3 days'))]), n('table-cell', [p(t('4 minutes '))])]),
      ]),
    ]) },
  }),
  five: post('five', 2, 1, {
    title: { de: '5 Wege, wie NORTHWIND LAKEHOUSE Berichte beschleunigt', 'en-US': '5 ways NORTHWIND LAKEHOUSE speeds up reporting', fr: '5 façons d’accélérer vos rapports avec Northwind Lakehouse' },
    slug: { 'en-US': 'five-ways-faster-reporting' },
    summary: { 'en-US': 'Reports in seconds , not hours . Here is how !' },
    notes: { 'en-US': '# Outline\n\n- See [our guide](https://example.com/northwind-lakehouse)\n- `northwind_lakehouse.connect()`\n- Northwind  Lakehouse vs. spreadsheets\n\n\n\nTODO:   check numbers ' },
  }),
  team: post('team', 1, undefined, {
    title: { 'en-US': 'Meet the team: Dr Odalys Brightwater', ja: 'チーム紹介：オダリス・ブライトウォーター' },
    slug: { 'en-US': 'meet-odalys-brightwater' },
    summary: { 'en-US': 'Odalys Brightwater PhD, Vice President of Data Science (formerly VP, Data), on co-founding teams.' },
    category: { 'en-US': 'Company' },
    notes: { 'en-US': 'Contact: odalys@example.com\nSee http://example.com/NorthWind-Lakehouse' },
  }),
};
