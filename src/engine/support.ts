import { Era, GameDay, GameState, PartyId, PublicSupport } from '../types/game';
import { PARLIAMENTS } from '../data/parliaments';
import { PARTIES, isMajorIn, partyNameIn } from '../data/parties';
import { normalisedShares } from '../generation/constituency';
import { Rng, clamp } from './rng';
import { neighbourWeight, SHARE_FLOOR, shiftVote } from './voteFlow';

/**
 * The slow tide under the Westminster polls. A poll wanders from week to week but
 * always settles back toward what a party can count on, and until now that was its
 * last result, held close to the opening year's. Here each party's underlying
 * support drifts over the years, a leader adds or costs a little, and once in a
 * long while the ground shifts under a party that has had it coming.
 *
 * Westminster only, and all of it on a stream of its own, so the chamber's draws
 * never move for its sake.
 */

const SUPPORT_SALT = 0x5355; // 'SU'
const QUARTER = 91;

/** how far support wanders in a quarter (sd, for a party on 35%) */
const DRIFT_SD = 0.016;
/** the pull back toward the opening era's shares each quarter: weak, so the era
 *  colours a career without deciding it */
const DRIFT_PULL = 0.03;
/** the smaller parties rise and fall further, for their size, than the big two:
 *  the two-party system holds, but who stands third in it is open */
const MAJOR_DRIFT = 0.75;
const MINOR_DRIFT = 1.35;
/** a party of one nation drifts by less: every point is eleven in Scotland */
const REGIONAL_DRIFT = 0.5;
/** polls settle on this much of the last result, and the rest on the tide */
export const LAST_RESULT_WEIGHT = 0.35;

/** the most a leader is worth, in either direction (0..1 scale) */
export const LEADER_APPEAL_MAX = 0.015;

/** realignments: size (total, 0..1), length in quarters, and the least time apart */
const REALIGN_MIN = 0.03;
const REALIGN_MAX = 0.08;
const REALIGN_QUARTERS = 6;
export const REALIGN_GAP_DAYS = 8 * 365;
/** of what the losing party sheds, the part that goes to the party that gains */
const REALIGN_TO_GAINER = 0.7;
/** a realignment never takes a party below this part of its era's share */
const REALIGN_FLOOR = 0.35;

/** the chance a trigger sets one off */
const JUNIOR_PARTNER_PER_QUARTER = 0.06;
const JUNIOR_PARTNER_GRACE_DAYS = 365;
const LONG_GOVERNMENT_TERMS = 3;
const LONG_GOVERNMENT_CHANCE = 0.45;
const DISGRACE_CHANCE = 0.3;

const sizeScale = (share: number) => {
  const p = clamp(share, 0.005, 0.95);
  return Math.sqrt(p * (1 - p)) / Math.sqrt(0.35 * 0.65);
};
const isRegional = (p: PartyId) => (PARTIES[p]?.contestsRegions.length ?? 9) < 3;

/** fresh support for a Commons, on its own stream. `seed` is read, never drawn from. */
export function seedSupport(
  shares: Partial<Record<PartyId, number>>, seed: number, day: GameDay
): PublicSupport {
  return {
    shares: normalisedShares(shares, Object.keys(shares) as PartyId[]),
    lastStep: day,
    rngState: (seed ^ SUPPORT_SALT) >>> 0,
  };
}

/** Support for a career saved before it was tracked: where its last election left
 *  the parties, except that the SNP and Plaid, which the old model wore away to
 *  nothing, get back the footing their era gave them. */
export function supportForOldSave(
  last: Partial<Record<PartyId, number>>, era: Era, seed: number, day: GameDay
): PublicSupport {
  const baseline = PARLIAMENTS[era].baselineShares;
  const shares = { ...last };
  for (const p of Object.keys(baseline) as PartyId[]) {
    if (isRegional(p) || shares[p] === undefined) shares[p] = baseline[p];
  }
  return seedSupport(shares, seed, day);
}

/** Start a realignment, if the last one is far enough back. */
function begin(state: GameState, support: PublicSupport, rng: Rng, from: PartyId, day: GameDay): boolean {
  if (support.realignment) return false;
  if (support.lastRealignment !== undefined && day - support.lastRealignment < REALIGN_GAP_DAYS) return false;
  // whoever is next door picks up the pieces; a big neighbour is likelier, not certain
  const heirs = (Object.keys(support.shares) as PartyId[])
    .filter((p) => p !== from && !isRegional(p) && neighbourWeight(from, p) > 0);
  if (heirs.length === 0) return false;
  const to = rng.pickWeighted(heirs, (p) => neighbourWeight(from, p) * Math.sqrt(support.shares[p] ?? 0));
  const size = REALIGN_MIN + rng.next() * (REALIGN_MAX - REALIGN_MIN);
  support.realignment = { from, to, step: size / REALIGN_QUARTERS, left: REALIGN_QUARTERS };
  support.lastRealignment = day;
  state.history.push({
    kind: 'event', date: day,
    headline: `Voters turn away from ${withThe(from)}, and ${withThe(to)} ${PLURAL.has(to) ? 'are' : 'is'} the first to gain`,
  });
  return true;
}

const PLURAL = new Set<PartyId>(['con', 'ld', 'green']);
function withThe(p: PartyId): string {
  const name = p === 'con' ? 'Conservatives' : p === 'ld' ? 'Liberal Democrats' : p === 'green' ? 'Greens' : null;
  return name ? `the ${name}` : partyNameIn(p, 'uk');
}

/** Run support forward to `toDay`, a quarter at a time. */
export function stepSupport(
  state: GameState, baseline: Partial<Record<PartyId, number>>, ballot: PartyId[], toDay: GameDay
): void {
  const support = state.polling.support;
  if (!support) return;
  const rng = new Rng(support.rngState);
  const base = normalisedShares(baseline, ballot);
  const g = state.government;
  while (support.lastStep + QUARTER <= toDay) {
    support.lastStep += QUARTER;
    // the junior partner in a coalition pays for it
    if (g.arrangement === 'coalition' && g.coalitionPartner
      && support.lastStep - state.parliamentStart > JUNIOR_PARTNER_GRACE_DAYS
      && rng.chance(JUNIOR_PARTNER_PER_QUARTER)) {
      begin(state, support, rng, g.coalitionPartner, support.lastStep);
    }
    const r = support.realignment;
    if (r) {
      const have = support.shares[r.from] ?? 0;
      const step = Math.min(r.step, Math.max(0, have - REALIGN_FLOOR * (base[r.from] ?? 0)));
      support.shares[r.to] = (support.shares[r.to] ?? 0) + step * REALIGN_TO_GAINER;
      support.shares[r.from] = have - step * REALIGN_TO_GAINER;
      shiftVote(support.shares, ballot, r.from, -step * (1 - REALIGN_TO_GAINER));
      if (--r.left <= 0) delete support.realignment;
    }
    for (const p of ballot) {
      const now = Math.max(SHARE_FLOOR, support.shares[p] ?? base[p] ?? SHARE_FLOOR);
      support.shares[p] = now;
      const reach = isRegional(p) ? REGIONAL_DRIFT : isMajorIn(p, 'uk') ? MAJOR_DRIFT : MINOR_DRIFT;
      const sd = DRIFT_SD * reach * sizeScale(now);
      shiftVote(support.shares, ballot, p, rng.normal(0, sd) + DRIFT_PULL * ((base[p] ?? 0) - now));
    }
  }
  support.rngState = rng.state;
}

/** a government that had been in for years has just been thrown out */
export function realignAfterDefeat(state: GameState, party: PartyId, terms: number): void {
  if (terms >= LONG_GOVERNMENT_TERMS) roll(state, party, LONG_GOVERNMENT_CHANCE);
}

/** a Prime Minister has gone in disgrace, or been brought down mid-term */
export function realignAfterDisgrace(state: GameState, party: PartyId): void {
  roll(state, party, DISGRACE_CHANCE);
}

function roll(state: GameState, party: PartyId, chance: number): void {
  const support = state.polling.support;
  if (!support || (state.arena ?? 'uk') !== 'uk' || support.shares[party] === undefined) return;
  const rng = new Rng(support.rngState);
  if (rng.chance(chance)) begin(state, support, rng, party, state.day);
  support.rngState = rng.state;
}

/** What a party's leader adds to its support, or costs it (0..1 scale). Read off
 *  their competence and manner, so it needs no draw and an old save already has
 *  it. The player earns their party's polls on the cards instead, so counts for
 *  nothing here. */
export function leaderAppeal(state: GameState, party: PartyId): number {
  const g = state.government;
  const id = party === g.governingParty ? g.pmId
    : party === g.oppositionParty ? g.loId
      : party === state.player.partyId && state.player.officeId === 'leader' ? 'player'
        : Object.values(state.characters).find((c) => c.active && c.partyId === party && c.officeId === 'leader')?.id;
  const c = id && id !== 'player' ? state.characters[id] : undefined;
  if (!c || c.partyId !== party) return 0;
  const manner = (c.traits.includes('charming') ? 0.006 : 0) + (c.traits.includes('principled') ? 0.002 : 0)
    - (c.traits.includes('dull') ? 0.006 : 0) - (c.traits.includes('ruthless') ? 0.002 : 0);
  const raw = clamp((c.competence - 60) / 20 * 0.01 + manner, -LEADER_APPEAL_MAX, LEADER_APPEAL_MAX);
  // a point and a half is a third of a small party's vote: scale it to size
  const share = state.polling.support?.shares[party] ?? 0;
  return isMajorIn(party, 'uk') ? raw : raw * sizeScale(share) * (isRegional(party) ? REGIONAL_DRIFT : 1);
}

/** where the Westminster polls settle: the tide, a memory of the last result, and
 *  the leaders */
export function supportFundamentals(
  state: GameState, last: Partial<Record<PartyId, number>>, ballot: PartyId[]
): Partial<Record<PartyId, number>> {
  const tide = state.polling.support!.shares;
  const out: Partial<Record<PartyId, number>> = {};
  for (const p of ballot) {
    out[p] = LAST_RESULT_WEIGHT * (last[p] ?? tide[p] ?? SHARE_FLOOR)
      + (1 - LAST_RESULT_WEIGHT) * (tide[p] ?? SHARE_FLOOR);
  }
  for (const p of ballot) {
    const appeal = leaderAppeal(state, p);
    if (appeal !== 0) shiftVote(out, ballot, p, appeal);
  }
  return out;
}
