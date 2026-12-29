import { Button, Checkbox, FormControl, IconButton, Note, Text, Textarea, TextInput } from '@contentful/f36-components';
import { TrashSimpleIcon } from '@contentful/f36-icons';
import type { FormEvent } from 'react';
import { useState } from 'react';
import type { RunSummary, Scope } from '../engine';
import { searchEntry } from '../engine';
import type { Pair } from './pairs';
import { MAX_PAIRS, pairProblem, pairsTitle, readPairs } from './pairs';
import { DROPPED, refitScope, ScopeFields } from './ScopeFields';
import { plural, useServices } from './services';
import type { Job } from './Workflow';
import { Workflow } from './Workflow';

type Row = Pair & { key: number };
let nextKey = 0;
const toRow = (p: Pair): Row => ({ ...p, key: nextKey++ });
const EMPTY: Pair = { find: '', replace: '' };

export function SearchTab({ initialFind, again, isOpen, onBusy }: { initialFind: string; again?: RunSummary; isOpen: boolean; onBusy: (b: boolean) => void }) {
  const { sdk, types, settings } = useServices();
  const [start] = useState(() => {
    const queries = again?.setup?.queries ?? [again?.setup?.query ?? []].flat();
    const { wholeWord = true, matchCase = false, keepCase = true } = queries[0] ?? {};
    return {
      rows: (queries.length ? queries : [{ find: initialFind, replace: '' }]).map(({ find, replace }) => toRow({ find, replace })),
      options: { wholeWord, matchCase, keepCase },
      ...refitScope(again?.setup?.scope ?? {}, types, settings.excludedFields, sdk.locales.available),
    };
  });
  const [rows, setRows] = useState(start.rows);
  const [options, setOptions] = useState(start.options);
  const [scope, setScope] = useState<Scope>(start.scope);
  const [job, setJob] = useState<Job | null>(null);
  const [pasted, setPasted] = useState<string | null>(null);
  const [pasteNote, setPasteNote] = useState<string | null>(null);

  const problem = pairProblem(rows, options.matchCase);
  const pairs = rows.filter((r) => r.find.trim()).map(({ find, replace }) => ({ find, replace }));
  const canSearch = pairs.length > 0 && !problem;

  const search = (e: FormEvent) => {
    e.preventDefault();
    if (!canSearch) return;
    const queries = pairs.map((p) => ({ ...p, ...options }));
    const full: Scope = { ...scope, excludedFields: settings.excludedFields };
    const removed = pairs.filter((p) => !p.replace);
    setJob({
      kind: 'replace',
      title: pairsTitle(pairs),
      ruleIds: [],
      setup: { queries, scope },
      contentTypes: scope.contentTypes?.length ? scope.contentTypes : types.map((t) => t.id),
      note: removed.length ? `“Replace with” is empty for ${removed.map((p) => `“${p.find}”`).join(', ')}, so nothing is ticked yet. Use this as a list of where the words are, or tick the ones to remove.` : undefined,
      find: (entry, type) =>
        searchEntry(entry, type, { queries, scope: full, includeSlugs: settings.allowSlugs, defaultLocale: sdk.locales.default }),
    });
  };
  const edit = (key: number, patch: Partial<Pair>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const toggle = (key: keyof typeof options) => setOptions((o) => ({ ...o, [key]: !o[key] }));
  const addPasted = () => {
    const { pairs: more, skipped } = readPairs(pasted ?? '');
    const filled = rows.filter((r) => r.find.trim() || r.replace.trim());
    const room = MAX_PAIRS - filled.length;
    const notes = [
      more.length ? `Added ${plural(Math.min(more.length, room), 'replacement')}.` : 'No replacements were found in that text.',
      skipped ? `${plural(skipped, 'line')} didn’t have two sides and ${skipped === 1 ? 'was' : 'were'} left out.` : '',
      more.length > room ? `Only ${MAX_PAIRS} fit in one run.` : '',
    ];
    setPasteNote(notes.filter(Boolean).join(' '));
    if (!more.length) return;
    setRows([...filled, ...more.slice(0, room).map(toRow)]);
    setPasted(null);
  };

  return (
    <Workflow job={job} isOpen={isOpen} onBusy={onBusy} onReset={() => setJob(null)}>
      <form onSubmit={search}>
        {rows.map((r, i) => (
          <div key={r.key} className={rows.length > 1 ? 'sw-pair' : 'sw-two'}>
            <FormControl isRequired={i === 0} marginBottom={rows.length > 1 ? 'spacingS' : 'spacingL'}>
              {i === 0 && <FormControl.Label>Find</FormControl.Label>}
              <TextInput aria-label={i ? `Find, row ${i + 1}` : undefined} value={r.find} onChange={(e) => edit(r.key, { find: e.target.value })} autoComplete="off" spellCheck={false} placeholder={i ? undefined : 'Starter Plan'} />
            </FormControl>
            <FormControl marginBottom={rows.length > 1 ? 'spacingS' : 'spacingL'}>
              {i === 0 && <FormControl.Label>Replace with</FormControl.Label>}
              <TextInput aria-label={i ? `Replace with, row ${i + 1}` : undefined} value={r.replace} onChange={(e) => edit(r.key, { replace: e.target.value })} autoComplete="off" spellCheck={false} placeholder={i ? undefined : 'Everyday Plan'} />
            </FormControl>
            {rows.length > 1 && (
              <IconButton aria-label={`Remove row ${i + 1}`} icon={<TrashSimpleIcon />} onClick={() => setRows(rows.filter((x) => x.key !== r.key))} />
            )}
          </div>
        ))}
        {rows.length === 1 && <Text as="p" fontColor="gray600" marginBottom="spacingM">Leave “Replace with” empty to only see where the words are used.</Text>}
        {problem && <Note variant="warning" className="sw-gap">{problem}</Note>}
        <div className="sw-actions" style={{ marginBottom: 24 }}>
          <Button size="small" isDisabled={rows.length >= MAX_PAIRS} onClick={() => setRows([...rows, toRow(EMPTY)])}>Add another</Button>
          <Button size="small" variant="transparent" onClick={() => { setPasted(pasted === null ? '' : null); setPasteNote(null); }}>Paste a list</Button>
        </div>
        {pasted !== null && (
          <div className="sw-gap">
            <FormControl marginBottom="spacingS">
              <FormControl.Label>Your list</FormControl.Label>
              <Textarea value={pasted} onChange={(e) => setPasted(e.target.value)} rows={5} placeholder={'Starter Plan → Everyday Plan\nFamily Plan → Household Plan'} />
              <FormControl.HelpText>Copy two columns from a spreadsheet, or write one replacement a line with an arrow (→ or -&gt;) in between.</FormControl.HelpText>
            </FormControl>
            <Button size="small" isDisabled={!pasted.trim()} onClick={addPasted}>Add these</Button>
          </div>
        )}
        {pasteNote && <Note className="sw-gap">{pasteNote}</Note>}
        <div className="sw-actions" style={{ gap: '12px 24px', marginBottom: 24 }}>
          <Checkbox isChecked={options.wholeWord} onChange={() => toggle('wholeWord')}>Whole words only</Checkbox>
          <Checkbox isChecked={options.matchCase} onChange={() => toggle('matchCase')}>Match capitals exactly</Checkbox>
          <Checkbox isChecked={options.keepCase} onChange={() => toggle('keepCase')}>Copy the original’s capitals</Checkbox>
        </div>
        {start.dropped && <Note variant="warning" className="sw-gap">{DROPPED}</Note>}
        <ScopeFields scope={scope} onChange={setScope} />
        <Button type="submit" variant="primary" isDisabled={!canSearch}>Find matches</Button>
      </form>
    </Workflow>
  );
}
