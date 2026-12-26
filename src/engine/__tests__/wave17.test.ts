import { describe, expect, it } from 'vitest';
import { createNewGame, CreationInput } from '../newGame';
import { runElection } from '../election';
import { continueAsProtegeCore, recordLoChange, buildLegacy } from '../career';
import { Rng } from '../rng';
import { Era, PartyId } from '../../types/game';

function makeGame(partyId: PartyId = 'lab', era: Era = '2024', seed = 1234) {
  const input: CreationInput = {
    name: 'Test MP', gender: 'f', age: 40, region: 'yorkshire',
    background: 'teacher', partyId,
    avatar: { skin: 0, hairStyle: 0, hairColour: 0, eyes: 0, brows: 0, outfit: 0, outfitColour: 0, accessory: 0, bg: 0 },
    era, seed,
  };
  return createNewGame(input);
}

describe('wave 17 — winner\'s bonus / more decisive elections', () => {
  it('a clear national lead converts into a single-party majority a healthy share of the time', () => {
    let maj = 0, leaderWon = 0, total = 0;
    const runs = 40;
    for (let i = 0; i < runs; i++) {
      const g = makeGame('lab', '2024', 1000 + i);
      // a competitive but clearly-led field that often lands near the majority line
      g.polling.shares = { lab: 0.34, con: 0.27, reform: 0.16, ld: 0.12, green: 0.07, snp: 0.025, pc: 0.005 };
      const { result } = runElection(g, new Rng(5000 + i));
      total++;
      if (result.outcome === 'majority') maj++;
      // the bonus backs the national vote leader, never overturning who leads
      if (result.governingParty === 'lab') leaderWon++;
    }
    expect(maj / total).toBeGreaterThan(0.4); // decisive results are common
    expect(leaderWon).toBe(total);            // the vote leader still forms the government
  });
});

// Rewritten with the seat map: a populist vote used to be all but absent from the map
// and was held down by the swing amplifier instead, whatever its size. It is now
// spread evenly at its real level, so it is punished hard while it is modest and
// breaks through once it is not, which is what first past the post does.
describe('populist conversion — many second places, then a breakthrough', () => {
  const seatsAt = (P: PartyId, share: number, runs = 16) => {
    let s = 0;
    for (let i = 0; i < runs; i++) {
      const g = makeGame('lab', '2024', 100 + i);
      const rest = 1 - share - 0.05 - 0.03 - 0.01;
      const base: Record<string, number> = {
        lab: rest / 2, con: rest / 2, ld: 0.05, green: 0.03, snp: 0.025, pc: 0.005,
      };
      base[P] = share;
      g.polling.shares = base as Record<PartyId, number>;
      s += runElection(g, new Rng(700 + i)).result.seats[P] ?? 0;
    }
    return s / runs;
  };

  it('a modest spread vote wins far fewer seats than a targeted one', () => {
    expect(seatsAt('reform', 0.15)).toBeLessThan(seatsAt('ld', 0.15) * 0.5);
  });

  it('climbs steeply once it is no longer modest', () => {
    const [low, mid, high] = [0.15, 0.22, 0.3].map((s) => seatsAt('reform', s));
    expect(low).toBeLessThan(30);
    expect(mid).toBeGreaterThan(low * 2);
    expect(high).toBeGreaterThan(mid * 1.8);
  });

  it('leading a fragmented field on 29% makes it a major force, not a majority', () => {
    let ref = 0;
    const runs = 16;
    for (let i = 0; i < runs; i++) {
      const g = makeGame('reform', '2024', 100 + i);
      g.polling.shares = { reform: 0.29, lab: 0.19, ld: 0.18, con: 0.15, green: 0.09, snp: 0.03, pc: 0.01 };
      ref += runElection(g, new Rng(700 + i)).result.seats.reform ?? 0;
    }
    expect(ref / runs).toBeGreaterThan(90);
    expect(ref / runs).toBeLessThan(260);
  });

  it('a flat 2024 baseline still keeps Labour comfortably in government', () => {
    const g = makeGame('lab', '2024', 77);
    const { result } = runElection(g, new Rng(42));
    expect(result.governingParty).toBe('lab');
    expect(result.seats.lab ?? 0).toBeGreaterThan(300);
  });
});

describe('wave 17 — Leader-of-the-Opposition history', () => {
  it('records a change, is a no-op for the same incumbent, and closes the prior spell', () => {
    const g = makeGame('lab');
    const before = g.loHistory!.length;
    g.day += 100;
    recordLoChange(g, 'npc_test_lo');
    expect(g.loHistory!.length).toBe(before + 1);
    expect(g.loHistory![g.loHistory!.length - 2].endDay).toBe(g.day); // prior spell closed
    const len = g.loHistory!.length;
    recordLoChange(g, 'npc_test_lo'); // same incumbent → no-op
    expect(g.loHistory!.length).toBe(len);
    expect(recordLoChange(g, '')).toBeUndefined(); // empty id ignored
    expect(g.loHistory!.length).toBe(len);
  });
});

describe('wave 17 — continue as protégé', () => {
  it('archives the retiree and installs a fresh same-party player in the same world', () => {
    const g = makeGame('lab', '2024', 999);
    // advance the world a little and retire
    g.day += 500;
    const charCountBefore = Object.keys(g.characters).length;
    const dayAtRetire = g.day;
    const pmHistoryLen = g.pmHistory.length;
    g.gameOver = { reason: 'retired', legacy: buildLegacy(g) };

    const input: CreationInput = {
      name: 'The Heir', gender: 'm', age: 33, region: 'yorkshire',
      background: 'teacher', partyId: 'lab',
      avatar: { skin: 0, hairStyle: 0, hairColour: 0, eyes: 0, brows: 0, outfit: 0, outfitColour: 0, accessory: 0, bg: 0 },
      era: '2024',
    };
    continueAsProtegeCore(g, new Rng(5), input);

    // a mentor was archived
    expect(g.mentors!.length).toBe(1);
    expect(g.mentors![0].name).toBe('Test MP');
    // the fresh player took over
    expect(g.player.name).toBe('The Heir');
    expect(g.player.partyId).toBe('lab');
    expect(g.player.officeId).toBeNull();
    expect(g.player.hasSeat).toBe(true);
    expect(g.player.favours).toEqual([]);
    // the world is preserved
    expect(g.day).toBe(dayAtRetire);
    expect(g.gameOver).toBeNull();
    expect(Object.keys(g.characters).length).toBeGreaterThanOrEqual(charCountBefore);
    expect(g.pmHistory.length).toBe(pmHistoryLen); // world PM record intact
    // no dangling 'player' office references
    expect(g.government.pmId).not.toBe('player');
    expect(g.government.loId).not.toBe('player');
    expect(g.government.cabinet.every((p) => p.characterId !== 'player')).toBe(true);
    expect(g.government.shadowCabinet.every((p) => p.characterId !== 'player')).toBe(true);
  });

  it("does not agglomerate the mentor's PM time/spells into the protégé's legacy", () => {
    const g = makeGame('lab', '2024', 7);
    // the retiree served two spells as PM
    g.pmHistory.push({ characterId: 'player', name: 'Test MP', partyId: 'lab', startDay: g.day, endDay: g.day + 700 });
    g.pmHistory.push({ characterId: 'player', name: 'Test MP', partyId: 'lab', startDay: g.day + 1500, endDay: g.day + 2000 });
    g.day += 2200;
    expect(buildLegacy(g).pmStints).toBe(2); // the retiree's own legacy still counts them

    const input: CreationInput = {
      name: 'The Heir', gender: 'm', age: 33, region: 'yorkshire',
      background: 'teacher', partyId: 'lab',
      avatar: { skin: 0, hairStyle: 0, hairColour: 0, eyes: 0, brows: 0, outfit: 0, outfitColour: 0, accessory: 0, bg: 0 },
      era: '2024',
    };
    continueAsProtegeCore(g, new Rng(3), input);

    // the mentor's tenures are re-attributed off 'player' and kept in the mentor record
    expect(g.pmHistory.some((t) => t.characterId === 'player')).toBe(false);
    expect(g.mentors![0].pmTenures.length).toBe(2);
    // the fresh protégé starts with a clean slate — no inherited PM time
    const legacy = buildLegacy(g);
    expect(legacy.pmStints).toBe(0);
    expect(legacy.yearsAsPM).toBe(0);
  });
});
