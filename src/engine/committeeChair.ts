import { GameState } from '../types/game';
import { committeeChairNoun, committeeNameFor } from '../data/committees';

export type ChairEnd = 'tookOffice' | 'becameLeader' | 'leftChamber' | 'lostSeat' | 'votedOut' | 'resigned';

const DEPARTURE: Partial<Record<ChairEnd, string>> = {
  tookOffice: 'to take office',
  becameLeader: 'to lead the party',
  leftChamber: 'on leaving the chamber',
};

/** relinquish the chair (on taking office, winning the leadership, moving
 *  chamber, losing the seat, or being voted out) */
export function clearCommitteeChair(state: GameState, reason: ChairEnd): void {
  const dept = state.player.committeeChair;
  if (!dept) return;
  state.player.committeeChair = null;
  delete state.player.flags._committeeChair;
  // close the concurrent tenure span in the career timeline
  state.history.push({ kind: 'committeeTenure', date: state.day, action: 'end', dept });
  if (DEPARTURE[reason]) {
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${state.player.name} stands down as ${committeeChairNoun(state.arena)} of the ${committeeNameFor(dept, state.arena)} ${DEPARTURE[reason]}`,
    });
  }
}

/** a chair is a backbencher: any office held alongside one is left over from a
 *  save written before the leadership and the Speakership gave it up */
export function reconcileCommitteeChair(state: GameState): void {
  if (state.player.committeeChair && state.player.officeId !== null) {
    clearCommitteeChair(state, state.player.officeId === 'leader' ? 'becameLeader' : 'tookOffice');
  }
}
