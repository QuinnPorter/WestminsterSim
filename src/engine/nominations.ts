import { GameState, OfficeId } from '../types/game';
import { chamberOf } from '../data/chambers';
import { cabinetOfficesFor } from '../data/offices';
import { Rng, clamp } from './rng';

/**
 * Getting onto the ballot. A leadership candidate needs the names of a share of
 * their own MPs before the first vote is cast, and somebody with a thin base can
 * be stopped there.
 */

/** the bar in a big parliamentary party, and in a middling one */
const BIG_PARTY = 100;
const BIG_SHARE = 0.15;
const SMALL_SHARE = 0.1;
/** below this everyone knows everyone, and no names are asked for */
const TINY_PARTY = 10;

/** how many names a candidate in the player's party must find; 0 for none.
 *  Stormont's parties keep their own rules. */
export function nominationsNeeded(state: GameState): number {
  const seats = state.seats[state.player.partyId] ?? 0;
  if (seats < TINY_PARTY || chamberOf(state.arena).jointExecutive) return 0;
  return Math.max(2, Math.ceil(seats * (seats >= BIG_PARTY ? BIG_SHARE : SMALL_SHARE)));
}

/** the names the player can count on, from their support in the party (0-100).
 *  About 50 is a coin toss in a big party: the front bench usually gets there,
 *  a backbencher without a following does not. */
export function nominationsGathered(state: GameState, rng: Rng, support: number): number {
  const seats = state.seats[state.player.partyId] ?? 0;
  return Math.round(seats * clamp((support - 24) * 0.006 + rng.normal(0, 0.025), 0.01, 0.6));
}

/** what one last push brings in: an old favour, or the promise of a job */
export function nominationPush(state: GameState, rng: Rng, how: 'favour' | 'promise'): number {
  const seats = state.seats[state.player.partyId] ?? 0;
  const share = how === 'favour' ? 0.05 + rng.next() * 0.05 : 0.04 + rng.next() * 0.05;
  return Math.max(1, Math.round(seats * share));
}

/** the colleague with names to bring who could be promised a job, and the job */
export function nominationBroker(state: GameState, rivals: string[]): { id: string; officeId: OfficeId } | null {
  const offices = cabinetOfficesFor(state.arena ?? 'uk');
  const officeId = offices.includes('sos_home') ? 'sos_home' : offices[0];
  const broker = Object.values(state.characters)
    .filter((c) => c.active && c.partyId === state.player.partyId && c.id !== 'player'
      && c.officeId !== 'leader' && c.officeId !== officeId && !rivals.includes(c.id))
    .sort((a, b) => b.competence - a.competence || (a.id < b.id ? -1 : 1))[0];
  return broker && officeId ? { id: broker.id, officeId } : null;
}
