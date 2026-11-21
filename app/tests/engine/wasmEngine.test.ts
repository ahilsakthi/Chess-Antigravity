import { createWasmEngine, wasmEngineFactory, type WorkerLike } from '../../src/engine/wasmEngine';
import type { EngineAnalysis } from '../../src/engine/uciEngine';

class FakeWorker implements WorkerLike {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  sent: string[] = [];
  terminated = false;
  crashOnGo = false;
  private emit(...lines: string[]) { setTimeout(() => this.onmessage?.({ data: lines.join('\n') }), 1); }
  postMessage(cmd: string) {
    this.sent.push(cmd);
    if (cmd === 'uci') this.emit('id name Stockfish 19 Fake', 'option name MultiPV type spin default 1 min 1 max 256', 'uciok');
    else if (cmd === 'isready') this.emit('readyok');
    else if (cmd.startsWith('go')) {
      if (this.crashOnGo) { setTimeout(() => this.onerror?.({ message: 'OOM' }), 1); return; }
      this.emit(
        'info depth 1 seldepth 1 multipv 1 score cp 20 nodes 20 nps 1000 pv e2e4',
        'info depth 2 seldepth 2 multipv 1 score cp 31 nodes 120 nps 1000 pv e2e4 e7e5',
        'info depth 2 seldepth 2 multipv 2 score cp 25 upperbound nodes 130 pv d2d4',
        'info depth 2 seldepth 2 multipv 2 score mate -3 nodes 150 nps 1000 pv f2f3 e7e5',
        'bestmove e2e4 ponder e7e5',
      );
    }
  }
  terminate() { this.terminated = true; }
}

describe('createWasmEngine (fake worker)', () => {
  it('speaks UCI over postMessage and parses analysis', async () => {
    const w = new FakeWorker();
    const e = await wasmEngineFactory(() => w)();
    expect(e.impl).toBe('STOCKFISH_WASM');
    await e.setOption('Hash', 32);
    const r = (await e.analyse('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { depth: 2, multiPv: 2 })) as EngineAnalysis;
    expect(w.sent).toContain('setoption name Hash value 32');
    expect(w.sent).toContain('setoption name MultiPV value 2');
    expect(w.sent).toContain('go depth 2');
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0]).toMatchObject({ moves: ['e2e4', 'e7e5'], cp: 31, depth: 2, multipv: 1 });
    expect(r.lines[1]).toMatchObject({ cp: null, mate: -3 }); // bound line skipped
    expect(r.bestMove).toBe('e2e4');
    expect(r.nodes).toBe(150);
    expect(r.engineVersion).toBe('Stockfish 19 Fake');
    await e.quit();
    expect(w.sent[w.sent.length - 1]).toBe('quit');
    expect(w.terminated).toBe(true);
  });

  it('rejects a pending search when the worker crashes (lets the bridge fail over)', async () => {
    const w = new FakeWorker();
    const e = createWasmEngine(() => w);
    await e.init();
    w.crashOnGo = true;
    await expect(e.analyse('8/8/8/4k3/8/8/8/4K3 w - - 0 1', { depth: 3 })).rejects.toThrow(/OOM/);
    await expect(e.analyse('8/8/8/4k3/8/8/8/4K3 w - - 0 1', { depth: 3 })).rejects.toThrow();
  });
});
