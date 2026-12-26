import { describe, expect, it } from 'vitest';
import { Era, GameState, PartyId } from '../../types/game';
import { PARTIES } from '../../data/parties';
import { createNewGame } from '../newGame';
import { runElection } from '../election';
import { updatePolling } from '../polling';
import { nextStep } from '../scheduler';
import { initCalendar } from '../calendar';
import { acknowledgeElectionCore, continueCore, resolveChoiceCore } from '../turn';
import { Rng } from '../rng';

/**
 * The Commons random stream is pinned.
 *
 * Every Westminster career is a deterministic function of its seed. The balance
 * suite (`electionBalance.test.ts`) was tuned against that stream on fixed seeds,
 * with thin margins, so an engine change that consumes one more or one fewer
 * random number on a Commons tick re-rolls thousands of career-years and can
 * trip those thresholds for reasons that have nothing to do with balance.
 *
 * Two pins move only when the seat model itself is redesigned:
 *   - creation: the generated GB seat map and the PRNG state after `createNewGame`;
 *   - the first count: the GB seats, the GB vote and the PRNG state after the
 *     first general election is run straight from a fresh game. Northern Ireland
 *     is the last region in every matrix, so the state after the count asserts
 *     the exact number of draws made for NI seats too.
 * They held from before the Northern Ireland work (`314f7df`) until the election
 * model was reworked: regional parties' votes recorded as cast, a seat map
 * dressed to the real national vote, softer amplifiers and regional swings.
 * They were reset with that work, commit by commit, and are frozen again now.
 * The new model takes no draw from the chamber's stream at creation, so the PRNG
 * half of the creation pin did not move.
 *
 * The third pin, a twelve-year career, follows the whole simulation and so moves
 * whenever the world's results change. It may be re-baselined by the commit that
 * changes them, whose message says what model change justified it, with
 * `electionBalance.test.ts` green as the gate.
 *
 * NI seats and the parties that stand only in NI are left out of every hash on
 * purpose: their ballot moves them on its own stream, and that is allowed.
 *
 * To capture a pin for a new seed or era, run the test with the entry absent:
 * the assertion message carries the computed hash.
 */

const SEEDS = [11, 23, 37];
const ERAS: Era[] = ['2010', '2015', '2017', '2019', '2024'];

/** parties whose seats live in Northern Ireland, plus independents (the only
 *  independents in any starting matrix sit in NI seats) */
const niOnly = (p: PartyId): boolean => p === 'ind' || PARTIES[p].contestsRegions.includes('ni');

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function round(x: number | undefined): number {
  return Math.round((x ?? 0) * 1e6) / 1e6;
}

function gbShares(shares: Partial<Record<PartyId, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of Object.keys(shares).sort() as PartyId[]) {
    if (niOnly(p)) continue;
    out[p] = round(shares[p]);
  }
  return out;
}

function newGame(seed: number, era: Era): GameState {
  const partyId: PartyId = era === '2024' ? 'lab' : 'con';
  return createNewGame({
    name: 'Pin Subject', gender: 'f', age: 38, region: 'london', background: 'lawyer',
    partyId,
    avatar: { skin: 0, hairStyle: 0, hairColour: 0, eyes: 0, brows: 0, outfit: 0, outfitColour: 0, accessory: 0, bg: 0 },
    era, seed,
  });
}

function gbSeatRows(game: GameState) {
  return game.seatMap
    .filter((s) => s.region !== 'ni')
    .map((s) => ({ id: s.id, name: s.name, region: s.region, winner: s.winner, shares: gbShares(s.shares) }));
}

function creationHash(game: GameState): string {
  return fnv1a(JSON.stringify({ seats: gbSeatRows(game), rngState: game.rngState }));
}

/** run the first general election straight from a fresh game */
function firstCountHash(game: GameState): string {
  const rng = new Rng(game.rngState);
  game.day = game.nextElectionBy;
  updatePolling(game, rng, game.day);
  const { result } = runElection(game, rng);
  return fnv1a(JSON.stringify({
    seats: gbSeatRows(game),
    standings: gbShares(result.seats as Partial<Record<PartyId, number>>),
    voteShares: gbShares(result.voteShares),
    polling: gbShares(game.polling.shares),
    rngState: rng.state,
  }));
}

/** the same policy `simulateCareer` uses, kept local so the pin does not move
 *  when that helper's reporting changes */
function runCareer(game: GameState, years: number): void {
  initCalendar(game);
  const rng = new Rng(game.rngState);
  nextStep(game, rng);
  const endDay = game.startDay + years * 365;
  let steps = 0;
  while (!game.gameOver && game.day < endDay && steps < years * 40) {
    steps++;
    if (game.pendingElectionId) { acknowledgeElectionCore(game, rng); continue; }
    const card = game.currentCard;
    if (!card) {
      nextStep(game, rng);
      if (!game.currentCard && !game.pendingElectionId && !game.gameOver) {
        throw new Error(`engine stalled on day ${game.day}`);
      }
      continue;
    }
    const choice = rng.chance(0.65) ? 0 : rng.int(0, card.choices.length - 1);
    resolveChoiceCore(game, rng, choice);
    continueCore(game, rng);
  }
  game.rngState = rng.state;
}

function careerHash(game: GameState): string {
  const elections = Object.values(game.elections)
    .sort((a, b) => a.date - b.date)
    .map((e) => ({
      date: e.date,
      seats: gbShares(e.seats as Partial<Record<PartyId, number>>),
      voteShares: gbShares(e.voteShares),
      governingParty: e.governingParty,
      outcome: e.outcome,
      playerHeldSeat: e.playerHeldSeat,
      playerShare: round(e.playerResult?.candidates.find((c) => c.partyId === game.player.partyId)?.share),
    }));
  const tail = {
    day: game.day,
    rngState: game.rngState,
    officeId: game.player.officeId,
    stats: game.player.stats,
    governing: game.government.governingParty,
    opposition: game.government.oppositionParty,
    arrangement: game.government.arrangement,
    polling: gbShares(game.polling.shares),
  };
  return fnv1a(JSON.stringify({ elections, tail }));
}

/** Reset once, with the election model rework: see the file comment. */
const PINNED_CREATION: Record<string, string> = {
  '2010/11': '9c905cf4', '2010/23': 'b649082e', '2010/37': 'b8c8e8ec',
  '2015/11': 'dfae6e43', '2015/23': 'fb3ce912', '2015/37': 'e0fc4a2f',
  '2017/11': '48e5e9c9', '2017/23': '1f03bcb3', '2017/37': '5df707c1',
  '2019/11': 'c1710416', '2019/23': '21070655', '2019/37': 'd30fa70b',
  '2024/11': '6bb3a76b', '2024/23': '7737cbf1', '2024/37': '5be76b49',
};
const PINNED_FIRST_COUNT: Record<string, string> = {
  '2010/11': '5d05dca4', '2010/23': '382e5876', '2010/37': 'dc308202',
  '2015/11': '9f37fea1', '2015/23': '1452c028', '2015/37': '3e517296',
  '2017/11': '59609e36', '2017/23': 'd7689a9a', '2017/37': '2fbc0738',
  '2019/11': '68a9f8eb', '2019/23': '5957c680', '2019/37': 'c3feef07',
  '2024/11': '50e05a4f', '2024/23': '6547a9b8', '2024/37': '8a7167bd',
};

/** the twelve-year career. Re-baselined: see the file comment. */
const PINNED_CAREER: Record<string, string> = {
  '2010/11': 'ef7bf755', '2010/23': '80b0cce4', '2010/37': '49a68ef1',
  '2015/11': '2757eb2b', '2015/23': 'f45e8917', '2015/37': '9495bdec',
  '2017/11': '54ffb2cd', '2017/23': '61f64b72', '2017/37': '69a1f001',
  '2019/11': 'f9302a7e', '2019/23': '6d1522a9', '2019/37': '423ba161',
  '2024/11': 'f20b2d2c', '2024/23': 'e4b6cc34', '2024/37': 'fc95ad6f',
};

describe('the Commons random stream is pinned', () => {
  for (const era of ERAS) {
    for (const seed of SEEDS) {
      const key = `${era}/${seed}`;
      it(`creation is unchanged for ${key}`, () => {
        const h = creationHash(newGame(seed, era));
        expect(h, `creation ${key} is ${h}`).toBe(PINNED_CREATION[key]);
      });
      it(`the first count is unchanged for ${key}`, () => {
        const h = firstCountHash(newGame(seed, era));
        expect(h, `first count ${key} is ${h}`).toBe(PINNED_FIRST_COUNT[key]);
      });
      it(`a twelve-year career is unchanged for ${key}`, () => {
        const game = newGame(seed, era);
        runCareer(game, 12);
        const h = careerHash(game);
        expect(h, `career ${key} is ${h}`).toBe(PINNED_CAREER[key]);
      });
    }
  }
});
