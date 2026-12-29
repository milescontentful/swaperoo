import type { Edit, EntryData, FieldDef, Path, TagLink } from './types';
import { TAGS_FIELD } from './types';
import { spliceText } from './text';

/** One stored piece of text. `at` is where it starts inside its block. */
interface Piece {
  path: Path;
  text: string;
  at: number;
  /** Pieces with the same format key look the same on the page. */
  format: string;
}

/** A run of text that a reader sees as one line or paragraph. */
export interface Block {
  text: string;
  pieces: Piece[];
  /** Set for a link's address, which readers don't see. */
  isAddress?: boolean;
}

interface RichNode {
  nodeType: string;
  value?: string;
  marks?: { type: string }[];
  data?: { uri?: unknown; [key: string]: unknown };
  content?: RichNode[];
}

/** Stands in for an embedded entry so that a phrase never matches across it. */
const GAP = '\ufffc';

export function isTextField(field: FieldDef): boolean {
  return (
    field.type === 'Symbol' ||
    field.type === 'Text' ||
    field.type === 'RichText' ||
    (field.type === 'Array' && field.items?.type === 'Symbol')
  );
}

const plainBlock = (text: string, path: Path): Block => ({
  text,
  pieces: [{ path, text, at: 0, format: '' }],
});

export function readBlocks(value: unknown, type: string): Block[] {
  if (type === 'Symbol' || type === 'Text') return typeof value === 'string' ? [plainBlock(value, [])] : [];
  if (type === 'Array') {
    return Array.isArray(value)
      ? value.flatMap((v, i) => (typeof v === 'string' ? [plainBlock(v, [i])] : []))
      : [];
  }
  if (type === 'RichText' && value && typeof value === 'object') return richBlocks(value as RichNode);
  return [];
}

function richBlocks(root: RichNode): Block[] {
  const out: Block[] = [];

  const inline = (node: RichNode, path: Path, block: Block, parentFormat: string) => {
    if (node.nodeType === 'text') {
      const marks = (node.marks ?? []).map((m) => m.type).sort().join('+');
      const text = node.value ?? '';
      block.pieces.push({ path: [...path, 'value'], text, at: block.text.length, format: `${parentFormat}#${marks}` });
      block.text += text;
      return;
    }
    if (typeof node.data?.uri === 'string') {
      out.push({ ...plainBlock(node.data.uri, [...path, 'data', 'uri']), isAddress: true });
    }
    if (node.nodeType.startsWith('embedded')) {
      block.text += GAP;
      return;
    }
    node.content?.forEach((c, i) => inline(c, [...path, 'content', i], block, path.join('.')));
  };

  const walk = (node: RichNode, path: Path) => {
    const children = node.content ?? [];
    if (children.some((c) => c.nodeType === 'text')) {
      const block: Block = { text: '', pieces: [] };
      out.push(block);
      children.forEach((c, i) => inline(c, [...path, 'content', i], block, ''));
      return;
    }
    children.forEach((c, i) => walk(c, [...path, 'content', i]));
  };

  walk(root, []);
  return out;
}

/**
 * Turns a change to a block into edits of the stored pieces.
 * Returns null when the words are split by formatting (half bold, for example).
 * With `mixed`, they then take the look of the longest part, unless a link or code is involved.
 */
export function editsFor(block: Block, start: number, end: number, text: string, mixed = false): Edit[] | null {
  const hit = block.pieces.filter((p) => p.at < end && p.at + p.text.length > start);
  if (!hit.length) return null;
  let main = 0;
  if (hit.some((p) => p.format !== hit[0].format)) {
    const parent = (p: Piece) => p.format.split('#')[0];
    if (!mixed || hit.some((p) => parent(p) !== parent(hit[0]) || /[#+]code\b/.test(p.format))) return null;
    const size = (p: Piece) => Math.min(end, p.at + p.text.length) - Math.max(start, p.at);
    main = hit.reduce((best, p, i) => (size(p) > size(hit[best]) ? i : best), 0);
  }
  return hit.map((p, i) => ({
    path: p.path,
    start: Math.max(0, start - p.at),
    end: Math.min(p.text.length, end - p.at),
    text: i === main ? text : '',
  }));
}

const getAt = (value: unknown, path: Path) =>
  path.reduce<unknown>((v, k) => (v as Record<string | number, unknown>)?.[k], value);

/** Returns a new value with the edits made. The original is never changed. */
export function applyEdits(value: unknown, edits: Edit[]): unknown {
  const byPath = new Map<string, Edit[]>();
  for (const e of edits) {
    const key = JSON.stringify(e.path);
    byPath.set(key, [...(byPath.get(key) ?? []), e]);
  }
  let next = structuredClone(value);
  for (const [key, list] of byPath) {
    const path = JSON.parse(key) as Path;
    const text = getAt(next, path);
    if (typeof text !== 'string') throw new Error('The text to change is no longer there.');
    const changed = spliceText(text, list);
    if (!path.length) next = changed;
    else (getAt(next, path.slice(0, -1)) as Record<string | number, unknown>)[path.at(-1)!] = changed;
  }
  return next;
}

/** A field as one readable string, for showing before and after. */
export function valueToText(value: unknown, type: string): string {
  const blocks = readBlocks(value, type).filter((b) => !b.isAddress);
  return blocks.map((b) => b.text.replaceAll(GAP, '')).join(type === 'Array' ? ', ' : '\n');
}

export function readField(entry: EntryData, fieldId: string, locale: string): unknown {
  if (fieldId === TAGS_FIELD) return (entry.metadata?.tags ?? []).map((t) => t.sys.id);
  return entry.fields[fieldId]?.[locale];
}

export function writeField(entry: EntryData, fieldId: string, locale: string, value: unknown): void {
  if (fieldId === TAGS_FIELD) {
    const tags = (value as string[]).map((id): TagLink => ({ sys: { type: 'Link', linkType: 'Tag', id } }));
    entry.metadata = { ...entry.metadata, tags };
    return;
  }
  entry.fields[fieldId] = { ...entry.fields[fieldId], [locale]: value };
}

/** Compares values without caring about key order, which Contentful may change. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == b;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return (
    ka.length === kb.length &&
    ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  );
}
