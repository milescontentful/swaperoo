import { FormControl, Multiselect } from '@contentful/f36-components';
import { useMemo, useState } from 'react';
import type { EntryStatus, Scope } from '../engine';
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
  return (
    <FormControl>
      <FormControl.Label>{label}</FormControl.Label>
      <Multiselect
        placeholder={all}
        toggleButtonAriaLabel={label}
        currentSelection={options.filter((o) => value.includes(o.id)).map((o) => o.name)}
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

const STATUSES: Choice[] = [
  { id: 'published', name: 'Published' },
  { id: 'changed', name: 'Changed' },
  { id: 'draft', name: 'Draft' },
];

export function ScopeFields({ scope, onChange }: { scope: Scope; onChange: (s: Scope) => void }) {
  const { sdk, types, settings } = useServices();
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
    </div>
  );
}
