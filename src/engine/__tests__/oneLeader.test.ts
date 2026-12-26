import { describe, expect, it } from 'vitest';
import { newTestGame } from '../../test/play';
import { applyElectionAftermath, makePlayerLeader, openNpcContest, resolvePendingContests } from '../career';
import { runElection } from '../election';
import { Rng } from '../rng';
import { GameState, PartyId } from '../../types/game';

const contestFor = (g: GameState, party: PartyId) => g.pendingContests!.some((c) => c.party === party);

describe('a party has one leader', () => {
  it('the player winning the job calls off every other contest for it, and nobody else\'s', () => {
    const g = newTestGame({ seed: 4, era: '2019', partyId: 'lab' });
    openNpcContest(g, new Rng(1), 'lab');
    openNpcContest(g, new Rng(1), 'ld');
    g.forcedQueue = [
      { kind: 'leadershipStand', payload: { candidateIds: [], shape: 'standard' } }, { kind: 'conference' },
    ];
    makePlayerLeader(g, new Rng(2));
    expect(contestFor(g, 'lab')).toBe(false);
    expect(contestFor(g, 'ld')).toBe(true);
    expect(g.forcedQueue.map((e) => e.kind)).toEqual(['conference']);
    g.day += 200;
    resolvePendingContests(g, new Rng(3));
    expect(Object.values(g.characters).filter((c) => c.active && c.partyId === 'lab' && c.officeId === 'leader')).toEqual([]);
  });

  /** an election with the result written by hand, for a Labour opposition */
  function after(seed: number, seats: Partial<Record<PartyId, number>>, before: Partial<Record<PartyId, number>>, lead: boolean) {
    const g = newTestGame({ seed: 4, era: '2019', partyId: 'lab' });
    const rng = new Rng(seed);
    if (lead) makePlayerLeader(g, rng);
    g.forcedQueue = [];
    const { result } = runElection(g, new Rng(1));
    result.seats = seats; result.governingParty = 'con'; result.outcome = 'majority';
    g.seats = seats;
    applyElectionAftermath(g, rng, result, true, before);
    return g;
  }

  it('a player whose party falls to third is still its leader', () => {
    for (let seed = 0; seed < 12; seed++) {
      const g = after(seed, { con: 400, ld: 150, lab: 60, snp: 40 }, { con: 365, lab: 203, ld: 11, snp: 48 }, true);
      expect(g.government.oppositionParty).toBe('ld');
      expect(g.player.officeId).toBe('leader');
      expect(contestFor(g, 'lab')).toBe(false);
    }
  });

  it('an NPC leader answers for the seats their party really won or lost', () => {
    const now = { con: 365, lab: 220, ld: 20, snp: 45 };
    const goes = (lab: number) => {
      let n = 0;
      for (let seed = 0; seed < 60; seed++) {
        const g = after(seed, now, { ...now, lab }, false);
        if (contestFor(g, 'lab') || g.forcedQueue.some((e) => e.kind.startsWith('leadership'))) n++;
      }
      return n / 60;
    };
    expect(goes(150)).toBeLessThan(0.45);   // 70 more than last time
    expect(goes(290)).toBeGreaterThan(0.8); // 70 fewer
  });
});
