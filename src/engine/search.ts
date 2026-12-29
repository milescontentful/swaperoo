import type { Caution, Change, ContentTypeDef, EntryData, EntryPlan, FieldDef } from './types';
import { fieldKey } from './types';
import type { TextQuery } from './text';
import { addressRanges, buildFinder, escapeRegExp, findAll, overlaps, replacementFor, slugify } from './text';
import type { Scope } from './plan';
import { inScope, openFields, openLocales, planFor } from './plan';
import { applyEdits, editsFor, readBlocks } from './values';
import { newProblem, problemWith } from './validate';

export interface SearchOptions {
  /** Every one is matched against the original text, so “A to B” and “B to A” swap the two. */
  queries: TextQuery[];
  scope: Scope;
  /** When false, page addresses are never searched. */
  includeSlugs: boolean;
  defaultLocale: string;
}

const SPLIT = 'Part of this phrase is a link or code, and the rest isn’t. Change it by hand in the entry.';

export function searchEntry(entry: EntryData, type: ContentTypeDef, options: SearchOptions): EntryPlan | null {
  const { scope } = options;
  // Longer phrases go first, so “Starter Plan Plus” isn't taken for “Starter Plan”.
  const finders = [...options.queries]
    .sort((a, b) => b.find.length - a.find.length)
    .flatMap((query) => {
      const finder = buildFinder(query);
      return finder ? [{ query, finder }] : [];
    });
  if (!finders.length || !inScope(entry, scope)) return null;

  const changes: Change[] = [];
  const values: Record<string, unknown> = {};
  for (const field of openFields(type, scope)) {
    const isSlug = type.slugFields.includes(field.id);
    if (isSlug && !options.includeSlugs) continue;
    for (const locale of openLocales(entry, field.id, scope)) {
      const value = entry.fields[field.id][locale];
      const found = searchValue(entry.sys.id, field, locale, value, finders, isSlug);
      if (!found.length) continue;
      changes.push(...found);
      values[fieldKey(field.id, locale)] = value;
    }
  }
  return planFor(entry, type, options.defaultLocale, changes, values);
}

function searchValue(
  entryId: string,
  field: FieldDef,
  locale: string,
  value: unknown,
  finders: { query: TextQuery; finder: RegExp }[],
  isSlug: boolean,
): Change[] {
  const out: Change[] = [];
  readBlocks(value, field.type).forEach((block, blockIndex) => {
    const addresses = isSlug || block.isAddress ? [] : addressRanges(block.text);
    const taken: [number, number][] = [];
    const matches = finders.flatMap(({ query, finder }) => {
      // Page addresses use hyphens, so look for that spelling there.
      const slugFind = isSlug ? slugify(query.find) : '';
      if (isSlug && !slugFind) return [];
      const re = isSlug ? new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(slugFind)}(?![\\p{L}\\p{N}])`, 'giu') : finder;
      return findAll(block.text, re).flatMap((m) => {
        if (overlaps(taken, m.start, m.end)) return [];
        taken.push([m.start, m.end]);
        return [{ ...m, query }];
      });
    });
    for (const m of matches.sort((a, b) => a.start - b.start)) {
      const { query } = m;
      const text = isSlug ? slugify(query.replace) : replacementFor(m.text, query);
      if (text === m.text) continue;
      const caution: Caution | undefined = isSlug
        ? 'slug'
        : block.isAddress || overlaps(addresses, m.start, m.end)
          ? 'link'
          : undefined;
      const plain = editsFor(block, m.start, m.end, text);
      const edits = plain ?? editsFor(block, m.start, m.end, text, true);
      const change: Change = {
        id: [entryId, field.id, locale, blockIndex, m.start].join('|'),
        entryId,
        fieldId: field.id,
        fieldName: block.isAddress ? `${field.name}, link address` : field.name,
        locale,
        before: block.text,
        after: block.text.slice(0, m.start) + text + block.text.slice(m.end),
        mark: { start: m.start, end: m.end, text },
        caution: caution ?? (plain ? undefined : 'format'),
      };
      if (edits) change.edits = edits;
      else {
        change.blocked = SPLIT;
        change.caution = caution;
      }
      if (!change.blocked) {
        const problem = newProblem(value, applyEdits(value, edits!), field);
        if (problem) change.blocked = problem;
      }
      out.push(change);
    }
  });
  return out;
}

/**
 * Several small changes can each fit a field but not all together.
 * Returns the problem for each field whose ticked changes break a rule as a group.
 */
export function combinedProblems(
  plan: EntryPlan,
  type: ContentTypeDef,
  picked: (c: Change) => boolean,
): Map<string, string> {
  const out = new Map<string, string>();
  const groups = new Map<string, Change[]>();
  for (const c of plan.changes) {
    if (!c.edits || c.blocked || !picked(c)) continue;
    const key = fieldKey(c.fieldId, c.locale);
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const field = type.fields.find((f) => f.id === list[0].fieldId);
    if (!field || problemWith(plan.values[key], field)) continue;
    const problem = problemWith(applyEdits(plan.values[key], list.flatMap((c) => c.edits!)), field);
    if (problem) out.set(key, problem);
  }
  return out;
}
