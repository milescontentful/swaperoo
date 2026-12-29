import type { Caution, Change, ContentTypeDef, EntryData, EntryPlan, FieldDef } from './types';
import { fieldKey } from './types';
import type { TextQuery } from './text';
import { addressRanges, buildFinder, escapeRegExp, findAll, overlaps, replacementFor, slugify } from './text';
import type { Scope } from './plan';
import { inScope, openFields, openLocales, planFor } from './plan';
import { applyEdits, editsFor, readBlocks } from './values';
import { newProblem, problemWith } from './validate';

export interface SearchOptions {
  query: TextQuery;
  scope: Scope;
  /** When false, page addresses are never searched. */
  includeSlugs: boolean;
  defaultLocale: string;
}

const SPLIT = 'Part of this phrase is formatted differently, for example half in bold. Change it by hand in the entry.';

export function searchEntry(entry: EntryData, type: ContentTypeDef, options: SearchOptions): EntryPlan | null {
  const { query, scope } = options;
  const finder = buildFinder(query);
  if (!finder || !inScope(entry, scope)) return null;

  const changes: Change[] = [];
  const values: Record<string, unknown> = {};
  for (const field of openFields(type, scope)) {
    const isSlug = type.slugFields.includes(field.id);
    if (isSlug && !options.includeSlugs) continue;
    for (const locale of openLocales(entry, field.id, scope)) {
      const value = entry.fields[field.id][locale];
      const found = searchValue(entry.sys.id, field, locale, value, query, finder, isSlug);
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
  query: TextQuery,
  finder: RegExp,
  isSlug: boolean,
): Change[] {
  const out: Change[] = [];
  readBlocks(value, field.type).forEach((block, blockIndex) => {
    const slugFind = isSlug ? slugify(query.find) : '';
    if (isSlug && !slugFind) return;
    // Page addresses use hyphens, so look for that spelling there.
    const re = isSlug ? new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(slugFind)}(?![\\p{L}\\p{N}])`, 'giu') : finder;
    const addresses = isSlug || block.isAddress ? [] : addressRanges(block.text);
    for (const m of findAll(block.text, re)) {
      const text = isSlug ? slugify(query.replace) : replacementFor(m.text, query);
      if (text === m.text) continue;
      const caution: Caution | undefined = isSlug
        ? 'slug'
        : block.isAddress || overlaps(addresses, m.start, m.end)
          ? 'link'
          : undefined;
      const edits = editsFor(block, m.start, m.end, text);
      const change: Change = {
        id: [entryId, field.id, locale, blockIndex, m.start].join('|'),
        entryId,
        fieldId: field.id,
        fieldName: block.isAddress ? `${field.name}, link address` : field.name,
        locale,
        before: block.text,
        after: block.text.slice(0, m.start) + text + block.text.slice(m.end),
        mark: { start: m.start, end: m.end, text },
        caution,
      };
      if (edits) change.edits = edits;
      else change.blocked = SPLIT;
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
