import { addressRanges, buildFinder, codeRanges, escapeRegExp, findAll, overlaps, wholeWordPattern } from './text';
import type { Edit } from './types';
import { applyEdits, editsFor, readBlocks } from './values';

/** The team's own standards, set once on the settings screen. */
export interface Standards {
  names: Term[];
  tags: Term[];
  /** House style, such as “email” instead of “e-mail”. */
  words: Term[];
  /** Words that keep their capitals in titles, such as USB. */
  keepCapitals: string[];
  dateFormat: DateFormat;
  /** How to read a date like 03/05/2026. */
  dateOrder: DateOrder;
}

export interface Term {
  approved: string;
  variants: string[];
}

export type DateFormat = 'iso' | 'us' | 'eu';
export type DateOrder = 'ask' | 'mdy' | 'dmy';

export type RuleGroup = 'tidy' | 'consistent';

/** What a rule needs to know about a value. Works for text that never was in Contentful too. */
export interface ValueContext {
  /** A Contentful field type: Symbol, Text, RichText or Array (a list of short text). */
  type: string;
  locale: string;
  isTitle?: boolean;
  isDate?: boolean;
  /** The fixed list of values the field accepts, if it has one. */
  approvedValues?: string[];
  standards: Standards;
}

export interface Rule {
  id: string;
  group: RuleGroup;
  name: string;
  example: [string, string];
  /** What the rule needs from the settings screen before it can do anything. */
  needs?: 'names' | 'tags' | 'words' | 'dateFields';
  apply: (value: unknown, ctx: ValueContext) => unknown;
}

const isShort = (ctx: ValueContext) => ctx.type === 'Symbol' || ctx.type === 'Array';

/** Runs a text change on short text and on each list item. */
const eachShort =
  (change: (text: string, ctx: ValueContext) => string) =>
  (value: unknown, ctx: ValueContext): unknown => {
    if (!isShort(ctx)) return value;
    if (typeof value === 'string') return keepFilled(value, change(value, ctx));
    if (Array.isArray(value)) return value.map((v) => (typeof v === 'string' ? keepFilled(v, change(v, ctx)) : v));
    return value;
  };

/** Tidying never empties a value, because an empty value can mean something to a website. */
const keepFilled = (before: string, after: string) => (after ? after : before);

/** `fixed` lists names with their own capitals. They stay as they are and don't count when judging the title. */
export function sentenceCase(text: string, locale: string, keep: string[], fixed: string[] = []): string {
  // German and Luxembourgish capitalize every noun, so this rule would be wrong there.
  if (/^(de|lb)\b/i.test(locale)) return text;
  const words = [...text.matchAll(/[\p{L}\p{M}\p{N}'’&]+/gu)].filter((m) => /\p{L}/u.test(m[0]));
  if (words.length < 2) return text;

  const own = [...fixed, ...UNITS.split('|')].flatMap((name) =>
    [...text.matchAll(new RegExp(wholeWordPattern(escapeRegExp(name), name), 'gu'))].map((m): [number, number] => [m.index, m.index + m[0].length]),
  );
  const isOwn = (m: RegExpMatchArray) => overlaps(own, m.index!, m.index! + m[0].length);
  const judged = words.filter((m) => !isOwn(m));
  if (!judged.length) return text;

  const isUpper = (w: string) => w === w.toUpperCase() && w !== w.toLowerCase();
  const isCapped = (w: string) => /^\p{Lu}/u.test(w);
  // Beside a name, one or two short words in capitals are more likely acronyms, as in "Everyday Plan API", than shouting.
  const enough = judged.length === words.length || (judged.length > 1 && judged.some((m) => [...m[0]].length > 4));
  const shouting = enough && judged.every((m) => isUpper(m[0]));
  // "Visit Paris in spring" is already sentence case. Only step in when most longer words are capitalized.
  const rest = words.slice(1).filter((m) => !isOwn(m) && [...m[0]].length > 3);
  const capped = rest.filter((m) => isCapped(m[0])).length;
  if (!shouting && (capped < 2 || capped / rest.length < 0.7)) return text;

  const kept = new Map(keep.filter((k) => k.trim()).map((k) => [k.trim().toLowerCase(), k.trim()]));
  const english = /^en\b/i.test(locale);
  let out = '';
  let last = 0;
  words.forEach((m, i) => {
    const word = m[0];
    const lower = word.toLocaleLowerCase(locale);
    const between = text.slice(last, m.index);
    const starts = i === 0 || /[.!?:]\s+["“‘(]*$/u.test(between);
    const base = lower.replace(/['’]s$/u, '');
    let next: string;
    if (isOwn(m)) next = word;
    else if (kept.has(lower)) next = kept.get(lower)!;
    else if (kept.has(base)) next = kept.get(base)! + word.slice(base.length).toLocaleLowerCase(locale);
    else if (!shouting && isUpper(word) && [...word].length > 1) next = word;
    else if (/^\P{Lu}*\p{Ll}+\p{Lu}|^\p{Lu}+\p{Ll}+\p{Lu}/u.test(word)) next = word;
    else if (english && (/^i(['’]|$)/u.test(lower) || CAPPED_IN_ENGLISH.has(base))) next = capitalize(lower, locale);
    else next = starts ? capitalize(lower, locale) : lower;
    out += between + next;
    last = m.index + word.length;
  });
  return out + text.slice(last);
}

const capitalize = (w: string, locale: string) => {
  const [first = '', ...rest] = [...w];
  return first.toLocaleUpperCase(locale) + rest.join('');
};

// "May" and "March" are left out because they are ordinary words too.
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const CAPPED_IN_ENGLISH = new Set([
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  ...MONTHS.filter((m) => m !== 'may' && m !== 'march'),
  'english', 'spanish', 'french', 'german', 'christmas', 'easter',
]);

export type ParsedDate = { date: [number, number, number] } | { unclear: string } | null;

const monthNumber = (word: string) => {
  const w = word.toLowerCase().replace(/\.$/, '');
  if (w === 'sept') return 9;
  return w.length < 3 ? 0 : MONTHS.findIndex((m) => m === w || m.slice(0, 3) === w) + 1;
};

const real = (y: number, m: number, d: number): ParsedDate => {
  const check = new Date(Date.UTC(y, m - 1, d));
  return m >= 1 && m <= 12 && check.getUTCMonth() === m - 1 && check.getUTCDate() === d ? { date: [y, m, d] } : null;
};

export function parseDate(text: string, order: DateOrder): ParsedDate {
  const t = text.trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  if (m) return real(+m[1], +m[2], +m[3]);
  m = /^(\p{L}+\.?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/iu.exec(t);
  if (m) return real(+m[3], monthNumber(m[1]), +m[2]);
  m = /^(\d{1,2})(?:st|nd|rd|th)?\s+(\p{L}+\.?),?\s+(\d{4})$/iu.exec(t);
  if (m) return real(+m[3], monthNumber(m[2]), +m[1]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) {
    const [a, b, y] = [+m[1], +m[2], +m[3]];
    if (a === b || (a <= 12 && b > 12)) return real(y, a, b);
    if (a > 12 && b <= 12) return real(y, b, a);
    if (a > 12 || !real(y, a, b)) return null;
    if (order === 'mdy') return real(y, a, b);
    if (order === 'dmy') return real(y, b, a);
    return { unclear: `This could mean ${formatDate([y, a, b], 'us')} or ${formatDate([y, b, a], 'us')}. Choose how to read dates like this in Settings.` };
  }
  return null;
}

export function formatDate([y, m, d]: [number, number, number], format: DateFormat): string {
  const month = capitalize(MONTHS[m - 1], 'en');
  if (format === 'us') return `${month} ${d}, ${y}`;
  if (format === 'eu') return `${d} ${month} ${y}`;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Matches a name however it is spaced or hyphenated: "Acme Router", "AcmeRouter", "acme-router". */
function nameFinder(term: Term): RegExp | null {
  const all = [term.approved, ...term.variants].map((v) => v.trim()).filter(Boolean);
  if (!term.approved.trim()) return null;
  const longestFirst = [...new Set(all)].sort((a, b) => b.length - a.length);
  const parts = longestFirst.map((v) =>
    wholeWordPattern(
      v
        .split(/[\s-]+/)
        .filter(Boolean)
        .map((w) => escapeRegExp(w).replace(/['’]/g, "['’]"))
        .join('[ \\u00a0-]*'),
      v,
    ),
  );
  return new RegExp(parts.join('|'), 'giu');
}

function approveNames(value: unknown, ctx: ValueContext): unknown {
  let next = value;
  for (const term of ctx.standards.names) {
    const finder = nameFinder(term);
    if (!finder) continue;
    const approved = term.approved.trim();
    next = fixText(next, ctx, (text) => fixes(text, finder, () => approved).filter((f) => text.slice(f.start, f.end) !== approved));
  }
  return next;
}

interface Fix {
  start: number;
  end: number;
  text: string;
}

/** Makes small fixes in any kind of text, and leaves code, web addresses and half-formatted words alone. */
function fixText(value: unknown, ctx: ValueContext, find: (text: string) => Fix[]): unknown {
  const edits: Edit[] = [];
  for (const block of readBlocks(value, ctx.type)) {
    if (block.isAddress) continue;
    const skip = [
      ...addressRanges(block.text),
      ...(ctx.type === 'Text' ? [...codeRanges(block.text), ...layoutRanges(block.text)] : []),
      ...block.pieces.filter((p) => /[#+]code\b/.test(p.format)).map((p): [number, number] => [p.at, p.at + p.text.length]),
    ];
    for (const f of find(block.text)) {
      if (!overlaps(skip, f.start, f.end)) edits.push(...(editsFor(block, f.start, f.end, f.text) ?? []));
    }
  }
  return edits.length ? applyEdits(value, edits) : value;
}

/** Lines where Markdown gives spaces a meaning: indented code and tables. */
const layoutRanges = (text: string): [number, number][] =>
  [...text.matchAll(/^(?: {4,}|\t|\s*\|).*$/gm)].map((m) => [m.index, m.index + m[0].length]);

const fixes = (text: string, re: RegExp, to: (m: RegExpMatchArray) => string): Fix[] =>
  [...text.matchAll(re)].map((m) => ({ start: m.index!, end: m.index! + m[0].length, text: to(m) }));

/** Carries the capitals of the old word over to the new one. */
function likeBefore(found: string, approved: string): string {
  if (approved !== approved.toLowerCase()) return approved;
  if (found.length > 1 && found === found.toUpperCase() && found !== found.toLowerCase()) return approved.toUpperCase();
  return /^\p{Lu}/u.test(found) ? capitalize(approved, 'en') : approved;
}

function preferWords(value: unknown, ctx: ValueContext): unknown {
  const plain = { matchCase: false, wholeWord: true };
  const terms = ctx.standards.words.filter((t) => t.approved.trim());
  const right = terms.map((t) => buildFinder({ find: t.approved.trim(), ...plain })!);
  // Longer words go first, so “web site” isn't taken for “site”.
  const wrong = terms
    .flatMap((t) =>
      t.variants.flatMap((v) => {
        const one = { find: v.trim(), approved: t.approved.trim() };
        // “e-mails” follows “e-mail”. Only for another spelling of the same word, because plurals of other words can be irregular.
        const plural = /^en\b/i.test(ctx.locale) && /\p{L}[^\P{L}s]$/iu.test(one.find) && looseKey(one.find) === looseKey(one.approved);
        return plural ? [one, { find: `${one.find}s`, approved: `${one.approved}s` }] : [one];
      }),
    )
    .filter((v) => v.find)
    .sort((a, b) => b.find.length - a.find.length)
    .map((v) => ({ ...v, finder: buildFinder({ find: v.find, ...plain })! }));
  return fixText(value, ctx, (text) => {
    // “site” shouldn't be replaced inside the approved “our site map”.
    const taken = right.flatMap((re) => findAll(text, re)).map((m): [number, number] => [m.start, m.end]);
    return wrong.flatMap(({ finder, approved }) =>
      findAll(text, finder).flatMap((m) => {
        if (overlaps(taken, m.start, m.end)) return [];
        taken.push([m.start, m.end]);
        return [{ start: m.start, end: m.end, text: likeBefore(m.text, approved) }];
      }),
    );
  });
}

const UNITS = 'KB|MB|GB|TB|PB|kB|kg|mg|cm|mm|km|ml|kWh|MHz|GHz|Mbps|Gbps|ms';

/** Gives approved names their capitals back after a title was put in lowercase. */
const restoreNames = (text: string, names: Term[]) =>
  names.reduce((t, { approved }) => {
    const name = approved.trim();
    return name ? t.replace(new RegExp(wholeWordPattern(escapeRegExp(name), name), 'giu'), () => name) : t;
  }, text);

/** "How-to", "how to" and "HowTo" all come down to the same key. */
export const looseKey = (s: string) => s.normalize('NFC').toLowerCase().replace(/[\s_-]+/g, '');

/** Finds the approved form of a list item or tag name, or undefined when there is none. */
export function approvedTerm(text: string, terms: Term[]): string | undefined {
  const key = looseKey(text);
  if (!key) return undefined;
  return terms.find((t) => [t.approved, ...t.variants].some((v) => looseKey(v) === key))?.approved.trim() || undefined;
}

const dedupe = (value: unknown, ctx: ValueContext) =>
  ctx.type === 'Array' && Array.isArray(value) && new Set(value).size < value.length ? [...new Set(value)] : value;

/**
 * In the order they run. Hidden characters go first so later rules see clean text, and
 * titles come after every rule that can change how a title is judged. Repeats go after the
 * rules that can make two items the same.
 */
export const RULES: Rule[] = [
  {
    id: 'hidden',
    group: 'tidy',
    name: 'Remove hidden characters that break search',
    example: ['Acme[hidden]Router', 'AcmeRouter'],
    // U+200C joins or parts letters in Persian and Indian scripts, so there it stays inside words.
    apply: eachShort((t) => t.replace(/[\u200b\u2060\ufeff]|(?<![\p{L}\p{M}])\u200c|\u200c(?![\p{L}\p{M}])|(?<=\p{sc=Latin})\u200c|\u200c(?=\p{sc=Latin})/gu, '')),
  },
  {
    id: 'trim',
    group: 'tidy',
    name: 'Remove spaces at the start and end',
    example: ['·Acme Router·', 'Acme Router'],
    apply: eachShort((t) => t.trim()),
  },
  {
    id: 'spaces',
    group: 'tidy',
    name: 'Turn repeated spaces into one',
    example: ['Acme··Router FAQ', 'Acme Router FAQ'],
    apply: eachShort((t) => t.replace(/ {2,}/g, ' ')),
  },
  {
    id: 'values',
    group: 'tidy',
    name: 'Match the capitals of the values a field allows',
    example: ['IN STOCK', 'In stock'],
    apply: eachShort((t, ctx) => {
      const list = ctx.approvedValues ?? [];
      if (list.includes(t)) return t;
      const same = list.filter((v) => v.toLowerCase() === t.toLowerCase());
      return same.length === 1 ? same[0] : t;
    }),
  },
  {
    id: 'address',
    group: 'tidy',
    name: 'Use lowercase for the site name in web addresses',
    example: ['HTTPS://WWW.Acme.example/Support', 'https://www.acme.example/Support'],
    apply: eachShort((t) =>
      // An @ before the first slash means a user name, where capitals can matter.
      t.replace(/^(https?:\/\/[^\s/?#@]+)([/?#]\S*)?$/i, (_, site: string, rest = '') => site.toLowerCase() + rest),
    ),
  },
  {
    id: 'names',
    group: 'consistent',
    name: 'Use the approved product name',
    example: ['AcmeRouter, ACME router', 'Acme Router'],
    needs: 'names',
    apply: approveNames,
  },
  {
    id: 'words',
    group: 'consistent',
    name: 'Use your preferred words',
    example: ['e-mail', 'email'],
    needs: 'words',
    apply: preferWords,
  },
  {
    id: 'body',
    group: 'consistent',
    name: 'Fix spaces in longer text',
    example: ['Fast··setup , no code', 'Fast setup, no code'],
    apply: (value, ctx) => {
      if (isShort(ctx)) return value;
      const single = fixText(value, ctx, (t) => fixes(t, /(?<=\S) {2,}(?=\S)/gu, () => ' '));
      // French puts a space before : ; ! and ? on purpose.
      const marks = /^fr\b/i.test(ctx.locale) ? ',.' : ',.;:!?';
      return fixText(single, ctx, (t) => fixes(t, new RegExp(`(?<=[\\p{L}\\p{N})]) +(?=[${marks}](?:\\s|$))`, 'gu'), () => ''));
    },
  },
  {
    id: 'units',
    group: 'consistent',
    name: 'Put a space between a number and its unit',
    example: ['10GB', '10 GB'],
    apply: (value, ctx) =>
      ctx.isDate ? value : fixText(value, ctx, (t) => fixes(t, new RegExp(`(?<![\\p{L}\\p{N}.,_/-])(\\d+(?:[.,]\\d+)*)(${UNITS})(?![\\p{L}\\p{N}_/-])`, 'gu'), (m) => `${m[1]} ${m[2]}`)),
  },
  {
    id: 'repeats',
    group: 'tidy',
    name: 'Remove repeated items from lists',
    example: ['router, wifi, router', 'router, wifi'],
    apply: dedupe,
  },
  {
    id: 'titles',
    group: 'consistent',
    name: 'Put titles in sentence case',
    example: ['SPRING SALE ON USB HUBS', 'Spring sale on USB hubs'],
    apply: (value, ctx) => {
      if (!ctx.isTitle || ctx.type !== 'Symbol' || typeof value !== 'string') return value;
      const next = sentenceCase(value, ctx.locale, ctx.standards.keepCapitals, [...ctx.standards.names, ...ctx.standards.words].map((t) => t.approved.trim()).filter((n) => n && n !== n.toLowerCase()));
      return next === value ? value : restoreNames(next, ctx.standards.names);
    },
  },
  {
    id: 'dates',
    group: 'consistent',
    name: 'Write dates one way',
    example: ['March 5, 2026', '2026-03-05'],
    needs: 'dateFields',
    apply: (value, ctx) => {
      if (!ctx.isDate || ctx.type !== 'Symbol' || typeof value !== 'string') return value;
      const parsed = parseDate(value, ctx.standards.dateOrder);
      return parsed && 'date' in parsed ? formatDate(parsed.date, ctx.standards.dateFormat) : value;
    },
  },
  {
    id: 'tags',
    group: 'consistent',
    name: 'Merge tag variants into one approved tag',
    example: ['how to, HowTo', 'How-to'],
    needs: 'tags',
    // Entry tags are handled in clean.ts, because they are links and not text.
    apply: (value, ctx) =>
      ctx.type === 'Array' && Array.isArray(value)
        ? dedupe(
            value.map((v) => (typeof v === 'string' ? (approvedTerm(v, ctx.standards.tags) ?? v) : v)),
            // Only tidy repeats that merging created.
            value.some((v) => typeof v === 'string' && (approvedTerm(v, ctx.standards.tags) ?? v) !== v) ? ctx : { ...ctx, type: '' },
          )
        : value,
  },
];

export const ruleById = (id: string) => RULES.find((r) => r.id === id);

/**
 * Runs rules on any value, whether or not it came from Contentful.
 * `normalizeValue('  Acme  Router ', { type: 'Symbol', locale: 'en-US', standards }, ['trim', 'spaces'])`
 */
export function normalizeValue(value: unknown, ctx: ValueContext, ruleIds: string[]): { value: unknown; ruleIds: string[] } {
  let next = value;
  const used: string[] = [];
  for (const rule of RULES) {
    if (!ruleIds.includes(rule.id)) continue;
    const after = rule.apply(next, ctx);
    if (JSON.stringify(after) !== JSON.stringify(next)) used.push(rule.id);
    next = after;
  }
  return { value: next, ruleIds: used };
}

export const DEFAULT_STANDARDS: Standards = {
  names: [],
  tags: [],
  words: [],
  keepCapitals: ['USB', 'FAQ', 'API', 'SEO', 'CMS', 'URL', 'HTML', 'CSS', 'PDF', 'AI', 'UK', 'US', 'EU', 'TV', 'CEO'],
  dateFormat: 'iso',
  dateOrder: 'ask',
};

