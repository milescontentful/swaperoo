import { Button, ButtonGroup, GlobalStyles, Note, Switch } from '@contentful/f36-components';
import { useMemo, useState } from 'react';
import { ensureRunType } from '../contentful/history';
import { App } from '../ui/App';
import { sampleSpace } from './sample';

const PLACES = [
  { id: 'page', name: 'Full page' },
  { id: 'entry-sidebar', name: 'Panel beside an entry' },
  { id: 'app-config', name: 'Settings' },
];

const fake = sampleSpace();
void ensureRunType(fake.cma as never);

/** `npm run demo`: the real screens on made-up content, with nothing connected to Contentful. */
export function Demo() {
  const [place, setPlace] = useState(PLACES[0].id);
  const [mayPublish, setMayPublish] = useState(true);
  const [visit, setVisit] = useState({ path: '/', n: 0 });
  const [notice, setNotice] = useState<string | null>(null);

  const sdk = useMemo(() => {
    fake.mayPublish = mayPublish;
    const s = fake.sdk(place, { entryId: place === 'entry-sidebar' ? 'a1' : undefined, path: visit.path });
    s.navigator.openCurrentAppPage = async (o) => {
      setVisit((v) => ({ path: o?.path ?? '/', n: v.n + 1 }));
      setPlace('page');
      return { navigated: true, path: '' };
    };
    s.navigator.openAppConfig = async () => setPlace('app-config');
    s.navigator.openEntry = (async (id: string) => setNotice(`In Contentful, this opens the entry “${id}”.`)) as never;
    s.notifier.error = setNotice;
    return s;
  }, [place, mayPublish, visit]);

  const go = (id: string) => {
    setVisit((v) => ({ path: '/', n: v.n + 1 }));
    setNotice(null);
    setPlace(id);
  };
  return (
    <>
      <GlobalStyles />
      <div className="sw-between" style={{ padding: '12px 32px', background: '#f7f9fa', borderBottom: '1px solid #cfd9e0' }}>
        <ButtonGroup variant="spaced" spacing="spacingXs">
          {PLACES.map((p) => (
            <Button key={p.id} size="small" variant={p.id === place ? 'primary' : 'secondary'} onClick={() => go(p.id)}>{p.name}</Button>
          ))}
        </ButtonGroup>
        <Switch isChecked={mayPublish} onChange={() => setMayPublish(!mayPublish)}>My role can publish</Switch>
        {place === 'app-config' && (
          <Button size="small" variant="positive" onClick={() => void fake.pressSave().then((ok) => ok && setNotice('Settings saved.'))}>Save</Button>
        )}
      </div>
      {notice && <Note withCloseButton onClose={() => setNotice(null)} style={{ margin: '12px 32px' }}>{notice}</Note>}
      <div style={place === 'entry-sidebar' ? { width: 320, margin: 32 } : undefined}>
        <App key={`${place}-${visit.n}-${mayPublish}`} sdk={sdk} />
      </div>
    </>
  );
}
