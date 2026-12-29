import type { KnownAppSDK } from '@contentful/app-sdk';
import { init } from '@contentful/app-sdk';
import { GlobalStyles, Note } from '@contentful/f36-components';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './ui/ui.css';

const root = createRoot(document.getElementById('root')!);

if (import.meta.env.MODE === 'demo') {
  const { Demo } = await import('./demo/Demo');
  root.render(<StrictMode><Demo /></StrictMode>);
} else if (window.self === window.top) {
  // Opened directly, for example at localhost:3000. There is no Contentful around us to talk to.
  root.render(
    <Note title="Swaperoo is running" style={{ margin: 32, maxWidth: 640 }}>
      This app only works inside Contentful. Open it from the Apps menu of the space where you installed it. To try it
      without Contentful, run <code>npm run demo</code>.
    </Note>,
  );
} else {
  init((sdk: KnownAppSDK) => {
    root.render(
      <StrictMode>
        <GlobalStyles />
        <App sdk={sdk} />
      </StrictMode>,
    );
  });
}
