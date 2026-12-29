export interface TextQuery {
  find: string;
  replace: string;
  /** Only match the exact capitals typed. */
  matchCase: boolean;
  /** "cat" does not match "category". */
  wholeWord: boolean;
  /** Give the new words the capitals the old words had (ALL CAPS or all lowercase). */
  keepCase: boolean;
}

export interface TextMatch {
  start: number;
  end: number;
  text: string;
}

/**
 * Scripts where words touch, so "whole word" has no meaning. Korean has spaces,
 * but adds its endings straight onto a word, also onto a Latin product name.
 */
const TOUCHING = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}ー\\p{sc=Hangul}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}';
const NO_SPACES = new RegExp(`[${TOUCHING}]`, 'u');
const WORD = '\\p{L}\\p{M}\\p{N}_';
const WORD_CHAR = new RegExp(`[${WORD}]`, 'u');

export const escapeRegExp = (s: string) => s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

const firstChar = (s: string) => [...s][0] ?? '';
const lastChar = (s: string) => [...s].at(-1) ?? '';
const needsEdge = (ch: string) => WORD_CHAR.test(ch) && !NO_SPACES.test(ch);

/** Wraps a pattern so that it only matches whole words, judged by the text it starts and ends with. */
export function wholeWordPattern(pattern: string, sample: string): string {
  const before = needsEdge(firstChar(sample)) ? `(?<!(?![${TOUCHING}])[${WORD}])` : '';
  const after = needsEdge(lastChar(sample)) ? `(?!(?![${TOUCHING}])[${WORD}])` : '';
  return `${before}(?:${pattern})${after}`;
}

/**
 * What a person types is always plain text, so "$5.00" and "C++" mean themselves.
 * Look-alikes are treated as equal because nobody can see the difference:
 * one space, several spaces and a non-breaking space, and straight and curly apostrophes.
 */
export function buildFinder(query: Pick<TextQuery, 'find' | 'matchCase' | 'wholeWord'>): RegExp | null {
  if (!query.find.trim()) return null;
  const pattern = escapeRegExp(query.find).replace(/[ \u00a0]+/g, '[ \\u00a0]+').replace(/['’]/g, "['’]");
  const source = query.wholeWord ? wholeWordPattern(pattern, query.find) : pattern;
  return new RegExp(source, query.matchCase ? 'gu' : 'giu');
}

export function findAll(text: string, finder: RegExp): TextMatch[] {
  return [...text.matchAll(finder)]
    .filter((m) => m[0].length > 0)
    .map((m) => ({ start: m.index, end: m.index + m[0].length, text: m[0] }));
}

export function replacementFor(found: string, query: TextQuery): string {
  // Someone who typed these exact capitals wants the exact replacement they typed.
  if (!query.keepCase || found === query.find || !/\p{L}/u.test(found)) return query.replace;
  const lower = found.toLowerCase();
  const upper = found.toUpperCase();
  if (lower === upper) return query.replace;
  if (found === lower) return query.replace.toLowerCase();
  if (found === upper && [...found].length > 1) return query.replace.toUpperCase();
  return query.replace;
}

/**
 * Web and email addresses inside a longer text, where a replacement could break a link.
 * In order: full addresses, Markdown links, HTML attributes, email, and bare site names.
 */
const ADDRESS = /(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.)[^\s<>"')\]]+|(?<=\]\()[^)\s]+|(?:href|src)\s*=\s*(?:"[^"]*"|'[^']*')|\bmailto:[^\s<>"')]+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+|(?<![\p{L}\p{N}@.-])(?:[\p{L}\p{N}-]+\.)+(?:com|org|net|io|co|dev|app|ai|edu|gov|eu|uk|de|fr|es|it|nl|ca|au|jp|example)(?![\p{L}\p{N}])(?:\/[^\s<>"')\]]*)?/giu;

export function addressRanges(text: string): [number, number][] {
  return [...text.matchAll(ADDRESS)].map((m) => [m.index, m.index + m[0].length]);
}

/** Markdown code, which should be left exactly as written. */
export function codeRanges(text: string): [number, number][] {
  return [...text.matchAll(/```[\s\S]*?(?:```|$)|`[^`\n]+`/g)].map((m) => [m.index, m.index + m[0].length]);
}

export const overlaps = (ranges: [number, number][], start: number, end: number) =>
  ranges.some(([a, b]) => start < b && end > a);

export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

export function spliceText(text: string, edits: { start: number; end: number; text: string }[]): string {
  return [...edits]
    .sort((a, b) => b.start - a.start)
    .reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), text);
}
