// Lichess bot sparring (FR-LICH-09): challenge a Lichess BOT account and play it through the Board API.
// Tournament rules: no hints, no evaluation, no take-backs; every in-app analysis entry point is locked while it runs.
import { useEffect, useState } from 'react';
import type { Color } from '../../shared/types';
import { turnOf } from '../../ui/chess';
import { errorText, useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import type { BotGameView } from '../../ui/services';
import { IronChessboard } from '../../components/board/IronChessboard';
import { Card, ConfirmButton, ErrorNote } from '../../components/common/ui';

const fmt = (ms: number) => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

export function BotSparringCard({ onStarted }: { onStarted(v: BotGameView): void }) {
  const s = useServices();
  const av = useAsync(() => s.lichess.bot.availability(), []);
  const [bot, setBot] = useState('maia1');
  const [minutes, setMinutes] = useState(10);
  const [inc, setInc] = useState(5);
  const [color, setColor] = useState<Color | 'RANDOM'>('RANDOM');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ok = av.data?.available ?? false;
  return (
    <Card title="Spar a Lichess bot">
      <p className="small">Play a Lichess BOT account from your own (normal) account. Casual, unrated, no take-backs; analysis stays locked until the game ends.</p>
      {av.data && !ok && <p className="banner" role="status">{av.data.reason}</p>}
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError(null);
        try { onStarted(await s.lichess.bot.challenge({ botUsername: bot.trim(), initialSec: minutes * 60, incrementSec: inc, color })); } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
      }}>
        <label className="field">Bot username<input value={bot} onChange={(e) => setBot(e.target.value)} disabled={!ok} /></label>
        <div className="row">
          <label className="field">Minutes<input type="number" min={1} max={180} value={minutes} onChange={(e) => setMinutes(Number(e.target.value) || 1)} disabled={!ok} /></label>
          <label className="field">Increment (s)<input type="number" min={0} max={60} value={inc} onChange={(e) => setInc(Number(e.target.value) || 0)} disabled={!ok} /></label>
        </div>
        <div className="chip-row" role="radiogroup" aria-label="Bot game colour">
          {(['WHITE', 'BLACK', 'RANDOM'] as const).map((c) => (
            <button key={c} type="button" role="radio" aria-checked={color === c} className={`chip${color === c ? ' selected' : ''}`} disabled={!ok} onClick={() => setColor(c)}>
              {c === 'WHITE' ? 'White' : c === 'BLACK' ? 'Black' : 'Random'}
            </button>
          ))}
        </div>
        <button type="submit" className="btn btn-primary" disabled={!ok || busy || !bot.trim()}>{busy ? 'Challenging…' : 'Challenge bot'}</button>
      </form>
      <ErrorNote error={error ?? av.error} />
    </Card>
  );
}

export function BotGame({ initial, onExit }: { initial: BotGameView; onExit(): void }) {
  const s = useServices();
  const go = useNav((n) => n.go);
  const setLocked = useNav((n) => n.setLocked);
  const [g, setG] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resync, setResync] = useState(0);
  useEffect(() => s.lichess.bot.subscribe(setG), [s]);
  useEffect(() => { setLocked(g.ongoing); return () => setLocked(false); }, [g.ongoing, setLocked]);
  const myTurn = g.ongoing && g.playerColor !== null && turnOf(g.fen) === g.playerColor;
  const last = g.moves[g.moves.length - 1];
  const onMove = async (uci: string) => {
    setBusy(true); setError(null);
    try { setG(await s.lichess.bot.move(uci)); } catch (e) { setError(errorText(e)); setResync((n) => n + 1); } finally { setBusy(false); }
  };
  return (
    <div className="live-game">
      <div className="live-head small muted">Lichess bot game vs {g.botName} — tournament rules: no hints, no evaluation, no take-backs.</div>
      <p className="small">{g.botName}: {fmt(g.playerColor === 'WHITE' ? g.blackMs : g.whiteMs)} · You: {fmt(g.playerColor === 'BLACK' ? g.blackMs : g.whiteMs)}</p>
      <IronChessboard mode="LIVE" fen={g.fen} playerColor={g.playerColor ?? 'WHITE'} interactive={myTurn && !busy}
        lastMove={last ? [last.uci.slice(0, 2), last.uci.slice(2, 4)] : undefined} onMove={(u) => void onMove(u)} resyncKey={resync} />
      {g.message && <p className="small muted" role="status">{g.message}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {g.ongoing ? (
        <div className="row live-actions">
          <ConfirmButton label="Resign" confirmLabel="Yes, resign" prompt="Resign this bot game?" onConfirm={() => void s.lichess.bot.resign().then(setG, (e) => setError(errorText(e)))} danger />
        </div>
      ) : (
        <div className="card result" role="status" aria-label="Game result">
          <h2>Game over · {g.result}</h2>
          <p className="small muted">The game is imported and analysed like your other Lichess games.</p>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={() => go('review')}>Go to Review</button>
            <button type="button" className="btn" onClick={onExit}>Back to the Arena</button>
          </div>
        </div>
      )}
    </div>
  );
}
