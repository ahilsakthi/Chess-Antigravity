import { createContext, useContext, type ReactNode } from 'react';
import type { AppServices } from './services';

const ServicesCtx = createContext<AppServices | null>(null);

export function ServicesProvider({ services, children }: { services: AppServices; children: ReactNode }) {
  return <ServicesCtx.Provider value={services}>{children}</ServicesCtx.Provider>;
}

export function useServices(): AppServices {
  const s = useContext(ServicesCtx);
  if (!s) throw new Error('useServices must be used inside <ServicesProvider>');
  return s;
}
