import type { FieldDef, FieldValidation } from './types';
import { valueToText } from './values';

const SHORT_TEXT_MAX = 256;
const LONG_TEXT_MAX = 50_000;
const RICH_TEXT_MAX = 200_000;

function broken(text: string, rules: FieldValidation[]): string | null {
  for (const r of rules) {
    const n = text.length;
    if (r.size?.max != null && n > r.size.max) return `This would be ${n} characters, and this field allows ${r.size.max}.`;
    if (r.size?.min != null && n < r.size.min) return `This would be ${n} characters, and this field needs at least ${r.size.min}.`;
    if (r.in?.length && !r.in.map(String).includes(text)) return 'This field only accepts a fixed list of values, and the new text isn’t one of them.';
    try {
      if (r.regexp && !new RegExp(r.regexp.pattern, r.regexp.flags ?? '').test(text)) return 'The new text doesn’t fit the pattern this field requires.';
      if (r.prohibitRegexp && new RegExp(r.prohibitRegexp.pattern, r.prohibitRegexp.flags ?? '').test(text)) return 'The new text contains something this field doesn’t allow.';
    } catch {
      // A pattern this browser can't read is left for Contentful to check.
    }
  }
  return null;
}

export function problemWith(value: unknown, field: FieldDef): string | null {
  const rules = field.validations ?? [];
  if (field.type === 'Array') {
    const items = value as string[];
    for (const item of items) {
      if (item.length > SHORT_TEXT_MAX) return `This would be ${item.length} characters, and list items stop at ${SHORT_TEXT_MAX}.`;
      const p = broken(item, field.items?.validations ?? []);
      if (p) return p;
    }
    const size = rules.find((r) => r.size)?.size;
    if (size?.min != null && items.length < size.min) return `This list needs at least ${size.min} items.`;
    return null;
  }
  const text = valueToText(value, field.type);
  if (field.required && !text.trim()) return 'This field is required, so it can’t be left empty.';
  if (field.type === 'Symbol' && text.length > SHORT_TEXT_MAX) return `This would be ${text.length} characters, and short text stops at ${SHORT_TEXT_MAX}.`;
  if (field.type === 'Text' && text.length > LONG_TEXT_MAX) return `This would be ${text.length} characters, and long text stops at ${LONG_TEXT_MAX}.`;
  if (field.type === 'RichText') {
    return text.length > RICH_TEXT_MAX ? `This would be more than ${RICH_TEXT_MAX} characters, the most rich text can hold.` : null;
  }
  return broken(text, rules);
}

/** A field that already broke a rule before we came along is not our change's fault. */
export function newProblem(before: unknown, after: unknown, field: FieldDef): string | null {
  const now = problemWith(after, field);
  return now && !problemWith(before, field) ? now : null;
}
