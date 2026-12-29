import type { SidebarAppSDK } from '@contentful/app-sdk';
import { Button, FormControl, Note, Paragraph, Text, TextInput } from '@contentful/f36-components';
import type { FormEvent } from 'react';
import { useEffect, useMemo, useState } from 'react';
import type { EntryData, Run } from '../engine';
import { searchEntry, undoRun } from '../engine';
import { messageOf, plural, useServices } from './services';

/** How many recent runs to check for this entry. Each one is a request, so this stays small. */
const RECENT = 5;

const canUndoHere = (run: Run, id: string) => ['saved', 'published'].includes(run.outcomes[id]?.status);

export function SidebarScreen({ sdk }: { sdk: SidebarAppSDK }) {
  const { typeById, history, controls } = useServices();
  const [find, setFind] = useState('');
  const [last, setLast] = useState<Run | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const entryId = sdk.ids.entry;
  const type = typeById.get(sdk.ids.contentType);

  useEffect(() => {
    sdk.window.startAutoResizer();
    return () => sdk.window.stopAutoResizer();
  }, [sdk]);

  useEffect(() => {
    let closed = false;
    void (async () => {
      const recent = (await history.list()).filter((r) => r.state !== 'undone').slice(0, RECENT);
      for (const r of recent) {
        const run = await history.get(r.id);
        if (closed) return;
        if (canUndoHere(run, entryId)) return setLast(run);
      }
    })().catch(() => undefined);
    return () => {
      closed = true;
    };
  }, [history, entryId]);

  const count = useMemo(() => {
    if (!type || !find.trim()) return null;
    const fields: EntryData['fields'] = {};
    for (const [id, field] of Object.entries(sdk.entry.fields)) {
      fields[id] = Object.fromEntries(field.locales.map((l) => [l, field.getValue(l)]).filter(([, v]) => v !== undefined));
    }
    const entry: EntryData = { sys: { id: entryId, version: 1, contentType: { sys: { id: type.id } } }, fields };
    // The replacement only has to differ from the words, in page addresses too, so that each match is counted.
    const query = { find, replace: `${find}x`, matchCase: false, wholeWord: true, keepCase: false };
    return searchEntry(entry, type, { queries: [query], scope: {}, includeSlugs: true, defaultLocale: sdk.locales.default })?.changes.length ?? 0;
  }, [sdk, type, find, entryId]);

  const open = (e: FormEvent) => {
    e.preventDefault();
    const path = find.trim() ? `/?find=${encodeURIComponent(find)}` : '/';
    void sdk.navigator.openCurrentAppPage({ path });
  };
  const undo = async () => {
    if (!last) return;
    setBusy(true);
    try {
      const run = await undoRun(last, controls, [entryId]);
      const { status, reason } = run.outcomes[entryId];
      const ok = status === 'undone';
      setMessage({ ok, text: ok ? 'The old words are back. Publish the entry when you’re ready.' : (reason ?? 'Nothing was changed.') });
      if (ok || status === 'kept') setLast(null);
    } catch (e) {
      setMessage({ ok: false, text: messageOf(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sw-side">
      <form onSubmit={open}>
        <FormControl marginBottom="spacingS">
          <FormControl.Label>Find in every entry</FormControl.Label>
          <TextInput value={find} onChange={(e) => setFind(e.target.value)} placeholder="Words to replace" autoComplete="off" />
          {count !== null && <FormControl.HelpText>{count ? `Found ${plural(count, 'time')} in this entry.` : 'Not in this entry.'}</FormControl.HelpText>}
        </FormControl>
        <Button type="submit" isFullWidth>Open search and replace</Button>
      </form>
      {last && (
        <div className="sw-gap">
          <Paragraph marginBottom="spacingXs">
            <Text fontWeight="fontWeightDemiBold">Last bulk change:</Text> {last.title}, {new Date(last.startedAt).toLocaleDateString()}
          </Paragraph>
          <Button size="small" isLoading={busy} onClick={() => void undo()}>Undo it in this entry</Button>
        </div>
      )}
      {message && <Note variant={message.ok ? 'positive' : 'warning'} className="sw-gap">{message.text}</Note>}
    </div>
  );
}
