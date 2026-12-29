import type { Change, ContentTypeDef, EntryData, EntryPlan, FieldDef } from './types';
import { fieldKey, TAGS_FIELD, TAGS_LOCALE } from './types';
import type { Scope } from './plan';
import { inScope, openFields, openLocales, planFor } from './plan';
import type { Standards } from './rules';
import { approvedTerm, normalizeValue, parseDate } from './rules';
import { readField, sameValue, valueToText } from './values';
import { newProblem } from './validate';

export interface SpaceTag {
  id: string;
  name: string;
  visibility: string;
}

export interface CleanOptions {
  ruleIds: string[];
  standards: Standards;
  scope: Scope;
  /** Fields that hold a date typed as text, as `contentType.field`. */
  dateFields: string[];
  tags: SpaceTag[];
  defaultLocale: string;
}

const approvedValues = (field: FieldDef): string[] | undefined => {
  const rules = field.type === 'Array' ? field.items?.validations : field.validations;
  return rules?.find((r) => r.in?.length)?.in?.map(String);
};

export function cleanEntry(entry: EntryData, type: ContentTypeDef, options: CleanOptions): EntryPlan | null {
  const { scope, ruleIds, standards } = options;
  if (!ruleIds.length || !inScope(entry, scope)) return null;
  const changes: Change[] = [];
  const values: Record<string, unknown> = {};

  for (const field of openFields(type, scope)) {
    // Changing a page address can break links, so clean-up never touches one.
    if (type.slugFields.includes(field.id)) continue;
    const isDate = options.dateFields.includes(`${type.id}.${field.id}`);
    for (const locale of openLocales(entry, field.id, scope)) {
      const value = entry.fields[field.id][locale];
      const result = normalizeValue(
        value,
        { type: field.type, locale, isTitle: field.id === type.displayField, isDate, approvedValues: approvedValues(field), standards },
        ruleIds,
      );
      const base = { id: [entry.sys.id, field.id, locale].join('|'), entryId: entry.sys.id, fieldId: field.id, fieldName: field.name, locale };
      const before = valueToText(value, field.type);
      const changed = !sameValue(value, result.value);
      const unclear = isDate && ruleIds.includes('dates') && typeof value === 'string' ? parseDate(value, standards.dateOrder) : null;

      if (changed) {
        const blocked = newProblem(value, result.value, field) ?? undefined;
        changes.push({ ...base, before, after: valueToText(result.value, field.type), next: { value: result.value }, ruleIds: result.ruleIds, blocked });
      } else if (unclear && 'unclear' in unclear) {
        changes.push({ ...base, before, after: before, ruleIds: ['dates'], blocked: unclear.unclear });
      } else continue;
      values[fieldKey(field.id, locale)] = value;
    }
  }

  // Tags belong to the whole entry, so narrowing to certain fields leaves them out.
  if (ruleIds.includes('tags') && !scope.fields?.length) {
    const change = mergeTags(entry, options);
    if (change) {
      changes.push(change);
      values[fieldKey(TAGS_FIELD, TAGS_LOCALE)] = readField(entry, TAGS_FIELD, TAGS_LOCALE);
    }
  }
  return planFor(entry, type, options.defaultLocale, changes, values);
}

function mergeTags(entry: EntryData, { tags, standards }: CleanOptions): Change | null {
  const ids = readField(entry, TAGS_FIELD, TAGS_LOCALE) as string[];
  const byId = new Map(tags.map((t) => [t.id, t]));
  const nameOf = (id: string) => byId.get(id)?.name ?? id;
  let blocked: string | undefined;
  const next = ids.map((id) => {
    const tag = byId.get(id);
    const approved = tag && approvedTerm(tag.name, standards.tags);
    if (!tag || !approved || tag.name === approved) return id;
    const target = tags.find((t) => t.name === approved);
    if (!target) {
      blocked = `There is no tag named “${approved}” in this space yet. Create it first, then run this again.`;
      return id;
    }
    if (target.visibility !== tag.visibility) {
      blocked = `“${tag.name}” and “${approved}” differ in who can see them (one is public, one is private).`;
      return id;
    }
    return target.id;
  });
  const merged = [...new Set(next)];
  const changed = next.some((id, i) => id !== ids[i]);
  if (!changed && !blocked) return null;
  const base = { id: `${entry.sys.id}|${TAGS_FIELD}`, entryId: entry.sys.id, fieldId: TAGS_FIELD, fieldName: 'Entry tags', locale: TAGS_LOCALE, ruleIds: ['tags'] };
  const before = ids.map(nameOf).join(', ');
  // One tag that can't merge shouldn't hold back the others.
  return changed
    ? { ...base, before, after: merged.map(nameOf).join(', '), next: { value: merged } }
    : { ...base, before, after: before, blocked };
}
