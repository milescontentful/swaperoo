/**
 * The engine knows nothing about React or the Contentful SDK. It works on plain
 * objects shaped like Contentful's JSON, so it can be reused in a script, a
 * Contentful Function or another app.
 */

export interface FieldValidation {
  size?: { min?: number | null; max?: number | null };
  in?: (string | number)[];
  regexp?: { pattern: string; flags?: string | null };
  prohibitRegexp?: { pattern: string; flags?: string | null };
}

export interface FieldDef {
  id: string;
  name: string;
  type: string;
  localized?: boolean;
  required?: boolean;
  disabled?: boolean;
  omitted?: boolean;
  validations?: FieldValidation[];
  items?: { type: string; validations?: FieldValidation[] };
}

export interface ContentTypeDef {
  id: string;
  name: string;
  displayField?: string | null;
  fields: FieldDef[];
  /** Fields that hold a page address. */
  slugFields: string[];
}

export interface EntryData {
  sys: {
    id: string;
    version: number;
    publishedVersion?: number;
    archivedVersion?: number;
    contentType: { sys: { id: string } };
    fieldStatus?: Record<string, Record<string, string>>;
    [key: string]: unknown;
  };
  fields: Record<string, Record<string, unknown>>;
  metadata?: { tags?: TagLink[]; [key: string]: unknown };
}

export interface TagLink {
  sys: { type: 'Link'; linkType: 'Tag'; id: string };
}

export type EntryStatus = 'draft' | 'changed' | 'published';

/** A piece of one field that text can be read from and written to. */
export type Path = (string | number)[];

export interface Edit {
  path: Path;
  start: number;
  end: number;
  text: string;
}

/** Why a change starts unticked. */
export type Caution = 'slug' | 'link' | 'format';

/** One proposed change, which a person can tick or untick. */
export interface Change {
  id: string;
  entryId: string;
  fieldId: string;
  fieldName: string;
  locale: string;
  before: string;
  after: string;
  /** Where the changed words sit inside `before` and `after`, when known. */
  mark?: { start: number; end: number; text: string };
  /** Small text edits (Search and replace) or a whole new value (Clean up). */
  edits?: Edit[];
  next?: { value: unknown };
  ruleIds?: string[];
  caution?: Caution;
  /** Set when the change can't be made safely. It is shown but can't be ticked. */
  blocked?: string;
}

/** Everything found in one entry. */
export interface EntryPlan {
  entryId: string;
  title: string;
  contentTypeId: string;
  contentTypeName: string;
  status: EntryStatus;
  /** Live with no unpublished edits in any language, so publishing sends out only our change. */
  cleanLive: boolean;
  version: number;
  canEdit: boolean;
  canPublish: boolean;
  /** The current value of every field that has a change, keyed by `fieldKey`. */
  values: Record<string, unknown>;
  changes: Change[];
}

/** Entry tags sit outside the fields, so they get a name no real field can have. */
export const TAGS_FIELD = '@tags';
export const TAGS_LOCALE = '*';

export const fieldKey = (fieldId: string, locale: string) => `${fieldId}|${locale}`;

export function statusOf(entry: EntryData): EntryStatus {
  const { version, publishedVersion } = entry.sys;
  if (!publishedVersion) return 'draft';
  return version > publishedVersion + 1 ? 'changed' : 'published';
}

/**
 * True when publishing this entry would release nothing but what we change.
 * With per-language publishing an entry can look published while one language
 * is still a draft, so every language has to be published too.
 */
export function isCleanLive(entry: EntryData): boolean {
  if (statusOf(entry) !== 'published') return false;
  const perField = Object.values(entry.sys.fieldStatus ?? {});
  return perField.every((byLocale) => Object.values(byLocale).every((s) => s === 'published'));
}
