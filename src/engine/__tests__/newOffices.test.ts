import { describe, expect, it } from 'vitest';
import { createNewGame, CreationInput } from '../newGame';
import {
  applyElectionAftermath, backfillCabinetOffices, buildLegacy, canBePmChiefSec, decideFormationFate,
  dissolveCoalition, giveOffice, holdsEqualitiesBrief, materializeForced, nextOfficeFor, playerOfficeTitle,
  reconcileEqualitiesBrief, reconcilePmChiefSec, resolveForcedChoice, resolveNpcLeadership, stripOffice,
} from '../career';
import { nextStep } from '../scheduler';
import { isoToDay } from '../clock';
import { pairSpans } from '../historySpans';
import {
  CABINET_OFFICES, EQUALITIES_OFFICE, OFFICES, PM_CHIEF_SEC, cabinetRosterOf, specialistMinistersFor,
} from '../../data/offices';
import { BackgroundId, DrawnCard, ElectionResult, GameState, OfficeId, PartyId, RegionId } from '../../types/game';
import { Rng } from '../rng';

function makeGame(over: Partial<CreationInput> = {}): GameState {
  return createNewGame({
    name: 'Test MP', gender: 'f', age: 44, region: 'yorkshire', background: 'teacher', partyId: 'lab',
    avatar: { skin: 0, hairStyle: 0, hairColour: 0, eyes: 0, brows: 0, outfit: 0, outfitColour: 0, accessory: 0, bg: 0 },
    era: '2024', seed: 7, causes: ['publicServices'], ...over,
  });
}

/** a governing-party MP holding `officeId` */
function minister(officeId: OfficeId, region: RegionId = 'london', background: BackgroundId = 'teacher'): GameState {
  const g = makeGame({ background });
  g.player.region = region;
  giveOffice(g, new Rng(1), officeId, 'appointed');
  return g;
}

function shares(g: GameState, tier: number, n = 20000): (id: OfficeId) => number {
  const rng = new Rng(42);
  const count: Record<string, number> = {};
  let total = 0;
  for (let i = 0; i < n; i++) {
    const id = nextOfficeFor(g, rng);
    if (!id || OFFICES[id].tier !== tier) continue;
    total++;
    count[id] = (count[id] ?? 0) + 1;
  }
  return (id) => (100 * (count[id] ?? 0)) / total;
}

function setLeaderRegard(g: GameState, value: number): void {
  g.relationships.find((r) => r.kind === 'leader')!.value = value;
}

function result(g: GameState, governingParty: PartyId, seats: Partial<Record<PartyId, number>>): ElectionResult {
  return {
    id: 'ge', date: g.day, seats: seats as ElectionResult['seats'], voteShares: { lab: 0.3, con: 0.3, ld: 0.2 },
    playerResult: null, outcome: 'majority', governingParty, playerHeldSeat: true,
  };
}

function election(g: GameState, seed: number, governing: PartyId, seats: Partial<Record<PartyId, number>>): void {
  const r = result(g, governing, seats);
  g.seats = { ...r.seats };
  applyElectionAftermath(g, new Rng(seed), r, true);
}

describe('the odds of the smaller cabinet posts', () => {
  it('a minister stepping up', () => {
    const s = shares(minister('min_health'), 4);
    expect(s('sos_ni')).toBeGreaterThan(5.5);
    expect(s('sos_ni')).toBeLessThan(8.5);
    expect(s('chief_sec')).toBeGreaterThan(8);
    expect(s('leader_house')).toBeGreaterThan(7);
    expect(s('chancellor_duchy')).toBeGreaterThan(3.5);
    expect(s('chancellor_duchy')).toBeLessThan(6.5);
    expect(s('attorney_general')).toBeLessThan(4);
    // Scotland and Wales go to that nation's own MPs
    expect(s('sos_scotland')).toBe(0);
    expect(s('sos_wales')).toBe(0);
  });

  it.each([['scotland', 'sos_scotland'], ['wales', 'sos_wales'], ['ni', 'sos_ni']] as [RegionId, OfficeId][])(
    'an MP from %s gets the home-nation rate, once', (region, office) => {
      const share = shares(minister('min_health', region), 4)(office);
      expect(share).toBeGreaterThan(22);
      expect(share).toBeLessThan(28);
    });

  it('barristers are the usual law officers, and departments keep their share', () => {
    const s = shares(minister('min_health', 'london', 'lawyer'), 4);
    expect(s('attorney_general')).toBeGreaterThan(17);
    const welsh = shares(minister('min_health', 'wales', 'lawyer'), 4);
    const special = ['sos_wales', 'sos_ni', 'chiefWhip', 'chief_sec', 'leader_house', 'chancellor_duchy', 'attorney_general']
      .reduce((a, id) => a + welsh(id), 0);
    expect(special).toBeLessThan(72);
  });

  it('a cabinet minister is never offered the job they have', () => {
    for (const held of ['chancellor_duchy', 'leader_house', 'chief_sec', 'sos_health']) {
      expect(shares(minister(held), 4, 5000)(held)).toBe(0);
    }
  });
});

describe('specialist Ministers of State', () => {
  it('make up about a third of ministerial offers, in the right department', () => {
    const s = shares(minister('whip'), 3);
    const all = Object.keys(OFFICES).filter((id) => id.startsWith('mos_'));
    const share = all.reduce((a, id) => a + s(id), 0);
    expect(share).toBeGreaterThan(29);
    expect(share).toBeLessThan(42);
    for (const id of all) {
      expect(OFFICES[id].tier).toBe(3);
      expect(OFFICES[id].shadowTitle.startsWith('Shadow ')).toBe(true);
    }
  });

  it('has no AI Minister before 2023', () => {
    expect(specialistMinistersFor('scienceTech', isoToDay('2022-12-31'))).toEqual([]);
    expect(specialistMinistersFor('scienceTech', isoToDay('2023-01-01'))).toEqual(['mos_ai']);
  });
});

describe('demotion', () => {
  it('costs standing, says what it is, and can be refused', () => {
    const g = minister('sos_health');
    const card = materializeForced(g, new Rng(3), { kind: 'reshuffleOffer', payload: { officeId: 'min_transport', demotion: true } });
    expect(card.title).toBe('A step down');
    expect(card.body).not.toMatch(/same rank/);
    g.currentCard = card;
    const before = g.player.stats.partyStanding;
    resolveForcedChoice(g, new Rng(3), card, 0);
    expect(g.player.officeId).toBe('min_transport');
    expect(g.player.stats.partyStanding).toBeLessThan(before);
    expect(g.government.cabinet.some((p) => p.characterId === 'player')).toBe(false);

    const h = minister('sos_health');
    resolveForcedChoice(h, new Rng(3), card, 1);
    expect(h.player.officeId).toBeNull();
  });
});

describe('Chief Secretary to the Prime Minister', () => {
  it('about one Prime Minister in three has one, decided once each', () => {
    let have = 0;
    for (let i = 0; i < 600; i++) {
      const g = makeGame({ seed: 7 });
      const rng = new Rng(i);
      reconcilePmChiefSec(g, rng);
      const n = g.government.cabinet.filter((p) => p.officeId === PM_CHIEF_SEC).length;
      reconcilePmChiefSec(g, rng);
      expect(g.government.cabinet.filter((p) => p.officeId === PM_CHIEF_SEC)).toHaveLength(n);
      have += n;
    }
    expect(have / 600).toBeGreaterThan(0.26);
    expect(have / 600).toBeLessThan(0.41);
  });

  it('is not on the standing roster, so nothing backfills it', () => {
    const g = makeGame();
    expect(CABINET_OFFICES).not.toContain(PM_CHIEF_SEC);
    backfillCabinetOffices(g, new Rng(1));
    expect(g.government.cabinet.concat(g.government.shadowCabinet).some((p) => p.officeId === PM_CHIEF_SEC)).toBe(false);
    expect(cabinetRosterOf(g.government.cabinet, 'uk')).toEqual(CABINET_OFFICES);
    g.government.cabinet.push({ officeId: PM_CHIEF_SEC, characterId: 'x' });
    expect(cabinetRosterOf(g.government.cabinet, 'uk')).toHaveLength(CABINET_OFFICES.length + 1);
  });

  it('needs a close leader and some seniority, in government', () => {
    const g = minister('min_health');
    setLeaderRegard(g, 60);
    expect(canBePmChiefSec(g)).toBe(false); // newly a minister
    g.day += 365 * 3;
    expect(canBePmChiefSec(g)).toBe(true);
    setLeaderRegard(g, 39);
    expect(canBePmChiefSec(g)).toBe(false);
    setLeaderRegard(g, 60);
    g.player.flags._isDeputyPM = true;
    expect(canBePmChiefSec(g)).toBe(false);

    const great = minister('sos_treasury');
    setLeaderRegard(great, 60);
    expect(canBePmChiefSec(great)).toBe(false);
    const cabinet = minister('sos_health');
    setLeaderRegard(cabinet, 60);
    expect(canBePmChiefSec(cabinet)).toBe(true);
    expect(shares(cabinet, 4)(PM_CHIEF_SEC)).toBeGreaterThan(1.5);
    cabinet.government.governingParty = 'con';
    cabinet.government.oppositionParty = 'lab';
    expect(canBePmChiefSec(cabinet)).toBe(false);
  });

  it('displaces the holder, and leaves no empty seat behind', () => {
    const g = minister('sos_health');
    g.government.cabinet.push({ officeId: PM_CHIEF_SEC, characterId: g.government.cabinet[0].characterId });
    giveOffice(g, new Rng(1), PM_CHIEF_SEC, 'appointed');
    expect(g.government.cabinet.filter((p) => p.officeId === PM_CHIEF_SEC)).toEqual([{ officeId: PM_CHIEF_SEC, characterId: 'player' }]);
    stripOffice(g, new Rng(1), 'resigned');
    expect(g.government.cabinet.some((p) => p.officeId === PM_CHIEF_SEC)).toBe(false);
  });

  it('ends with the government and never reaches the shadow cabinet', () => {
    const g = minister(PM_CHIEF_SEC);
    election(g, 5, 'con', { con: 380, lab: 200, ld: 40 });
    expect(g.player.officeId).toBeNull();
    const seats = g.government.cabinet.concat(g.government.shadowCabinet);
    expect(seats.some((p) => p.officeId === PM_CHIEF_SEC)).toBe(false);
    expect(seats.some((p) => p.characterId === 'player')).toBe(false);
    const roles = g.history.filter((h) => h.kind === 'roleChange');
    expect(roles[roles.length - 1]).toMatchObject({ officeId: null, how: 'leftOffice' });
  });

  it('a new Prime Minister offers the last one\'s Chief Secretary another job', () => {
    const g = minister(PM_CHIEF_SEC);
    g.government.pmChiefSecDecidedFor = g.government.pmId;
    const rng = new Rng(11);
    resolveNpcLeadership(g, rng, 'lab');
    reconcilePmChiefSec(g, rng);
    expect(g.player.officeId).toBe(PM_CHIEF_SEC); // still in post until the call comes
    const { fate, officeId } = decideFormationFate(g, rng);
    expect(fate).toBe('moved');
    expect(OFFICES[officeId!].tier).toBe(4);

    g.currentCard = null;
    g.forcedQueue = [];
    g.day = g.player.flags._npcLeaderReshuffleBy as number;
    let card: DrawnCard | null = null;
    for (let i = 0; i < 30 && card?.kind !== 'governmentFormation'; i++) {
      nextStep(g, rng);
      card = g.currentCard as DrawnCard | null;
    }
    expect(card?.kind).toBe('governmentFormation');
    resolveForcedChoice(g, rng, card!, 0);
    expect(g.player.officeId).toMatch(/^sos_/);
    reconcilePmChiefSec(g, rng);
    expect(g.player.officeId).toMatch(/^sos_/);
  });

  it('counts with the other Chief Secretary on the end screen, not as a cabinet seat', () => {
    const legacy = buildLegacy(minister(PM_CHIEF_SEC));
    expect(legacy.highestOfficeTitle).toBe('Chief Secretary to the Prime Minister');
    expect(legacy.rating).toBe('Senior Minister');
  });
});

describe('Minister for Women and Equalities', () => {
  const paired = (officeId: OfficeId): GameState => {
    const g = minister('whip');
    const card = materializeForced(g, new Rng(3), { kind: 'reshuffleOffer', payload: { officeId } });
    card.payload = { ...card.payload, equalities: true };
    resolveForcedChoice(g, new Rng(3), card, 0);
    return g;
  };
  const spans = (g: GameState) => pairSpans(g.history, 'equalitiesBrief', (e) => ({ label: e.label }));

  it('is a ministerial job of its own, outside the cabinet', () => {
    expect(OFFICES[EQUALITIES_OFFICE].tier).toBe(3);
    const s = shares(minister('whip'), 3);
    expect(s(EQUALITIES_OFFICE)).toBeGreaterThan(0.8);
    expect(s(EQUALITIES_OFFICE)).toBeLessThan(2.5);
  });

  it('can come attached to a departmental job, and the card says so', () => {
    let seen = 0;
    const g = minister('whip');
    const n = 4000;
    for (let i = 0; i < n; i++) {
      const card = materializeForced(g, new Rng(i), { kind: 'reshuffleOffer', payload: { officeId: 'min_health' } });
      if (card.payload?.equalities) { seen++; expect(card.body).toContain('Women and Equalities'); }
    }
    expect(seen / n).toBeGreaterThan(0.008);
    expect(seen / n).toBeLessThan(0.025);
  });

  it('shows beside the job and ends with it, however it goes', () => {
    const g = paired('sos_health');
    expect(holdsEqualitiesBrief(g)).toBe(true);
    expect(playerOfficeTitle(g)).toMatch(/ and Minister for Women and Equalities$/);

    const moved = paired('sos_health');
    giveOffice(moved, new Rng(1), 'sos_transport', 'appointed');
    const resigned = paired('sos_health');
    stripOffice(resigned, new Rng(1), 'resigned');
    // some routes clear the office directly; the standing check catches those
    const cleared = paired('sos_health');
    cleared.player.officeId = null;
    reconcileEqualitiesBrief(cleared);
    for (const x of [moved, resigned, cleared]) {
      expect(holdsEqualitiesBrief(x)).toBe(false);
      expect(x.player.equalitiesBrief).toBeUndefined();
      expect(spans(x)).toHaveLength(1);
      expect(spans(x)[0].end).not.toBeNull();
    }
  });

  it('crosses the floor with the job it came with', () => {
    let crossed = 0;
    for (let seed = 0; seed < 20; seed++) {
      const g = paired('sos_health');
      election(g, seed, 'con', { con: 380, lab: 200, ld: 40 });
      if (g.player.officeId !== 'sos_health') { expect(holdsEqualitiesBrief(g)).toBe(false); continue; }
      crossed++;
      expect(playerOfficeTitle(g)).toMatch(/ and Shadow Minister for Women and Equalities$/);
      expect(spans(g).filter((s) => s.end === null)).toHaveLength(1);
    }
    expect(crossed).toBeGreaterThan(10);
  });
});

describe('a third party that surges takes its spokespeople up with it', () => {
  const ld = (officeId: OfficeId): GameState => {
    const g = makeGame({ partyId: 'ld' });
    g.player.officeId = officeId;
    g.player.officeSinceDay = g.day;
    return g;
  };
  const run = (officeId: OfficeId, governing: PartyId, seats: Partial<Record<PartyId, number>>, n = 200) => {
    const out: Record<string, number> = {};
    for (let seed = 0; seed < n; seed++) {
      const g = ld(officeId);
      election(g, seed, governing, seats);
      const got = g.player.officeId ?? 'none';
      out[got] = (out[got] ?? 0) + 1;
      const side = g.government.governingParty === 'ld' ? 'cabinet' : 'shadowCabinet';
      const seat = g.government[side].filter((p) => p.characterId === 'player');
      expect(seat.map((p) => p.officeId)).toEqual(OFFICES[got]?.tier === 4 ? [got] : []);
    }
    return out;
  };

  it.each([['min_health', 'sos_health'], ['min_treasury', 'sos_treasury']])(
    '%s becomes %s in opposition and in government, with a chance of being passed over', (from, to) => {
      for (const [gov, seats] of [
        ['con', { con: 360, ld: 150, lab: 90 }], ['ld', { ld: 350, con: 160, lab: 90 }],
      ] as [PartyId, Partial<Record<PartyId, number>>][]) {
        const out = run(from, gov, seats);
        const got = (out[to] ?? 0) / 200;
        expect(got).toBeGreaterThan(0.8);
        expect(got).toBeLessThan(1);
      }
    });

  it('leaves a backbencher on the back benches', () => {
    const g = ld('min_health');
    g.player.officeId = null;
    election(g, 1, 'con', { con: 360, ld: 150, lab: 90 });
    expect(g.player.officeId).toBeNull();
  });

  it('applies when a broken coalition makes the player\'s party the opposition', () => {
    let promoted = 0;
    for (let seed = 0; seed < 40; seed++) {
      const g = ld('min_health');
      g.government.governingParty = 'con';
      g.government.oppositionParty = 'lab';
      g.government.arrangement = 'coalition';
      g.government.coalitionPartner = 'ld';
      g.seats = { con: 300, ld: 180, lab: 120 } as GameState['seats'];
      dissolveCoalition(g, new Rng(seed));
      expect(g.government.oppositionParty).toBe('ld');
      if (g.player.officeId === 'sos_health') promoted++;
    }
    expect(promoted).toBeGreaterThan(30);
    expect(promoted).toBeLessThan(41);
  });

  it('an existing shadow minister keeps their rank when the party wins', () => {
    const g = minister('min_health');
    g.government.governingParty = 'con';
    g.government.oppositionParty = 'lab';
    g.player.stats.partyStanding = 90;
    g.player.stats.competence = 90;
    election(g, 3, 'lab', { lab: 380, con: 200, ld: 40 });
    expect(g.player.officeId).toBe('min_health');
  });
});
