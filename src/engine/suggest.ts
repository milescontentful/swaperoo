import type { ContentTypeDef, EntryData } from './types';
import type { Term } from './rules';
import { looseKey } from './rules';
import { openFields, openLocales } from './plan';
import { addressRanges, overlaps } from './text';
import { readBlocks } from './values';

export interface Spelling {
  text: string;
  count: number;
}

const plainKey = (s: string) => looseKey(s).normalize('NFD').replace(/\p{M}/gu, '');

/** How many letters to add, drop or change to get from one word to the other. Stops counting past `max`. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...next) > max) return max + 1;
    row = next;
  }
  return row[b.length];
}

/**
 * Collects words that look like a misspelling of an approved name. Spacing,
 * hyphens and capitals aren't collected, because the names rule fixes those
 * without being told.
 */
export class SpellingFinder {
  private readonly found = new Map<string, number>();
  private readonly known: Set<string>;
  private readonly key: string;
  private readonly most: number;
  private readonly slack: number;

  constructor(term: Term) {
    this.key = plainKey(term.approved);
    this.known = new Set([term.approved, ...term.variants].map(looseKey));
    this.most = term.approved.trim().split(/[\s-]+/).length + 1;
    // Short names are too close to ordinary words.
    this.slack = this.key.length >= 9 ? 2 : this.key.length >= 5 ? 1 : 0;
  }

  add(entry: EntryData, type: ContentTypeDef): void {
    if (!this.key) return;
    for (const field of openFields(type, {})) {
      if (type.slugFields.includes(field.id)) continue;
      for (const locale of openLocales(entry, field.id, {})) {
        for (const block of readBlocks(entry.fields[field.id][locale], field.type)) if (!block.isAddress) this.addText(block.text);
      }
    }
  }

  addText(text: string): void {
    const skip = addressRanges(text);
    const words = [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)];
    for (let i = 0; i < words.length; i++) {
      let best: { text: string; off: number; size: number } | null = null;
      for (let n = 1; n <= this.most && i + n <= words.length; n++) {
        const last = words[i + n - 1];
        // Only words with a space or hyphen between them can be one name.
        if (n > 1 && !/^[\s-]$/u.test(text.slice(words[i + n - 2].index + words[i + n - 2][0].length, last.index))) break;
        const end = last.index + last[0].length;
        const piece = text.slice(words[i].index, end);
        const key = plainKey(piece);
        if (key.length > this.key.length + this.slack) break;
        if (key[0] !== this.key[0] || overlaps(skip, words[i].index, end)) continue;
        const off = distance(key, this.key, this.slack);
        if (off <= this.slack && (!best || off < best.off)) best = { text: piece, off, size: n };
      }
      if (!best) continue;
      i += best.size - 1;
      if (!this.known.has(looseKey(best.text))) this.found.set(best.text, (this.found.get(best.text) ?? 0) + 1);
    }
  }

  /** The most common first. Spellings that only differ in capitals or spacing are counted together. */
  spellings(): Spelling[] {
    const groups = new Map<string, Spelling & { top: number }>();
    for (const [text, count] of this.found) {
      const g = groups.get(looseKey(text)) ?? { text, count: 0, top: 0 };
      g.count += count;
      if (count > g.top) Object.assign(g, { text, top: count });
      groups.set(looseKey(text), g);
    }
    return [...groups.values()].map(({ text, count }) => ({ text, count })).sort((a, b) => b.count - a.count);
  }
}
