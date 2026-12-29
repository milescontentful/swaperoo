import { Button, Checkbox, FormControl, TextInput } from '@contentful/f36-components';
import type { FormEvent } from 'react';
import { useState } from 'react';
import type { Scope } from '../engine';
import { searchEntry } from '../engine';
import { ScopeFields } from './ScopeFields';
import { useServices } from './services';
import type { Job } from './Workflow';
import { Workflow } from './Workflow';

export function SearchTab({ initialFind, onBusy }: { initialFind: string; onBusy: (b: boolean) => void }) {
  const { sdk, types, settings } = useServices();
  const [find, setFind] = useState(initialFind);
  const [replace, setReplace] = useState('');
  const [options, setOptions] = useState({ wholeWord: true, matchCase: false, keepCase: true });
  const [scope, setScope] = useState<Scope>({});
  const [job, setJob] = useState<Job | null>(null);

  const isSame = Boolean(find.trim()) && find === replace;
  const search = (e: FormEvent) => {
    e.preventDefault();
    if (!find.trim() || isSame) return;
    const query = { find, replace, ...options };
    const full: Scope = { ...scope, excludedFields: settings.excludedFields };
    setJob({
      kind: 'replace',
      title: replace ? `“${find}” to “${replace}”` : `Remove “${find}”`,
      ruleIds: [],
      contentTypes: scope.contentTypes?.length ? scope.contentTypes : types.map((t) => t.id),
      note: replace ? undefined : '“Replace with” is empty, so the ticked words will be removed.',
      find: (entry, type) =>
        searchEntry(entry, type, { query, scope: full, includeSlugs: settings.allowSlugs, defaultLocale: sdk.locales.default }),
    });
  };
  const toggle = (key: keyof typeof options) => setOptions((o) => ({ ...o, [key]: !o[key] }));

  return (
    <Workflow job={job} onBusy={onBusy} onReset={() => setJob(null)}>
      <form onSubmit={search}>
        <div className="sw-two">
          <FormControl isRequired isInvalid={isSame}>
            <FormControl.Label>Find</FormControl.Label>
            <TextInput value={find} onChange={(e) => setFind(e.target.value)} autoComplete="off" spellCheck={false} placeholder="Starter Plan" />
            {isSame && <FormControl.ValidationMessage>The new words are the same as the old ones.</FormControl.ValidationMessage>}
          </FormControl>
          <FormControl>
            <FormControl.Label>Replace with</FormControl.Label>
            <TextInput value={replace} onChange={(e) => setReplace(e.target.value)} autoComplete="off" spellCheck={false} placeholder="Everyday Plan" />
          </FormControl>
        </div>
        <div className="sw-actions" style={{ gap: '12px 24px', marginBottom: 24 }}>
          <Checkbox isChecked={options.wholeWord} onChange={() => toggle('wholeWord')}>Whole words only</Checkbox>
          <Checkbox isChecked={options.matchCase} onChange={() => toggle('matchCase')}>Match capitals exactly</Checkbox>
          <Checkbox isChecked={options.keepCase} onChange={() => toggle('keepCase')}>Copy the original’s capitals</Checkbox>
        </div>
        <ScopeFields scope={scope} onChange={setScope} />
        <Button type="submit" variant="primary" isDisabled={!find.trim() || isSame}>Find matches</Button>
      </form>
    </Workflow>
  );
}
