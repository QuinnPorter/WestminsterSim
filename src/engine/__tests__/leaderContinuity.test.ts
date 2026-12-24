import { describe, expect, it } from 'vitest';
import { createNewGame } from '../newGame';
import {
  applyElectionAftermath, decideFormationFate, giveOffice, openLeadershipVacancy, reconcileBenchSeats, resolveForcedChoice, resolveNpcLeadership,
} from '../career';
import { OFFICES, isGreatOffice } from '../../data/offices';
import { DrawnCard, ElectionResult, GameState, PartyId } from '../../types/game';
import { Rng } from '../rng';

function makeGame(partyId: PartyId): GameState {
  return createNewGame({
    name: 'Test MP', gender: 'f', age: 44, region: 'london', background: 'teacher', partyId,
    avatar: { skin: 0, hairStyle: 0, hairColour: 0, eyes: 0, brows: 0, outfit: 0, outfitColour: 0, accessory: 0, bg: 0 },
    era: '2024', seed: 7, causes: ['publicServices'],
  });
}

const leaderRel = (g: GameState) => g.relationships.find((r) => r.kind === 'leader')!;

function election(g: GameState, seed: number, governingParty: PartyId, seats: Partial<Record<PartyId, number>>): void {
  const r: ElectionResult = {
    id: 'ge', date: g.day, seats: seats as ElectionResult['seats'], voteShares: { lab: 0.3, con: 0.3, ld: 0.3 },
    playerResult: null, outcome: 'majority', governingParty, playerHeldSeat: true,
  };
  g.seats = { ...r.seats };
  applyElectionAftermath(g, new Rng(seed), r, true);
}

/** the seats are held by people who are still there, and by the player only by right */
function expectSoundBenches(g: GameState): void {
  for (const post of [...g.government.cabinet, ...g.government.shadowCabinet]) {
    if (post.characterId === 'player') expect(g.player.officeId).toBe(post.officeId);
    else expect(g.characters[post.characterId]?.active).toBe(true);
  }
}

describe('a rising third party keeps the leader it elected', () => {
  it.each([
    ['opposition', 'con', { con: 360, ld: 150, lab: 90 }],
    ['government', 'ld', { ld: 350, con: 160, lab: 90 }],
  ] as [string, PartyId, Partial<Record<PartyId, number>>][])('into %s', (where, governing, seats) => {
    for (let seed = 0; seed < 20; seed++) {
      const g = makeGame('ld');
      const elected = resolveNpcLeadership(g, new Rng(seed), 'ld');
      election(g, seed, governing, seats);
      expect(where === 'government' ? g.government.pmId : g.government.loId).toBe(elected.id);
      expect(leaderRel(g).characterId).toBe(elected.id);
    }
  });

  it('and so does a party the player does not belong to', () => {
    const g = makeGame('lab');
    const elected = resolveNpcLeadership(g, new Rng(3), 'ld');
    election(g, 3, 'lab', { lab: 380, ld: 120, con: 90 });
    expect(g.government.loId).toBe(elected.id);
  });

  it('the outgoing leader does not stand to succeed themselves', () => {
    for (let seed = 0; seed < 20; seed++) {
      const g = makeGame('con');
      const old = resolveNpcLeadership(g, new Rng(seed), 'ld');
      g.player.partyId = 'ld';
      leaderRel(g).characterId = old.id;
      g.relationships.find((r) => r.kind === 'rival')!.characterId = old.id;
      openLeadershipVacancy(g, new Rng(seed), 'ld');
      expect(JSON.stringify([g.forcedQueue, g.pendingContests])).not.toContain(`"${old.id}"`);
    }
  });

  it('a contest winner is never retired as the leader they replaced', () => {
    const g = makeGame('ld');
    const id = leaderRel(g).characterId;
    expect(resolveNpcLeadership(g, new Rng(1), 'ld', id).active).toBe(true);
  });

  it('a save whose leader was wrongly retired gets the same person back', () => {
    const g = makeGame('ld');
    const { characterId } = leaderRel(g);
    g.characters[characterId].active = false;
    g.characters[characterId].officeId = null;
    election(g, 1, 'con', { con: 360, ld: 150, lab: 90 });
    expect(g.government.loId).toBe(characterId);
  });
});

describe('a new leader only calls a real step up a promotion', () => {
  it.each(['sos_treasury', 'sos_health', 'min_health'])('from %s', (from) => {
    const g = makeGame('lab');
    g.player.stats.partyStanding = 80;
    g.player.stats.competence = 80;
    giveOffice(g, new Rng(1), from, 'appointed');
    const rng = new Rng(2);
    const seen = new Set<string>();
    for (let i = 0; i < 3000; i++) {
      const { fate, officeId } = decideFormationFate(g, rng);
      seen.add(fate);
      if (fate !== 'promoted') continue;
      const up = OFFICES[officeId!].tier > OFFICES[from].tier;
      expect(up || (isGreatOffice(officeId!) && !isGreatOffice(from))).toBe(true);
    }
    expect(seen.has('moved')).toBe(true);
    expect(seen.has('promoted')).toBe(from !== 'sos_treasury');
  });
});

describe('cabinet seats are handed on', () => {
  /** the player leads the junior coalition partner and runs a department */
  function juniorPartner(): GameState {
    const g = makeGame('ld');
    g.player.officeId = 'leader';
    leaderRel(g).characterId = 'player';
    g.government.arrangement = 'coalition';
    g.government.coalitionPartner = 'ld';
    g.government.cabinet.find((p) => p.officeId === 'sos_housing')!.characterId = 'player';
    return g;
  }

  it('a junior partner\'s leader keeps their department while they lead', () => {
    const g = juniorPartner();
    reconcileBenchSeats(g, new Rng(1));
    expect(g.government.cabinet.find((p) => p.officeId === 'sos_housing')!.characterId).toBe('player');
  });

  it('and hands it to a party colleague when a coup removes them', () => {
    let ousted = 0;
    for (let seed = 0; seed < 40; seed++) {
      const g = juniorPartner();
      const card: DrawnCard = { cardId: 'c', kind: 'partyCoup', title: '', body: '', choices: [{ label: 'a' }, { label: 'b' }], payload: { strength: 95 } };
      resolveForcedChoice(g, new Rng(seed), card, 0);
      if (g.player.officeId === 'leader') continue;
      ousted++;
      const seat = g.government.cabinet.find((p) => p.officeId === 'sos_housing')!;
      expect(g.characters[seat.characterId]?.partyId).toBe('ld');
      expectSoundBenches(g);
    }
    expect(ousted).toBeGreaterThan(0);
  });

  it('fills a seat whose holder has left politics, and leaves sound seats alone', () => {
    const g = makeGame('lab');
    const before = JSON.stringify(g.government);
    reconcileBenchSeats(g, new Rng(1));
    expect(JSON.stringify(g.government)).toBe(before);
    g.characters[g.government.shadowCabinet[3].characterId].active = false;
    reconcileBenchSeats(g, new Rng(1));
    expectSoundBenches(g);
  });
});
