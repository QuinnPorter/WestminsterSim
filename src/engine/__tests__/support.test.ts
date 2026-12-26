import { describe, expect, it } from 'vitest';
import { GameState, PartyId } from '../../types/game';
import { PARLIAMENTS } from '../../data/parliaments';
import { newTestGame } from '../../test/play';
import { migrateGameState } from '../../store/gameStore';
import { jumpToArena } from '../arena';
import { updatePolling } from '../polling';
import { runElection } from '../election';
import {
  LEADER_APPEAL_MAX, REALIGN_GAP_DAYS, leaderAppeal, realignAfterDefeat, stepSupport,
} from '../support';
import { Rng } from '../rng';

const YEAR = 365;
const sum = (s: Partial<Record<PartyId, number>>) => Object.values(s).reduce((a, b) => a + (b ?? 0), 0);
const step = (g: GameState, day: number) => stepSupport(g, PARLIAMENTS[g.startEra].baselineShares, g.polledParties!, day);

describe('the tide of support', () => {
  it('drifts over the years without running away, and leaves the main stream alone', () => {
    let moved = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const g = newTestGame({ seed, era: '2015' });
      const state = g.rngState;
      step(g, g.startDay + 20 * YEAR);
      const s = g.polling.support!.shares;
      expect(sum(s)).toBeCloseTo(1, 9);
      expect(g.rngState).toBe(state);
      expect(s.con!).toBeGreaterThan(0.12);
      expect(s.con!).toBeLessThan(0.55);
      if (Math.abs(s.ld! - 0.08) > 0.02) moved++;
    }
    expect(moved).toBeGreaterThan(5);
  });

  it('a third party can find its way well past where it began', () => {
    const best = Array.from({ length: 30 }, (_, seed) => {
      const g = newTestGame({ seed: seed + 1, era: '2017' });
      let top = 0;
      for (let y = 1; y <= 25; y++) {
        step(g, g.startDay + y * YEAR);
        top = Math.max(top, g.polling.support!.shares.ld!);
      }
      return top;
    });
    // the old model capped a minor party at 1.3 times its opening share
    expect(best.filter((x) => x > 0.075 * 1.5).length).toBeGreaterThan(5);
  });

  it('is the same however often it is stepped', () => {
    const a = newTestGame({ seed: 8, era: '2010' });
    const b = newTestGame({ seed: 8, era: '2010' });
    step(a, a.startDay + 3000);
    for (let d = 10; d <= 3000; d += 10) step(b, b.startDay + d);
    expect(b.polling.support).toEqual(a.polling.support);
  });
});

describe('realignments', () => {
  it('often punish the junior partner in a coalition, and headline it', () => {
    let punished = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const g = newTestGame({ seed, era: '2010' });   // the real one: Con with the Lib Dems
      expect(g.government.coalitionPartner).toBe('ld');
      step(g, g.startDay + 5 * YEAR);
      if (g.polling.support!.lastRealignment !== undefined) {
        punished++;
        expect(g.history.some((h) => h.kind === 'event' && /turn away from the Liberal Democrats/.test(h.headline))).toBe(true);
      }
    }
    expect(punished).toBeGreaterThan(12);
    expect(punished).toBeLessThan(38);
  });

  it('can follow a long government out of office, but not a short one, and are years apart', () => {
    let began = 0;
    let change = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const g = newTestGame({ seed, era: '2019' });
      realignAfterDefeat(g, 'con', 1);
      expect(g.polling.support!.realignment).toBeUndefined();
      realignAfterDefeat(g, 'con', 4);
      const r = g.polling.support!.realignment;
      if (!r) continue;
      began++;
      expect(r.from).toBe('con');
      const before = g.polling.support!.shares.con!;
      step(g, g.day + 2 * YEAR);
      expect(g.polling.support!.realignment).toBeUndefined();
      change += g.polling.support!.shares.con! - before;
      g.day += REALIGN_GAP_DAYS - 100;
      for (let i = 0; i < 20; i++) realignAfterDefeat(g, 'con', 4);
      expect(g.polling.support!.realignment).toBeUndefined();
    }
    expect(began).toBeGreaterThan(8);
    // the drift can hide it in one career, but not on average
    expect(change / began).toBeLessThan(-0.015);
  });
});

describe('leader appeal', () => {
  it('rewards a capable, charming leader and never counts the player', () => {
    const g = newTestGame({ seed: 2, era: '2019' });
    const pm = g.characters[g.government.pmId];
    pm.competence = 85; pm.traits = ['charming', 'principled'];
    const strong = leaderAppeal(g, 'con');
    pm.competence = 35; pm.traits = ['dull', 'ruthless'];
    const weak = leaderAppeal(g, 'con');
    expect(strong).toBeGreaterThan(0.01);
    expect(strong).toBeLessThanOrEqual(LEADER_APPEAL_MAX);
    expect(weak).toBeLessThan(-0.01);
    g.government.loId = 'player';
    expect(leaderAppeal(g, 'lab')).toBe(0);
  });
});

describe('older saves', () => {
  it('are given a tide, live or dormant, with the SNP back on its feet', () => {
    for (const away of [false, true]) {
      let g = newTestGame({ seed: 6, era: '2015', region: 'scotland' });
      const { result } = runElection(g, new Rng(1));
      result.voteShares = { ...result.voteShares, snp: 0.002 };
      if (away) {
        g.player.flags._everFrontbench = true;
        jumpToArena(g, new Rng(3), 'scotland', 'lab');
      }
      const commons = () => (g.arena === 'uk' ? g.polling : g.dormant.uk!.polling);
      delete commons().support;
      g.version = 15;
      g = migrateGameState(g);
      expect(g.arena).toBe(away ? 'scotland' : 'uk');
      expect(commons().support!.shares.snp!).toBeGreaterThan(0.03);
      expect(sum(commons().support!.shares)).toBeCloseTo(1, 9);
      updatePolling(g, new Rng(4), g.day + 400);
      if (away) expect(g.polling.support).toBeUndefined();
    }
  });
});
