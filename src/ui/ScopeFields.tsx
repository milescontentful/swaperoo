import { FormControl, Multiselect } from '@contentful/f36-components';
import { useEffect, useMemo, useState } from 'react';
import type { ContentTypeDef, EntryStatus, Scope } from '../engine';
import { openFields } from '../engine';
import { useServices } from './services';

export interface Choice {
  id: string;
  name: string;
}

/** A searchable list of tick boxes. An empty selection means everything. */
export function Picker({ label, all, options, value, onChange, help }: { label: string; all: string; options: Choice[]; value: string[]; onChange: (v: string[]) => void; help?: string }) {
  const [search, setSearch] = useState('');
  const shown = options.filter((o) => o.name.toLowerCase().includes(search.trim().toLowerCase()));
  const picked = options.filter((o) => value.includes(o.id)).map((o) => o.name);
  return (
    <FormControl>
      <FormControl.Label>{label}</FormControl.Label>
      <Multiselect
        placeholder={all}
        toggleButtonAriaLabel={`${label}: ${picked.join(', ') || all}`}
        currentSelection={picked}
        onClearSelection={() => onChange([])}
        noMatchesMessage="Nothing found"
        popoverProps={{ isFullWidth: true, listMaxHeight: 260 }}
        {...(options.length > 8 ? { searchProps: { searchPlaceholder: 'Search', onSearchValueChange: (e) => setSearch(e.target.value) } } : {})}
      >
        {shown.map((o) => (
          <Multiselect.Option
            key={o.id}
            itemId={`${label}-${o.id}`.replace(/\W+/g, '-')}
            value={o.id}
            label={o.name}
            isChecked={value.includes(o.id)}
            onSelectItem={() => onChange(value.includes(o.id) ? value.filter((v) => v !== o.id) : [...value, o.id])}
          />
        ))}
      </Multiselect>
      {help && <FormControl.HelpText>{help}</FormControl.HelpText>}
    </FormControl>
  );
}

/**
 * Fits an earlier run's choices to the space as it is now. `dropped` warns that
 * something is gone, because an empty list means everything and would widen the run.
 */
export function refitScope(old: Scope, types: ContentTypeDef[], excludedFields: string[], locales: string[]): { scope: Scope; dropped: boolean } {
  const contentTypes = (old.contentTypes ?? []).filter((id) => types.some((t) => t.id === id));
  const open = new Set(
    types.filter((t) => !contentTypes.length || contentTypes.includes(t.id)).flatMap((t) => openFields(t, { excludedFields }).map((f) => f.id)),
  );
  const scope: Scope = {
    contentTypes,
    fields: (old.fields ?? []).filter((id) => open.has(id)),
    locales: (old.locales ?? []).filter((l) => locales.includes(l)),
    statuses: old.statuses ?? [],
    // A tag that is gone matches nothing, so keeping it can't widen the run.
    tags: old.tags ?? [],
  };
  const size = (s: Scope) => (s.contentTypes?.length ?? 0) + (s.fields?.length ?? 0) + (s.locales?.length ?? 0);
  return { scope, dropped: size(scope) < size(old) };
}

export const DROPPED = 'Something this run was narrowed to is no longer available. Check the choices below before you continue.';

const STATUSES: Choice[] = [
  { id: 'published', name: 'Published' },
  { id: 'changed', name: 'Changed' },
  { id: 'draft', name: 'Draft' },
];

export function ScopeFields({ scope, onChange }: { scope: Scope; onChange: (s: Scope) => void }) {
  const { sdk, space, types, settings } = useServices();
  const [tags, setTags] = useState<Choice[]>([]);
  useEffect(() => {
    let closed = false;
    // Without the tags the choice is left out, and everything else still works.
    space.tags().then((list) => !closed && setTags(list.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))), () => undefined);
    return () => {
      closed = true;
    };
  }, [space]);
  const tagChoices = [...tags, ...(scope.tags ?? []).filter((id) => !tags.some((t) => t.id === id)).map((id) => ({ id, name: id }))];
  const chosen = scope.contentTypes ?? [];

  const fields = useMemo(() => {
    const names = new Map<string, Set<string>>();
    for (const t of types) {
      if (chosen.length && !chosen.includes(t.id)) continue;
      for (const f of openFields(t, { excludedFields: settings.excludedFields })) {
        names.set(f.id, (names.get(f.id) ?? new Set()).add(f.name));
      }
    }
    return [...names].map(([id, n]) => ({ id, name: [...n].slice(0, 2).join(' / ') })).sort((a, b) => a.name.localeCompare(b.name));
  }, [types, chosen, settings.excludedFields]);

  const set = (patch: Partial<Scope>) => onChange({ ...scope, ...patch });
  return (
    <div className="sw-two">
      <Picker
        label="Content types"
        all="All content types"
        options={types}
        value={chosen}
        // The list of fields depends on the content types, so choices that no longer apply are dropped.
        onChange={(contentTypes) => set({ contentTypes, fields: [] })}
      />
      <Picker label="Fields" all="All text fields" options={fields} value={scope.fields ?? []} onChange={(v) => set({ fields: v })} />
      {sdk.locales.available.length > 1 && (
        <Picker
          label="Languages"
          all="All languages"
          options={sdk.locales.available.map((id) => ({ id, name: sdk.locales.names[id] ?? id }))}
          value={scope.locales ?? []}
          onChange={(locales) => set({ locales })}
        />
      )}
      <Picker label="Status" all="Any status" options={STATUSES} value={scope.statuses ?? []} onChange={(v) => set({ statuses: v as EntryStatus[] })} />
      {tagChoices.length > 0 && <Picker label="Entry tags" all="Any tag, or none" options={tagChoices} value={scope.tags ?? []} onChange={(v) => set({ tags: v })} />}
    </div>
  );
}
