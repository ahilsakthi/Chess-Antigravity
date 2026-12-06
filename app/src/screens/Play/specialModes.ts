// Specialist game modes (reached from Train > Special games). Plain names; the internal mode / profile names are unchanged.
import type { EngineProfile, GameMode } from '../../shared/types';

export type SpecialId = 'COACHING' | 'BOA' | 'NIGHTMARE' | 'TORTURE' | 'SWINDLE' | 'CONVERSION' | 'FATIGUE';

export interface SpecialMode { id: SpecialId; name: string; desc: string; mode: GameMode; profile?: EngineProfile; banded?: 'TORTURE' | 'SWINDLE' | 'CONVERSION'; classical?: boolean }

export const SPECIAL_MODES: SpecialMode[] = [
  { id: 'COACHING', name: 'Coached game', desc: 'The coach steps in after each slip.', mode: 'COACHING' },
  { id: 'BOA', name: 'Slow squeeze', desc: 'An opponent that smothers your plans.', mode: 'SPARRING', profile: 'BOA' },
  { id: 'NIGHTMARE', name: 'Tricky opponent', desc: 'Sound moves that are hard to meet.', mode: 'SPARRING', profile: 'PRACTICAL_NIGHTMARE' },
  { id: 'TORTURE', name: 'Down material', desc: 'Start behind and fight back.', mode: 'TORTURE', banded: 'TORTURE' },
  { id: 'SWINDLE', name: 'Lost position', desc: 'Start clearly worse and make it hard to win.', mode: 'SWINDLE', banded: 'SWINDLE' },
  { id: 'CONVERSION', name: 'Winning position', desc: 'Start ahead and finish the job.', mode: 'CONVERSION', banded: 'CONVERSION' },
  { id: 'FATIGUE', name: 'Long tournament day', desc: 'A full long game, then a 20-minute sprint.', mode: 'FATIGUE', classical: true },
];
