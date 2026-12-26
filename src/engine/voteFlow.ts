import { PartyId } from '../types/game';

/**
 * Where a party's votes come from, and where they go. When the Conservatives slip
 * it is mostly their neighbours who gain, and only partly everyone else. Used for
 * the Westminster poll alone: the Northern Ireland ballot and the devolved
 * chambers have their own politics and keep an even spread.
 */

/** how readily voters pass between two parties; an absent pair is not a route.
 *  Written from the party that moves, and only the relative sizes matter. */
const NEIGHBOURS: Partial<Record<PartyId, Partial<Record<PartyId, number>>>> = {
  con: { ukip: 3, brexit: 3, reform: 3, lab: 2.5, ld: 2.5 },
  lab: { con: 2.5, ld: 2.5, green: 2.5, snp: 1.2, pc: 0.3, ukip: 1, brexit: 1, reform: 1 },
  ld: { con: 2.5, lab: 3, green: 1.5 },
  green: { lab: 3, ld: 2 },
  snp: { lab: 3, con: 1, ld: 0.5 },
  pc: { lab: 3, con: 0.7 },
  ukip: { con: 3, lab: 1.2 },
  brexit: { con: 3, lab: 1.2 },
  reform: { con: 3, lab: 1.2 },
};

/** the part of a move that passes between neighbours; the rest comes from or goes
 *  to every party in proportion to its size, so no vote is fully locked away */
export const NEIGHBOUR_SHARE = 0.6;
/** the least a polled party is ever left with */
export const SHARE_FLOOR = 0.004;

export function neighbourWeight(from: PartyId, to: PartyId): number {
  return NEIGHBOURS[from]?.[to] ?? 0;
}

/** Move `party` by `delta` (0..1 scale, either sign) and take the other side of
 *  the move out of the rest of the ballot, mostly out of its neighbours. The
 *  ballot is mutated and still sums to one. */
export function shiftVote(
  shares: Partial<Record<PartyId, number>>, ballot: PartyId[], party: PartyId, delta: number
): void {
  const before = shares[party] ?? 0;
  const moved = Math.max(SHARE_FLOOR, before + delta) - before;
  // a neighbour's pull grows with its size, but slower: a small party next door
  // still takes a real slice
  let nearTotal = 0;
  let sizeTotal = 0;
  for (const q of ballot) {
    if (q === party) continue;
    nearTotal += neighbourWeight(party, q) * Math.sqrt(shares[q] ?? 0);
    sizeTotal += shares[q] ?? 0;
  }
  const near = nearTotal > 0 ? NEIGHBOUR_SHARE : 0;
  let total = 0;
  for (const q of ballot) {
    const v = shares[q] ?? 0;
    if (q === party) {
      shares[q] = before + moved;
    } else {
      const byNeighbour = nearTotal > 0 ? neighbourWeight(party, q) * Math.sqrt(v) / nearTotal : 0;
      const bySize = sizeTotal > 0 ? v / sizeTotal : 0;
      shares[q] = Math.max(SHARE_FLOOR, v - moved * (near * byNeighbour + (1 - near) * bySize));
    }
    total += shares[q] ?? 0;
  }
  if (total > 0) for (const q of ballot) shares[q] = (shares[q] ?? 0) / total;
}
