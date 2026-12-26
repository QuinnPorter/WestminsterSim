import { describe, expect, it } from 'vitest';
import { DevolvedArenaId, GameState } from '../../types/game';
import { newTestGame } from '../../test/play';
import { buildDevolvedArena, freezeArena, thawArena } from '../arena';
import { arenaPolledParties, updatePolling } from '../polling';
import { runElection } from '../election';
import { isoToDay } from '../clock';
import { Rng } from '../rng';

/**
 * The devolved elections are pinned. Westminster's seat model, its drifting
 * support and its regional swings live in the same files as theirs, and none of
 * it is meant to reach Holyrood, the Senedd or Stormont. Each chamber is stood up
 * on a stream of its own and fights four elections, two of them after a
 * surge (a mainstream party's, then a populist one's), so every branch of the
 * shared code is walked.
 *
 * Captured on the tree before the Westminster election rework (`f31c699`).
 */
const PINNED: Record<string, string> = {
  'scotland/2016-06-01': 'fb82f766',
  'scotland/2021-06-01': '737355d7',
  'scotland/2026-06-01': 'd3709c34',
  'wales/2016-06-01': '397b52b0',
  'wales/2021-06-01': 'b6b29e63',
  'wales/2026-06-01': 'c9643fb8',
  'ni/2016-06-01': '58e948c8',
  'ni/2021-06-01': 'a444f3c2',
  'ni/2026-06-01': 'a3784070',
};

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function fourElections(arena: DevolvedArenaId, date: string, seed: number): string {
  const g: GameState = newTestGame({ seed, era: '2019' });
  g.day = isoToDay(date);
  g.dormant.uk = freezeArena(g);
  const { snapshot } = buildDevolvedArena(g, new Rng(seed), arena, 'lab');
  thawArena(g, snapshot);
  g.player.seatId = '';
  const rng = new Rng(seed * 101);
  const out: unknown[] = [];
  for (let i = 0; i < 4; i++) {
    g.day = Math.max(g.day, g.nextElectionBy);
    updatePolling(g, rng, g.day);
    if (i === 1) g.polling.shares.con = (g.polling.shares.con ?? 0) + 0.25;
    if (i === 2) {
      const p = arenaPolledParties(g).find((x) => x === 'reform' || x === 'ukip' || x === 'brexit') ?? 'con';
      g.polling.shares[p] = (g.polling.shares[p] ?? 0) + 0.45;
    }
    const { result } = runElection(g, rng);
    g.parliamentStart = g.day;
    g.nextElectionBy = g.day + 1826;
    out.push([result.seats, Object.entries(result.voteShares).map(([p, v]) => [p, Math.round((v ?? 0) * 1e6)])]);
  }
  return fnv1a(JSON.stringify([out, rng.state]));
}

describe('devolved elections are untouched by the Westminster model', () => {
  for (const arena of ['scotland', 'wales', 'ni'] as DevolvedArenaId[]) {
    for (const date of ['2016-06-01', '2021-06-01', '2026-06-01']) {
      const key = `${arena}/${date}`;
      it(key, () => {
        const h = fourElections(arena, date, 7);
        expect(h, `${key} is ${h}`).toBe(PINNED[key]);
      });
    }
  }
});
