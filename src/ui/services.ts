import type { KnownAppSDK } from '@contentful/app-sdk';
import { createContext, useContext } from 'react';
import type { ContentTypeDef, RunControls } from '../engine';
import { toGatewayError } from '../contentful/errors';
import { BrowserHistory, History, SpaceHistory } from '../contentful/history';
import type { Settings } from '../contentful/settings';
import { readSettings } from '../contentful/settings';
import { isMedia, plainId, Space } from '../contentful/space';

export interface Services {
  sdk: KnownAppSDK;
  space: Space;
  history: History;
  settings: Settings;
  /** Content types an admin hasn't protected. */
  types: ContentTypeDef[];
  typeById: Map<string, ContentTypeDef>;
  controls: Pick<RunControls, 'gateway' | 'store'>;
}

export async function loadServices(sdk: KnownAppSDK): Promise<Services> {
  const settings = readSettings(sdk.parameters.installation);
  const space = new Space(sdk, sdk.cma);
  const types = (await space.contentTypes()).filter((t) => !settings.excludedContentTypes.includes(t.id));
  const shared = settings.historyIn === 'space' ? new SpaceHistory(sdk.cma, space.queue, sdk.locales.default) : null;
  const history = new History(shared, new BrowserHistory(`${sdk.ids.space}/${sdk.ids.environmentAlias ?? sdk.ids.environment}`));
  return {
    sdk,
    space,
    history,
    settings,
    types,
    typeById: new Map(types.map((t) => [t.id, t])),
    controls: { gateway: space, store: history },
  };
}

const Context = createContext<Services | null>(null);
export const ServicesProvider = Context.Provider;

export function useServices(): Services {
  const services = useContext(Context);
  if (!services) throw new Error('Services are not loaded yet.');
  return services;
}

/** Opens an entry or a media file on top of the app, so the person keeps their place. */
export const openItem = (sdk: KnownAppSDK, id: string) =>
  void (isMedia(id) ? sdk.navigator.openAsset(plainId(id), { slideIn: true }) : sdk.navigator.openEntry(id, { slideIn: true }));

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
/** Contentful's web app sends errors as plain objects, so they need reading first. */
export const messageOf = (e: unknown) => toGatewayError(e).message;
export const newRunId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
