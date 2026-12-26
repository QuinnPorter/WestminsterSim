import { describe, expect, it } from 'vitest';
import { Era, GameState, PartyId } from '../../types/game';
import { PARLIAMENTS } from '../../data/parliaments';
import { populistPartyForEra } from '../../data/parties';
import { createNewGame } from '../newGame';
import { regionalLeans } from '../election';
import { Rng } from '../rng';

const ERAS: Era[] = ['2010', '2015', '2017', '2019', '2024'];

function newGame(era: Era, seed: number): GameState {
  return createNewGame({
    name: 'Map Subject', gender: 'f', age: 38, region: 'london', background: 'lawyer',
    partyId: era === '2024' ? 'lab' : 'con',
    avatar: { skin: 0, hairStyle: 0, hairColour: 0, eyes: 0, brows: 0, outfit: 0, outfitColour: 0, accessory: 0, bg: 0 },
    era, seed,
  });
}
const gb = (g: GameState) => g.seatMap.filter((s) => s.region !== 'ni' && s.winner !== 'spk');

describe('the Great Britain seat map', () => {
  for (const era of ERAS) {
    it(`implies the vote ${era} really cast`, () => {
      const target = PARLIAMENTS[era].baselineShares;
      const total = Object.values(target).reduce((a, b) => a + (b ?? 0), 0);
      const seats = gb(newGame(era, 21));
      for (const p of Object.keys(target) as PartyId[]) {
        const implied = seats.reduce((a, s) => a + (s.shares[p] ?? 0), 0) / seats.length;
        expect(Math.abs(implied - (target[p] ?? 0) / total), `${p} in ${era}`).toBeLessThan(0.02);
      }
    });

    it(`starts every ${era} member at least a point ahead`, () => {
      for (const seed of [3, 14, 59]) {
        for (const s of gb(newGame(era, seed))) {
          const best = Math.max(...Object.entries(s.shares)
            .filter(([p]) => p !== s.winner).map(([, v]) => v ?? 0));
          expect((s.shares[s.winner] ?? 0) - best).toBeGreaterThan(0.0099);
          expect(s.base).toEqual(s.shares);
        }
      }
    });
  }

  it('spreads a populist vote more evenly than a targeted one', () => {
    const seats = gb(newGame('2024', 8));
    const spread = (p: PartyId) => {
      const v = seats.filter((s) => s.winner !== p && s.shares[p] !== undefined).map((s) => s.shares[p]!);
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) / mean;
    };
    expect(spread(populistPartyForEra('2024')!)).toBeLessThan(spread('ld') * 0.75);
  });
});

describe('regional swings', () => {
  it('differ by region, cancel out across the country and take no draw', () => {
    const g = newGame('2019', 4);
    const rng = new Rng(99);
    const before = rng.state;
    const leans = regionalLeans(g, PARLIAMENTS['2019'].baselineShares, {}, rng);
    expect(rng.state).toBe(before);
    expect(leans.ni).toBeUndefined();
    const seats = g.seatMap.filter((s) => s.region !== 'ni');
    for (const p of ['con', 'lab', 'ld'] as PartyId[]) {
      const net = seats.reduce((a, s) => a + (leans[s.region]?.[p] ?? 0), 0) / seats.length;
      expect(net).toBeCloseTo(0, 9);
      const moves = Object.values(leans).map((l) => l?.[p] ?? 0);
      expect(Math.max(...moves) - Math.min(...moves)).toBeGreaterThan(0.005);
    }
  });

  it('leave out the parties that stand in one nation', () => {
    const g = newGame('2019', 4);
    const leans = regionalLeans(g, PARLIAMENTS['2019'].baselineShares, { snp: 0.09, pc: 0.06 }, new Rng(1));
    expect(leans.scotland?.snp).toBeUndefined();
    expect(leans.wales?.pc).toBeUndefined();
  });
});
