import type { PageAppSDK } from '@contentful/app-sdk';
import { Heading, Note, Tabs } from '@contentful/f36-components';
import { useState } from 'react';
import type { RunSummary } from '../engine';
import { CleanTab } from './CleanTab';
import { HistoryTab } from './HistoryTab';
import { SearchTab } from './SearchTab';
import { useServices } from './services';

/** The sidebar opens this page with the words to look for in the address. */
export function findFromPath(path: unknown): string {
  if (typeof path !== 'string') return '';
  return new URLSearchParams(path.split('?')[1] ?? '').get('find') ?? '';
}

const TABS = [
  { id: 'search', name: 'Search and replace' },
  { id: 'clean', name: 'Clean up' },
  { id: 'history', name: 'Past runs' },
];

export function PageScreen({ sdk }: { sdk: PageAppSDK }) {
  const { types } = useServices();
  const [tab, setTab] = useState('search');
  const [again, setAgain] = useState<RunSummary | undefined>();
  const [busy, setBusy] = useState(false);
  /** Fills in the form with an earlier run's choices. Nothing starts until the person asks. */
  const startFrom = (run: RunSummary) => {
    setAgain(run);
    setTab(run.kind === 'clean' ? 'clean' : 'search');
  };
  // Going to a tab by hand starts with an empty form.
  const openTab = (id: string) => {
    setAgain(undefined);
    setTab(id);
  };
  return (
    <main className="sw-page">
      <Heading as="h1" fontSize="fontSizeXl" lineHeight="lineHeightXl">Swaperoo</Heading>
      {!types.length && <Note className="sw-gap">There are no content types here that Swaperoo may change. An admin can check this in Settings.</Note>}
      <Tabs currentTab={tab} onTabChange={openTab}>
        <Tabs.List variant="horizontal-divider">
          {TABS.map((t) => (
            // Leaving a tab stops its work, so the others wait until a run ends.
            <Tabs.Tab key={t.id} panelId={t.id} isDisabled={busy && t.id !== tab}>{t.name}</Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel id="search" className="sw-panel">
          <SearchTab again={again} initialFind={findFromPath(sdk.parameters.invocation?.path)} onBusy={setBusy} />
        </Tabs.Panel>
        <Tabs.Panel id="clean" className="sw-panel"><CleanTab again={again} onBusy={setBusy} /></Tabs.Panel>
        <Tabs.Panel id="history" className="sw-panel"><HistoryTab onAgain={startFrom} onBusy={setBusy} /></Tabs.Panel>
      </Tabs>
    </main>
  );
}
