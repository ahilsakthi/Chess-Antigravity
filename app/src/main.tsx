import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import './styles.css';
import { App } from './App';
import { createDemoServices } from './ui/demoServices';
import type { AppServices } from './ui/services';

// The integrator replaces the demo services with the real ones (window.__GF_SERVICES__ or by editing this line).
const services: AppServices = (globalThis as { __GF_SERVICES__?: AppServices }).__GF_SERVICES__ ?? createDemoServices();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App services={services} />
  </StrictMode>,
);
