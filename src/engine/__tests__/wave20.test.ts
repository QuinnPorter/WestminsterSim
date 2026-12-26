import { describe, expect, it } from 'vitest';
import { createNewGame, CreationInput } from '../newGame';
import { applyElectionAftermath, nextOfficeFor } from '../career';
import { runElection } from '../election';
import { officeTitleFor, officeTitle } from '../../data/offices';
import { buildOfficeSpans } from '../../screens/ProfileScreen';
import { Rng } from '../rng';
import { updatePolling } from '../polling';
import { migrateGameState } from '../../store/gameStore';
import { Era, ElectionResult, GameState, PartyId } from '../../types/game';

function makeGame(partyId: PartyId = 'lab', era: Era = '2024', seed = 1234) {
  const input: CreationInput = {
    name: 'Test MP', gender: 'f', age: 40, region: 'yorkshire',
    background: 'teacher', partyId,
    avatar: { skin: 0, hairStyle: 0, hairColour: 0, eyes: 0, brows: 0, outfit: 0, outfitColour: 0, accessory: 0, bg: 0 },
    era, seed,
  };
  return createNewGame(input);
}

describe('wave 20 — minor-party government title', () => {
  it('reads as a full Secretary of State in government, a spokesperson in opposition', () => {
    // in government a minor party runs the real department
    expect(officeTitleFor('min_health', { inGovernment: true, minorPartyName: 'Green Party' }))
      .toBe(officeTitle('sos_health', true)); // 'Health Secretary'
    // in opposition it is the spokesperson rung
    expect(officeTitleFor('min_health', { inGovernment: false, minorPartyName: 'Green Party' }))
      .toBe('Green Party Spokesperson for Health');
  });
});

describe('wave 20 — never offered a job you already hold', () => {
  it('nextOfficeFor never returns the player current office', () => {
    const g = makeGame('lab', '2024', 11);
    for (const office of ['min_health', 'min_education', 'pps', 'whip'] as const) {
      g.player.officeId = office;
      for (let i = 0; i < 300; i++) {
        expect(nextOfficeFor(g, new Rng(i))).not.toBe(office);
      }
    }
  });
});

describe('a regional party’s vote at Westminster', () => {
  it('is recorded as the national share it was cast as', () => {
    const g = makeGame('lab', '2024', 5);
    const { result } = runElection(g, new Rng(5));
    const v = result.voteShares;
    expect(v.snp ?? 0).toBeGreaterThan(0.01);   // polled at 2.5% of the UK
    expect(v.snp ?? 0).toBeLessThan(0.05);
    expect(Object.values(v).reduce((s, x) => s + (x ?? 0), 0)).toBeCloseTo(1, 6);
  });

  it('does not fade away from one election to the next', () => {
    const seats: number[] = [];
    for (let seed = 1; seed <= 12; seed++) {
      const g = makeGame('lab', '2015', seed);
      const rng = new Rng(seed * 77);
      for (let i = 0; i < 3; i++) {
        g.day = g.nextElectionBy;
        updatePolling(g, rng, g.day);
        const { result } = runElection(g, rng);
        g.parliamentStart = g.day;
        g.nextElectionBy = g.day + 1826;
        if (i === 2) seats.push(result.seats.snp ?? 0);
      }
    }
    seats.sort((a, b) => a - b);
    expect(seats[6]).toBeGreaterThan(20);       // the old model left them with none
  });

  it('is put right in a save that filed it too small', () => {
    const g = makeGame('lab', '2015', 9);
    const cast = { con: 0.37, lab: 0.31, ukip: 0.13, ld: 0.08, snp: 0.05, green: 0.05, pc: 0.01 };
    const count = (r: string) => g.seatMap.filter((s) => s.region === r).length / 650;
    const slice: Record<string, number> = { snp: count('scotland'), pc: count('wales') };
    const shrunk = Object.fromEntries(Object.entries(cast).map(([p, v]) => [p, v * (slice[p] ?? 1)]));
    const total = Object.values(shrunk).reduce((a, b) => a + b, 0);
    const filed = Object.fromEntries(Object.entries(shrunk).map(([p, v]) => [p, v / total]));
    const { result } = runElection(g, new Rng(3));
    result.voteShares = filed;
    g.version = 15;
    const once = migrateGameState(g);
    for (const [p, v] of Object.entries(cast)) expect(once.elections[result.id].voteShares[p as PartyId]).toBeCloseTo(v, 6);
    const again = migrateGameState(once);       // opening it twice changes nothing more
    expect(again.elections[result.id].voteShares.snp).toBeCloseTo(cast.snp, 6);
  });
});

describe('wave 20 — losing your seat as PM closes the career span', () => {
  it('records a closing roleChange so the PM span does not run to "now"', () => {
    const g = makeGame('lab', '2024', 9);
    g.government.pmId = 'player';
    g.player.officeId = 'leader';
    g.history.push({
      kind: 'roleChange', date: g.day, officeId: 'leader', how: 'becamePM',
      roleSide: 'gov', partyId: 'lab',
    });

    const result: ElectionResult = {
      id: 'ge', date: g.day + 1000,
      seats: { con: 350, lab: 230, ld: 30, snp: 20, reform: 15, green: 5 } as GameState['seats'],
      voteShares: { con: 0.45, lab: 0.30, ld: 0.10, snp: 0.05, reform: 0.07, green: 0.03 },
      playerResult: null, outcome: 'majority', governingParty: 'con', playerHeldSeat: false,
    };
    g.day += 1000;
    g.seats = { ...result.seats };
    applyElectionAftermath(g, new Rng(3), result, false); // player LOST their seat

    expect(g.player.officeId).toBeNull();
    const spans = buildOfficeSpans(g.history);
    const pmSpan = spans.find((s) => s.becamePM);
    expect(pmSpan).toBeTruthy();
    expect(pmSpan!.end).not.toBeNull(); // the PM span is closed, not still running
  });
});

describe('losing your seat as PM while the party is re-elected', () => {
  it('hands Number 10 to a successor rather than leaving a seatless PM in it', () => {
    const g = makeGame('lab', '2024', 9);
    g.government.pmId = 'player';
    g.player.officeId = 'leader';
    g.history.push({
      kind: 'roleChange', date: g.day, officeId: 'leader', how: 'becamePM',
      roleSide: 'gov', partyId: 'lab',
    });

    const result: ElectionResult = {
      id: 'ge', date: g.day + 1000,
      seats: { lab: 350, con: 230, ld: 30, snp: 20, reform: 15, green: 5 } as GameState['seats'],
      voteShares: { lab: 0.40, con: 0.32, ld: 0.12, snp: 0.04, reform: 0.09, green: 0.03 },
      playerResult: null, outcome: 'majority', governingParty: 'lab', playerHeldSeat: false,
    };
    g.day += 1000;
    g.seats = { ...result.seats };
    applyElectionAftermath(g, new Rng(3), result, false);

    expect(g.government.governingParty).toBe('lab');
    expect(g.player.hasSeat).toBe(false);
    expect(g.player.officeId).toBeNull();
    expect(g.government.pmId).not.toBe('player');
  });
});

describe('wave 20 — the Emily Thornberry effect', () => {
  it('occasionally a shadow minister is passed over when their party forms government', () => {
    let snubbed = 0; const runs = 300;
    for (let i = 0; i < runs; i++) {
      const g = makeGame('lab', '2024', 1000 + i);
      // player is Shadow Health Secretary; the Conservatives govern, Labour opposes
      g.government.governingParty = 'con';
      g.government.oppositionParty = 'lab';
      g.player.officeId = 'sos_health';
      const shadowPost = g.government.shadowCabinet.find((p) => p.officeId === 'sos_health');
      if (shadowPost) shadowPost.characterId = 'player';

      const result: ElectionResult = {
        id: 'ge', date: g.day,
        seats: { lab: 350, con: 240, ld: 30, snp: 20, reform: 8, green: 2 } as GameState['seats'],
        voteShares: { lab: 0.44, con: 0.32, ld: 0.10, snp: 0.05, reform: 0.07, green: 0.02 },
        playerResult: null, outcome: 'majority', governingParty: 'lab', playerHeldSeat: true,
      };
      g.seats = { ...result.seats };
      applyElectionAftermath(g, new Rng(2000 + i), result, true);

      // snubbed = not carried into the matching Health brief (backbench or a junior post)
      if (g.player.officeId !== 'sos_health') snubbed++;
    }
    // it fires sometimes (not always) — a low, stat-dependent rate
    expect(snubbed).toBeGreaterThan(0);
    expect(snubbed).toBeLessThan(runs * 0.3);
  });
});
