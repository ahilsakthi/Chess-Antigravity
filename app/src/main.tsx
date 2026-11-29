import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import './styles.css';
import { App } from './App';
import { createDemoServices } from './ui/demoServices';
import type { AppServices } from './ui/services';
import { resolveServices } from './integration/resolveServices';

// Services: see integration/resolveServices.ts (native builds ignore an injected window.__GF_SERVICES__, L-3).
const getServices = (): Promise<AppServices> => resolveServices({
  native: Capacitor.isNativePlatform(),
  injected: (globalThis as { __GF_SERVICES__?: AppServices }).__GF_SERVICES__,
  createNative: async () => (await (await import('./integration/nativeBootstrap')).createNativeServices()).services,
  createDemo: () => createDemoServices(),
});

const root = createRoot(document.getElementById('root')!);
getServices().then(
  (services) => root.render(
    <StrictMode>
      <App services={services} />
    </StrictMode>,
  ),
  (e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    root.render(<div role="alert" style={{ padding: 16 }}>Grandmaster Forge could not start: {msg}</div>);
  },
);
