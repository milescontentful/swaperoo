import type { EntryData } from '../engine';
import { DEFAULT_SETTINGS } from '../contentful/settings';
import { FakeContentful } from './fakeContentful';

/** A made-up meal kit company that is renaming one of its plans. */
const f = (id: string, name: string, type: string, extra = {}) => ({ id, name, type, localized: true, required: false, disabled: false, omitted: false, ...extra });
const LIST = { items: { type: 'Symbol' } };
const type = (id: string, name: string, fields: ReturnType<typeof f>[]) => ({ sys: { id, version: 2, publishedVersion: 1 }, name, displayField: 'title', fields });
const contentTypes = [
  type('page', 'Page', [
    f('title', 'Title', 'Symbol'),
    f('slug', 'Page address', 'Symbol'),
    f('summary', 'Summary', 'Text'),
    f('body', 'Body', 'RichText'),
    f('related', 'Related', 'Array', { items: { type: 'Link', linkType: 'Entry' } }),
    f('tags', 'Tags', 'Array', LIST),
  ]),
  type('post', 'Blog post', [
    f('title', 'Title', 'Symbol'),
    f('body', 'Body', 'RichText'),
    f('date', 'Date', 'Symbol'),
    f('tags', 'Tags', 'Array', LIST),
    f('related', 'Related', 'Array', { items: { type: 'Link', linkType: 'Entry' } }),
  ]),
  type('product', 'Product', [
    f('title', 'Name', 'Symbol'),
    f('stock', 'Availability', 'Symbol', { validations: [{ in: ['In stock', 'Sold out'] }] }),
    f('link', 'Shop link', 'Symbol'),
    f('seo', 'Search description', 'Symbol'),
  ]),
];

const t = (value: string, ...marks: string[]) => ({ nodeType: 'text', value, marks: marks.map((m) => ({ type: m })), data: {} });
const p = (...content: unknown[]) => ({ nodeType: 'paragraph', data: {}, content });
const doc = (...content: unknown[]) => ({ nodeType: 'document', data: {}, content });
const a = (uri: string, words: string) => ({ nodeType: 'hyperlink', data: { uri }, content: [t(words)] });
const to = (...ids: string[]) => ids.map((id) => ({ sys: { type: 'Link', linkType: 'Entry', id } }));

type Status = 'draft' | 'changed' | 'published';
const VERSIONS: Record<Status, { version: number; publishedVersion?: number }> = {
  draft: { version: 4 },
  published: { version: 6, publishedVersion: 5 },
  changed: { version: 9, publishedVersion: 5 },
};
const entry = (id: string, typeId: string, status: Status, fields: Record<string, unknown>, es: Record<string, unknown> = {}, tags: string[] = []): EntryData => ({
  sys: { id, ...VERSIONS[status], contentType: { sys: { id: typeId } } },
  metadata: { tags: tags.map((x) => ({ sys: { type: 'Link', linkType: 'Tag', id: x } })) },
  fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { 'en-US': v, ...(k in es ? { es: es[k] } : {}) }])),
});

const entries = [
  entry('a1', 'page', 'published', { title: 'Starter Plan', slug: 'starter-plan', summary: 'The Starter Plan brings two dinners a week for two people.', tags: ['Starter Plan', 'Pricing', 'Pricing'] }, { title: 'Starter Plan', summary: 'El Starter Plan incluye dos cenas por semana para dos personas.' }, ['howto2']),
  entry('a2', 'post', 'published', { title: 'Five dinners for a busy week', date: 'March 5, 2026', body: doc(p(t('New to cooking? Begin with the '), t('Starter Plan', 'bold'), t(', then swap any recipe before Thursday.')), p(t('Read more on '), a('https://larkbox.example/starter-plan', 'the Starter Plan page'), t('.'))), related: to('a1'), tags: ['how to', 'Weeknight  dinners'] }),
  entry('a3', 'page', 'changed', { title: 'Pricing', slug: 'pricing', summary: 'From January 5 the Starter Plan costs $49 a week, with free delivery.', related: to('a1') }),
  entry('a4', 'post', 'published', { title: 'NEW YEAR, NEW STARTER PLAN', date: '03/04/2026', body: doc(p(t('Offer ends January 31. The '), t('Starter', 'bold'), t(' Plan can be canceled at any time.'))), related: to('a1', 'a5') }),
  entry('a5', 'page', 'published', { title: 'Can I pause my starter plan?', slug: 'pause-starter-plan', summary: 'Yes. Open your account and pick the weeks you want to skip.', related: to('a1') }),
  entry('a6', 'product', 'published', { title: ' Lark Box  knife set', stock: 'IN STOCK', link: 'HTTPS://Shop.Larkbox.example/Knives', seo: 'Compare Larkbox meal plans by price, portions and delivery day. The Starter Plan covers two dinners a week for two people, and every plan lets you skip a week, swap a recipe or cancel online. New customers also get free delivery on their first three orders.' }),
  entry('a7', 'page', 'published', { title: 'Terms of sale', slug: 'terms', summary: 'The Starter Plan renews every week until you cancel it.' }),
  entry('a8', 'post', 'draft', { title: 'Spring email: meet the Starter Plan', date: '2026-03-01', body: doc(p(t('STARTER PLAN MEMBERS: your spring menu opens on March 1.'))), related: to('a1') }),
  entry('b1', 'product', 'published', { title: 'LARKBOX apron', stock: 'Sold out', link: 'https://shop.larkbox.example/apron', seo: 'A sturdy apron.' }),
  entry('b2', 'page', 'published', { title: 'Family Plan', slug: 'family-plan', summary: 'Four dinners a week for four people.', related: to('a5') }),
];

const tag = (id: string, name: string) => ({ sys: { id, visibility: 'public', version: 1 }, name });

export function sampleSpace(delay = 40): FakeContentful {
  const fake = new FakeContentful({
    entries,
    contentTypes,
    tags: [tag('howto', 'How-to'), tag('howto2', 'how to'), tag('pricing', 'Pricing')],
    editorInterfaces: [{ sys: { contentType: { sys: { id: 'page' } } }, controls: [{ fieldId: 'slug', widgetId: 'slugEditor' }] }],
    locales: { default: 'en-US', names: { 'en-US': 'English', es: 'Spanish' } },
    delay,
    parameters: {
      ...DEFAULT_SETTINGS,
      dateFields: ['post.date'],
      standards: { ...DEFAULT_SETTINGS.standards, names: [{ approved: 'Larkbox', variants: ['Lark Box'] }], tags: [{ approved: 'How-to', variants: ['tutorial'] }] },
    },
  });
  fake.locked.add('a7');
  return fake;
}
