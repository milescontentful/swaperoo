import type { AppState, ConfigAppSDK } from '@contentful/app-sdk';
import { Button, Checkbox, Flex, FormControl, Heading, IconButton, Note, Paragraph, Select, Spinner, Subheading, Switch, TextInput } from '@contentful/f36-components';
import { TrashSimpleIcon } from '@contentful/f36-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ContentTypeDef, DateFormat, DateOrder, Term } from '../engine';
import { isTextField, looseKey } from '../engine';
import { ensureRunType } from '../contentful/history';
import type { Settings } from '../contentful/settings';
import { MAX_SETTINGS_BYTES, readSettings, settingsBytes, UNDO_CHOICES } from '../contentful/settings';
import { MEDIA_ID, Space } from '../contentful/space';
import { Picker } from './ScopeFields';
import { messageOf } from './services';

/** A term while it is being typed. The variants stay as one line of text until saving. */
interface TermRow {
  key: number;
  approved: string;
  variants: string;
}

let nextKey = 0;
const toRows = (terms: Term[]): TermRow[] => terms.map((t) => ({ key: nextKey++, approved: t.approved, variants: t.variants.join(', ') }));
const list = (text: string) => [...new Set(text.split(',').map((v) => v.trim()).filter(Boolean))];
const toTerms = (rows: TermRow[]): Term[] =>
  rows.filter((r) => r.approved.trim()).map((r) => ({ approved: r.approved.trim(), variants: list(r.variants).filter((v) => v !== r.approved.trim()) }));

/** Finds the first mistake in a list of terms, in words the person can act on. */
export function termProblem(rows: Pick<TermRow, 'approved' | 'variants'>[], what: string): string | null {
  const owner = new Map<string, string>();
  for (const r of rows) {
    const approved = r.approved.trim();
    if (!approved) {
      if (r.variants.trim()) return `Add the approved ${what} for “${r.variants.trim()}”.`;
      continue;
    }
    const keys = new Set([approved, ...list(r.variants)].map(looseKey));
    for (const k of keys) {
      if (owner.has(k)) return `“${approved}” and “${owner.get(k)}” share a spelling. Each spelling can only belong to one ${what}.`;
      owner.set(k, approved);
    }
  }
  return null;
}

/** Keeps the panel where it is for content types that already have it. */
export function sidebarState(current: AppState | null, chosen: string[]): AppState {
  return {
    EditorInterface: Object.fromEntries(chosen.map((id) => [id, { ...current?.EditorInterface?.[id], sidebar: current?.EditorInterface?.[id]?.sidebar ?? { position: 1 } }])),
  };
}

export function ConfigScreen({ sdk }: { sdk: ConfigAppSDK }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [types, setTypes] = useState<ContentTypeDef[]>([]);
  const [sidebarIn, setSidebarIn] = useState<string[]>([]);
  const [names, setNames] = useState<TermRow[]>([]);
  const [tags, setTags] = useState<TermRow[]>([]);
  const [capitals, setCapitals] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const [saved, state, contentTypes, isInstalled] = await Promise.all([
          sdk.app.getParameters(),
          sdk.app.getCurrentState(),
          new Space(sdk, sdk.cma).contentTypes(),
          sdk.app.isInstalled(),
        ]);
        const s = readSettings(saved);
        setTypes(contentTypes);
        setSettings(s);
        setNames(toRows(s.standards.names));
        setTags(toRows(s.standards.tags));
        setCapitals(s.standards.keepCapitals.join(', '));
        setSidebarIn(Object.entries(state?.EditorInterface ?? {}).filter(([, v]) => v.sidebar).map(([id]) => id));
        setInstalled(isInstalled);
      } catch (e) {
        setError(messageOf(e));
      } finally {
        // Contentful shows its own loading screen until this is called.
        await sdk.app.setReady();
      }
    })();
  }, [sdk]);

  const problem = termProblem(names, 'name') ?? termProblem(tags, 'tag');

  const save = async () => {
    if (!settings) return false as const;
    if (problem) {
      sdk.notifier.error(problem);
      return false as const;
    }
    const known = new Set(types.map((t) => t.id));
    const fieldKnown = (key: string) => known.has(key.split('.')[0]);
    const next: Settings = {
      ...settings,
      excludedContentTypes: settings.excludedContentTypes.filter((id) => known.has(id)),
      excludedFields: settings.excludedFields.filter(fieldKnown),
      dateFields: settings.dateFields.filter(fieldKnown),
      standards: { ...settings.standards, names: toTerms(names), tags: toTerms(tags), keepCapitals: list(capitals) },
    };
    if (settingsBytes(next) > MAX_SETTINGS_BYTES) {
      sdk.notifier.error('Your lists of names and tags are too long for Contentful to store. Please shorten them.');
      return false as const;
    }
    if (next.historyIn === 'space') {
      try {
        await ensureRunType(sdk.cma);
      } catch (e) {
        sdk.notifier.error(`The “Swaperoo run” content type couldn’t be added. ${messageOf(e)} You can keep undo records in the browser instead.`);
        return false as const;
      }
    }
    const state = await sdk.app.getCurrentState();
    return { parameters: next, targetState: sidebarState(state, sidebarIn.filter((id) => known.has(id))) };
  };
  // Contentful keeps the handler it was given, so point it at the latest version of the form.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    sdk.app.onConfigure(() => saveRef.current());
    sdk.app.onConfigurationCompleted((e) => {
      if (!e) setInstalled(true);
    });
  }, [sdk]);

  const set = useCallback((patch: Partial<Settings>) => setSettings((s) => s && { ...s, ...patch }), []);
  const fields = useMemo(() => {
    const all = types.flatMap((t) => t.fields.filter(isTextField).map((f) => ({ id: `${t.id}.${f.id}`, name: `${t.name}: ${f.name}`, type: f.type })));
    return { all, short: all.filter((f) => f.type === 'Symbol') };
  }, [types]);

  if (error) return <Note variant="negative" title="Settings couldn’t be loaded" className="sw-gap">{error}</Note>;
  if (!settings) return <Spinner />;
  const { standards } = settings;
  const withPanel = types.filter((t) => t.id !== MEDIA_ID);
  const setStandards = (patch: Partial<Settings['standards']>) => set({ standards: { ...standards, ...patch } });

  return (
    <div className="sw-config">
      <Heading as="h1">Set up Swaperoo</Heading>
      <Paragraph>
        Swaperoo finds and replaces words across your entries and keeps your content consistent. Everyone sees a before and
        after, and every run can be undone.
      </Paragraph>
      <Paragraph>
        {installed
          ? 'Change anything below, then press Save at the top of this page.'
          : 'The choices below are ready to use as they are. Press Install at the top of this page when you’re done.'}
      </Paragraph>
      {problem && <Note variant="warning" className="sw-gap">{problem}</Note>}

      <section className="sw-section">
        <Subheading as="h2">What people can do</Subheading>
        <Flex flexDirection="column" gap="spacingM">
          <Switch isChecked={settings.allowPublish} onChange={() => set({ allowPublish: !settings.allowPublish })} helpText="Swaperoo follows each person’s role and always asks first. Turn this off to only ever save.">
            Let people publish from Swaperoo
          </Switch>
          <Switch isChecked={settings.allowSlugs} onChange={() => set({ allowSlugs: !settings.allowSlugs })} helpText="Page addresses (slugs) start unticked in search results. Turn this off to leave them out completely.">
            Let people change page addresses
          </Switch>
        </Flex>
      </section>

      <section className="sw-section">
        <Subheading as="h2">Protected content</Subheading>
        <div className="sw-two">
          <Picker label="Content types to leave alone" all="None" options={types} value={settings.excludedContentTypes} onChange={(v) => set({ excludedContentTypes: v })} />
          <Picker label="Fields to leave alone" all="None" options={fields.all} value={settings.excludedFields} onChange={(v) => set({ excludedFields: v })} help="For example, legal text, IDs or code." />
        </div>
      </section>

      <section className="sw-section">
        <Subheading as="h2">Undo</Subheading>
        <div className="sw-two">
          <FormControl>
            <FormControl.Label>Keep undo records for</FormControl.Label>
            <Select value={String(settings.undoDays)} onChange={(e) => set({ undoDays: Number(e.target.value) })}>
              {UNDO_CHOICES.map((d) => (
                <Select.Option key={d} value={String(d)}>{d} days</Select.Option>
              ))}
            </Select>
          </FormControl>
          <FormControl>
            <FormControl.Label>Keep them in</FormControl.Label>
            <Select value={settings.historyIn} onChange={(e) => set({ historyIn: e.target.value as Settings['historyIn'] })}>
              <Select.Option value="space">This space (recommended)</Select.Option>
              <Select.Option value="browser">Each person’s browser</Select.Option>
            </Select>
            <FormControl.HelpText>
              {settings.historyIn === 'space'
                ? 'Adds a content type called “Swaperoo run”. Anyone allowed to use it can undo a colleague’s run. Its entries count toward your plan’s limits.'
                : 'Adds nothing to your space, but a run can only be undone on the computer that made it.'}
            </FormControl.HelpText>
          </FormControl>
        </div>
      </section>

      <section className="sw-section">
        <Subheading as="h2">Your standards</Subheading>
        <Paragraph>Optional. The “Make consistent” clean-ups use these. You can add them later.</Paragraph>
        <TermEditor title="Product and brand names" rows={names} onChange={setNames} addLabel="Add a name" example={['Acme Router', 'Acme Box, AR-100']} help="Different spacing, hyphens and capitals are caught on their own. Only list other spellings, separated by commas." />
        <TermEditor title="Tags" rows={tags} onChange={setTags} addLabel="Add a tag" example={['How-to', 'tutorial, guide']} help="Used for entry tags and for lists of short text. The approved entry tag has to exist in the space already." />
        <FormControl>
          <FormControl.Label>Words that keep their capitals in titles</FormControl.Label>
          <TextInput value={capitals} onChange={(e) => setCapitals(e.target.value)} />
          <FormControl.HelpText>Separate them with commas.</FormControl.HelpText>
        </FormControl>
        <div className="sw-three">
          <Picker label="Short text fields that hold dates" all="None" options={fields.short} value={settings.dateFields} onChange={(v) => set({ dateFields: v })} />
          <FormControl>
            <FormControl.Label>Write dates as</FormControl.Label>
            <Select value={standards.dateFormat} onChange={(e) => setStandards({ dateFormat: e.target.value as DateFormat })}>
              <Select.Option value="iso">2026-03-05</Select.Option>
              <Select.Option value="us">March 5, 2026</Select.Option>
              <Select.Option value="eu">5 March 2026</Select.Option>
            </Select>
          </FormControl>
          <FormControl>
            <FormControl.Label>03/05/2026 means</FormControl.Label>
            <Select value={standards.dateOrder} onChange={(e) => setStandards({ dateOrder: e.target.value as DateOrder })}>
              <Select.Option value="ask">Unclear, leave it alone</Select.Option>
              <Select.Option value="mdy">March 5</Select.Option>
              <Select.Option value="dmy">3 May</Select.Option>
            </Select>
          </FormControl>
        </div>
      </section>

      <section className="sw-section">
        <Subheading as="h2">Panel beside entries</Subheading>
        <Paragraph>A small panel that starts a search from an entry and can undo the last bulk change to it.</Paragraph>
        <Checkbox isChecked={withPanel.length > 0 && sidebarIn.length === withPanel.length} isIndeterminate={sidebarIn.length > 0 && sidebarIn.length < withPanel.length} onChange={() => setSidebarIn(sidebarIn.length === withPanel.length ? [] : withPanel.map((t) => t.id))}>
          Show it for every content type
        </Checkbox>
        <div style={{ marginTop: 16 }}>
          <Picker label="Or choose content types" all="None" options={withPanel} value={sidebarIn} onChange={setSidebarIn} />
        </div>
      </section>
    </div>
  );
}

function TermEditor({ title, rows, onChange, addLabel, example, help }: { title: string; rows: TermRow[]; onChange: (r: TermRow[]) => void; addLabel: string; example: [string, string]; help: string }) {
  const edit = (key: number, patch: Partial<TermRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <FormControl as="fieldset" style={{ border: 0, padding: 0, margin: '0 0 24px' }}>
      <FormControl.Label as="legend">{title}</FormControl.Label>
      {rows.map((r) => (
        <div key={r.key} className="sw-terms">
          <TextInput aria-label={`${title}: approved form`} placeholder={`Approved, such as ${example[0]}`} value={r.approved} onChange={(e) => edit(r.key, { approved: e.target.value })} />
          <TextInput aria-label={`${title}: also written as`} placeholder={`Also written as, such as ${example[1]}`} value={r.variants} onChange={(e) => edit(r.key, { variants: e.target.value })} />
          <IconButton aria-label={`Remove ${r.approved || 'this row'}`} icon={<TrashSimpleIcon />} onClick={() => onChange(rows.filter((x) => x.key !== r.key))} />
        </div>
      ))}
      <Button size="small" onClick={() => onChange([...rows, { key: nextKey++, approved: '', variants: '' }])}>{addLabel}</Button>
      <FormControl.HelpText>{help}</FormControl.HelpText>
    </FormControl>
  );
}
