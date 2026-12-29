import type { ConfigAppSDK, KnownAppSDK, PageAppSDK, SidebarAppSDK } from '@contentful/app-sdk';
import { locations } from '@contentful/app-sdk';
import { Flex, Note, Spinner, Text } from '@contentful/f36-components';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { ConfigScreen } from './ConfigScreen';
import { PageScreen } from './PageScreen';
import { SidebarScreen } from './SidebarScreen';
import type { Services } from './services';
import { loadServices, messageOf, ServicesProvider } from './services';

export function App({ sdk }: { sdk: KnownAppSDK }) {
  if (sdk.location.is(locations.LOCATION_APP_CONFIG)) return <ConfigScreen sdk={sdk as ConfigAppSDK} />;
  if (sdk.location.is(locations.LOCATION_ENTRY_SIDEBAR)) {
    return (
      <WithServices sdk={sdk}>
        <SidebarScreen sdk={sdk as SidebarAppSDK} />
      </WithServices>
    );
  }
  if (sdk.location.is(locations.LOCATION_PAGE)) {
    return (
      <WithServices sdk={sdk}>
        <PageScreen sdk={sdk as PageAppSDK} />
      </WithServices>
    );
  }
  return <Note>Swaperoo doesn’t have anything to show here. Open it from the Apps menu.</Note>;
}

function WithServices({ sdk, children }: { sdk: KnownAppSDK; children: ReactNode }) {
  const [services, setServices] = useState<Services | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadServices(sdk).then(setServices, (e) => setError(messageOf(e)));
  }, [sdk]);

  if (error) return <Note variant="negative" title="Swaperoo couldn’t load" className="sw-gap">{error}</Note>;
  if (!services) {
    return (
      <Flex alignItems="center" gap="spacingS" padding="spacingL">
        <Spinner />
        <Text>Loading…</Text>
      </Flex>
    );
  }
  return <ServicesProvider value={services}>{children}</ServicesProvider>;
}
