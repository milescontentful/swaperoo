import type { Standards, Term } from '../engine';
import { DEFAULT_STANDARDS } from '../engine';

/** Saved by the settings screen as the app's installation parameters. */
export interface Settings {
  allowPublish: boolean;
  allowSlugs: boolean;
  undoDays: number;
  historyIn: 'space' | 'browser';
  excludedContentTypes: string[];
  /** `contentType.field` */
  excludedFields: string[];
  /** `contentType.field` */
  dateFields: string[];
  standards: Standards;
}

export const DEFAULT_SETTINGS: Settings = {
  allowPublish: true,
  allowSlugs: true,
  undoDays: 30,
  historyIn: 'space',
  excludedContentTypes: [],
  excludedFields: [],
  dateFields: [],
  standards: DEFAULT_STANDARDS,
};

export const UNDO_CHOICES = [7, 30, 90];

/** Contentful's pages disagree on the limit (16 KB on one, 32 KB on another), so this stays under the lower one. */
export const MAX_SETTINGS_BYTES = 15_000;
export const settingsBytes = (s: Settings) => new TextEncoder().encode(JSON.stringify(s)).length;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const terms = (v: unknown): Term[] =>
  Array.isArray(v)
    ? v.flatMap((t) => (typeof t?.approved === 'string' && t.approved.trim() ? [{ approved: t.approved, variants: strings(t.variants) }] : []))
    : [];
const oneOf = <T>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);

/** Fills in anything missing, so settings from an older version keep working. */
export function readSettings(raw: unknown): Settings {
  const r = (raw ?? {}) as Partial<Settings>;
  const s = (r.standards ?? {}) as Partial<Standards>;
  const d = DEFAULT_SETTINGS;
  return {
    allowPublish: typeof r.allowPublish === 'boolean' ? r.allowPublish : d.allowPublish,
    allowSlugs: typeof r.allowSlugs === 'boolean' ? r.allowSlugs : d.allowSlugs,
    undoDays: oneOf(r.undoDays, UNDO_CHOICES, d.undoDays),
    historyIn: oneOf(r.historyIn, ['space', 'browser'] as const, d.historyIn),
    excludedContentTypes: strings(r.excludedContentTypes),
    excludedFields: strings(r.excludedFields),
    dateFields: strings(r.dateFields),
    standards: {
      names: terms(s.names),
      tags: terms(s.tags),
      words: terms(s.words),
      keepCapitals: Array.isArray(s.keepCapitals) ? strings(s.keepCapitals) : d.standards.keepCapitals,
      dateFormat: oneOf(s.dateFormat, ['iso', 'us', 'eu'] as const, d.standards.dateFormat),
      dateOrder: oneOf(s.dateOrder, ['ask', 'mdy', 'dmy'] as const, d.standards.dateOrder),
    },
  };
}
