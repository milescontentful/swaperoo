export interface Pair {
  find: string;
  replace: string;
}

export const MAX_PAIRS = 100;

/**
 * Reads a pasted list, one replacement a line. Two columns copied from a
 * spreadsheet arrive with a tab between them; an arrow works too.
 */
export function readPairs(text: string): { pairs: Pair[]; skipped: number } {
  const pairs: Pair[] = [];
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.includes('\t') ? line.split('\t') : line.split(/\s*(?:→|=>|->)\s*/);
    const clean = parts.map((p) => p.trim().replace(/^"(.*)"$/, '$1').replaceAll('""', '"'));
    // A line without two sides is more likely a slip than a wish to delete the words everywhere.
    if (clean.length < 2 || !clean[0] || !clean[1]) skipped++;
    else pairs.push({ find: clean[0], replace: clean[1] });
  }
  return { pairs, skipped };
}

/** The first thing that stops a search, in words the person can act on. */
export function pairProblem(pairs: Pair[], matchCase: boolean): string | null {
  const seen = new Set<string>();
  for (const { find, replace } of pairs) {
    if (!find.trim()) {
      if (replace.trim()) return `Fill in what to find for “${replace.trim()}”.`;
      continue;
    }
    if (find === replace) return `The new words for “${find}” are the same as the old ones.`;
    const key = matchCase ? find : find.toLowerCase();
    if (seen.has(key)) return `“${find}” is listed twice. Keep one of them.`;
    seen.add(key);
  }
  return null;
}

export const pairsTitle = (pairs: Pair[]) => {
  const { find, replace } = pairs[0];
  const first = replace ? `“${find}” to “${replace}”` : `Remove “${find}”`;
  return pairs.length > 1 ? `${first} and ${pairs.length - 1} more` : first;
};
