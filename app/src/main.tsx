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

// Services: injected (window.__GF_SERVICES__, tests/Playwright) > real on-device services inside the Android app >
// in-memory demo services in a plain browser.
async function resolveServices(): Promise<AppServices> {
  const injected = (globalThis as { __GF_SERVICES__?: AppServices }).__GF_SERVICES__;
  if (injected) return injected;
  if (Capacitor.isNativePlatform()) {
    const { createNativeServices } = await import('./integration/nativeBootstrap');
    return (await createNativeServices()).services;
  }
  return createDemoServices();
}

const root = createRoot(document.getElementById('root')!);
resolveServices().then(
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
