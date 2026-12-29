import type { Change, ContentTypeDef, EntryData, EntryPlan, EntryStatus, FieldDef } from './types';
import { fieldKey, isCleanLive, statusOf } from './types';
import { applyEdits, isTextField } from './values';

export interface Scope {
  /** Empty or missing means all. */
  contentTypes?: string[];
  locales?: string[];
  statuses?: EntryStatus[];
  /** Tag ids. An entry needs at least one of them. */
  tags?: string[];
  /** Field ids. */
  fields?: string[];
  /** Fields an admin has protected, as `contentType.field`. */
  excludedFields?: string[];
}

const allows = <T>(list: T[] | undefined, item: T) => !list?.length || list.includes(item);

export const inScope = (entry: EntryData, scope: Scope) =>
  !entry.sys.archivedVersion &&
  allows(scope.contentTypes, entry.sys.contentType.sys.id) &&
  allows(scope.statuses, statusOf(entry)) &&
  (!scope.tags?.length || Boolean(entry.metadata?.tags?.some((t) => scope.tags!.includes(t.sys.id))));

/** The text fields a run may change. Fields that editors can't edit by hand are left alone. */
export function openFields(type: ContentTypeDef, scope: Scope): FieldDef[] {
  return type.fields.filter(
    (f) =>
      isTextField(f) &&
      !f.disabled &&
      !f.omitted &&
      allows(scope.fields, f.id) &&
      !scope.excludedFields?.includes(`${type.id}.${f.id}`),
  );
}

export const openLocales = (entry: EntryData, fieldId: string, scope: Scope) =>
  Object.keys(entry.fields[fieldId] ?? {}).filter((l) => allows(scope.locales, l));

export function entryTitle(entry: EntryData, type: ContentTypeDef, defaultLocale: string): string {
  const values = type.displayField ? entry.fields[type.displayField] : undefined;
  const title = values?.[defaultLocale] ?? Object.values(values ?? {})[0];
  return typeof title === 'string' && title.trim() ? title.trim() : 'Untitled';
}

export function planFor(
  entry: EntryData,
  type: ContentTypeDef,
  defaultLocale: string,
  changes: Change[],
  values: Record<string, unknown>,
): EntryPlan | null {
  if (!changes.length) return null;
  return {
    entryId: entry.sys.id,
    title: entryTitle(entry, type, defaultLocale),
    contentTypeId: type.id,
    contentTypeName: type.name,
    status: statusOf(entry),
    cleanLive: isCleanLive(entry),
    version: entry.sys.version,
    canEdit: true,
    canPublish: false,
    values,
    changes,
  };
}

export interface FieldChange {
  fieldId: string;
  locale: string;
  before: unknown;
  after: unknown;
}

/** Combines the ticked changes into one new value per field and language. */
export function fieldChanges(plan: EntryPlan, picked: (c: Change) => boolean): FieldChange[] {
  const groups = new Map<string, Change[]>();
  for (const c of plan.changes) {
    if (c.blocked || !picked(c)) continue;
    const key = fieldKey(c.fieldId, c.locale);
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups].map(([key, list]) => {
    const before = plan.values[key];
    const whole = list.find((c) => c.next);
    const after = whole ? whole.next!.value : applyEdits(before, list.flatMap((c) => c.edits ?? []));
    return { fieldId: list[0].fieldId, locale: list[0].locale, before, after };
  });
}

/** An empty “Replace with” may only mean “where are these words?”, so removing them has to be chosen. */
export const onlyRemoves = (c: Change) => Boolean(c.edits?.length) && c.edits!.every((e) => !e.text);

/** Changes start ticked unless they could break a link or a page address, or only remove words. */
export const tickedByDefault = (c: Change) => !c.blocked && !c.caution && !onlyRemoves(c);

/** Changes to a page or link address, which can break links. */
export const isAddressChange = (c: Change) => c.caution === 'slug' || c.caution === 'link';
