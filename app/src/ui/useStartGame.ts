import { useState } from 'react';
import { useServices } from './ServicesContext';
import { useNav } from './stores';
import { errorText } from './hooks';
import type { CreateGameOptions } from './services';

/** Starts a game from any screen, then switches to the Play tab where the live board takes over. */
export function useStartGame() {
  const s = useServices();
  const go = useNav((n) => n.go);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const start = async (opts: CreateGameOptions) => {
    setBusy(true);
    setError(null);
    try { await s.gameService.createGame(opts); go('play'); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  return { start, error, busy };
}
