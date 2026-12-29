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
  /** Tabs seen so far stay in place, so a search and its ticks survive a look at another tab. */
  const [seen, setSeen] = useState(['search']);
  /** A new number gives the tab a fresh form. */
  const [fresh, setFresh] = useState({ search: 0, clean: 0 });
  const [busy, setBusy] = useState(false);
  /** Fills in the form with an earlier run's choices. Nothing starts until the person asks. */
  const startFrom = (run: RunSummary) => {
    const id = run.kind === 'clean' ? 'clean' : 'search';
    setAgain(run);
    setFresh((f) => ({ ...f, [id]: f[id] + 1 }));
    openTab(id);
  };
  const openTab = (id: string) => {
    setSeen((s) => (s.includes(id) ? s : [...s, id]));
    setTab(id);
  };
  // Forma 36 passes this on to the panel, though its types leave it out.
  const hideUnless = (id: string) => ({ hidden: tab !== id });
  const forTab = (kind: RunSummary['kind']) => (again?.kind === kind ? again : undefined);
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
        <Tabs.Panel id="search" className="sw-panel" forceMount {...hideUnless('search')}>
          <SearchTab key={fresh.search} isOpen={tab === 'search'} again={forTab('replace')} initialFind={findFromPath(sdk.parameters.invocation?.path)} onBusy={setBusy} />
        </Tabs.Panel>
        <Tabs.Panel id="clean" className="sw-panel" forceMount {...hideUnless('clean')}>
          {seen.includes('clean') && <CleanTab key={fresh.clean} isOpen={tab === 'clean'} again={forTab('clean')} onBusy={setBusy} />}
        </Tabs.Panel>
        <Tabs.Panel id="history" className="sw-panel"><HistoryTab onAgain={startFrom} onBusy={setBusy} /></Tabs.Panel>
      </Tabs>
    </main>
  );
}
