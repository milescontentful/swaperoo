import type { PageAppSDK } from '@contentful/app-sdk';
import { Heading, Note, Tabs } from '@contentful/f36-components';
import { useState } from 'react';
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
  const [busy, setBusy] = useState(false);
  return (
    <main className="sw-page">
      <Heading as="h1" fontSize="fontSizeXl" lineHeight="lineHeightXl">Swaperoo</Heading>
      {!types.length && <Note className="sw-gap">There are no content types here that Swaperoo may change. An admin can check this in Settings.</Note>}
      <Tabs currentTab={tab} onTabChange={setTab}>
        <Tabs.List variant="horizontal-divider">
          {TABS.map((t) => (
            // Leaving a tab stops its work, so the others wait until a run ends.
            <Tabs.Tab key={t.id} panelId={t.id} isDisabled={busy && t.id !== tab}>{t.name}</Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel id="search" className="sw-panel">
          <SearchTab initialFind={findFromPath(sdk.parameters.invocation?.path)} onBusy={setBusy} />
        </Tabs.Panel>
        <Tabs.Panel id="clean" className="sw-panel"><CleanTab onBusy={setBusy} /></Tabs.Panel>
        <Tabs.Panel id="history" className="sw-panel"><HistoryTab /></Tabs.Panel>
      </Tabs>
    </main>
  );
}
