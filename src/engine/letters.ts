import { GameState } from '../types/game';
import { chamberOf } from '../data/chambers';
import { PARTIES } from '../data/parties';
import { calibratedPolling } from './polling';
import { Rng, clamp } from './rng';

/**
 * Letters of no confidence. A player who leads a party is judged by their own
 * MPs all the time: discontent builds from bad polls, rebellions, scandal, a weak
 * front bench and sheer length of service, and drains when things go well. When
 * enough of them have written in there is a vote, and a leader who cannot carry
 * half the room is out.
 *
 * The number is never shown. The player reads it off the headlines and the cards.
 * Stormont's parties keep their own way of removing a leader (see `usesLetters`).
 */

/** discontent at which the letters force a vote */
const LETTERS_DUE = 42;
/** where the talk starts, and where it turns into a plot */
const MURMURS = 15;
const PLOTTING = 29;
/** no vote so soon after taking over, or after winning one */
const GRACE_DAYS = 270;
export const VOTE_COOLDOWN_DAYS = 365;
/** a leader who only just carried a vote is weak for this long */
const WOUND_DAYS = 365;
/** below this share of the vote a win is no more than survival */
export const CLEAR_WIN = 60;
/** no vote with an election this close: the party holds its breath */
const ELECTION_TRUCE_DAYS = 60;

/** the poll share a Prime Minister is expected to hold, on Westminster's scale */
const PM_POLLS = 34;

/** below this many seats there is no parliamentary party to speak of, and it is the
 *  wider party that grumbles about its leader and votes on them */
const SMALL_PARTY = 10;
export function votedOnByMps(state: GameState): boolean {
  return (state.seats[state.player.partyId] ?? 0) >= SMALL_PARTY;
}

export function usesLetters(state: GameState): boolean {
  return !chamberOf(state.arena).jointExecutive;
}

/** the running count for this leadership; a new one starts from nothing, and so
 *  does a leader in a save from before the letters were counted */
function pressureOf(state: GameState) {
  const since = state.player.officeSinceDay ?? state.parliamentStart;
  const held = state.player.leaderPressure;
  if (held && held.since === since) return held;
  return (state.player.leaderPressure = { since, discontent: 0, lastDay: state.day, hint: 0 });
}

const flag = (state: GameState, key: string) => state.player.flags[key] as number | undefined;

/** a leader crowned without a real contest (a coronation or a squeezed-out challenger)
 *  carries a soft, never-tested mandate: their authority frays faster until they have
 *  either survived a heave or won an election. Adds to the pressure that triggers one.
 *  Decays to nothing after ~2 years — by then they are a known quantity. */
export function softMandatePressure(state: GameState): number {
  const set = flag(state, '_softMandate');
  if (set === undefined) return 0;
  const age = state.day - set;
  if (age >= 730) return 0;
  return 10 * (1 - age / 730);
}

export function isWounded(state: GameState): boolean {
  const day = state.player.leaderPressure?.woundedDay;
  return day !== undefined && state.day - day < WOUND_DAYS;
}

/** how far the party has turned on the player as leader: 0 quiet, 1 murmurs, 2 a plot */
export function discontentStage(state: GameState): 0 | 1 | 2 {
  if (state.player.officeId !== 'leader' || !usesLetters(state)) return 0;
  const d = state.player.leaderPressure?.discontent ?? 0;
  return d >= PLOTTING ? 2 : d >= MURMURS ? 1 : 0;
}

export function easeDiscontent(state: GameState, by: number): void {
  if (state.player.officeId !== 'leader' || !usesLetters(state)) return;
  const p = pressureOf(state);
  p.discontent = clamp(p.discontent - by, 0, 100);
}

const isPm = (state: GameState) => state.government.pmId === 'player';

/** how far the polls fall short of what the party expects of this leader: a Prime
 *  Minister is measured against holding on to a majority, anyone else against the
 *  polls they were handed */
function pollGap(state: GameState): { below: number; slid: number } {
  const party = state.player.partyId;
  const scale = chamberOf(state.arena).pressureScale;
  const now = calibratedPolling(state, party);
  if (isPm(state)) return { below: Math.max(0, PM_POLLS - now), slid: 0 };
  const took = Math.min(PM_POLLS, (flag(state, '_leaderTookOverPolls') ?? now * scale) / scale);
  const major = party === state.government.oppositionParty;
  return { below: major ? Math.max(0, 28 - now) : 0, slid: Math.max(0, took - 2 - now) };
}

/** letters a year, before those that are quietly withdrawn */
function lettersPerYear(state: GameState, benchPressure: number): number {
  const tenure = (state.day - pressureOf(state).since) / 365;
  const { below, slid } = pollGap(state);
  const rate = 10
    + Math.min(30, Math.max(0, tenure - 2) * 6.5)
    + (isPm(state) ? below * 2.5 : slid * 2.5 + below * 1.2)
    + state.player.rebellionCount * 4
    + (state.player.flags.scandal ? 18 : 0)
    + benchPressure
    + softMandatePressure(state)
    - (state.player.stats.partyStanding - 50) * 0.25;
  return isWounded(state) ? rate * 1.4 : rate;
}

/** Let time work on the parliamentary party, leaving a headline when the mood
 *  turns. `benchPressure` is what the front bench adds or takes away. Returns true
 *  when the letters force a vote. */
export function stepDiscontent(state: GameState, benchPressure: number): boolean {
  const p = pressureOf(state);
  const years = clamp(state.day - p.lastDay, 0, 120) / 365;
  p.lastDay = state.day;
  // a leader who has named the day has bought a truce until it comes
  if (flag(state, '_pledgeResignBy') !== undefined) return false;
  p.discontent = clamp(
    p.discontent + (lettersPerYear(state, benchPressure) - 0.2 * p.discontent) * years, 0, 100
  );
  const stage = discontentStage(state);
  if (stage > p.hint) state.history.push({ kind: 'event', date: state.day, headline: hint(state, stage) });
  // a mood that passes can be news again when it comes back
  p.hint = p.discontent < MURMURS * 0.6 ? 0 : Math.max(p.hint, stage);

  return p.discontent >= LETTERS_DUE
    && state.day - p.since >= GRACE_DAYS
    && state.day >= (flag(state, '_coupCooldownUntil') ?? 0)
    && state.nextElectionBy - state.day > ELECTION_TRUCE_DAYS;
}

function hint(state: GameState, stage: number): string {
  const party = PARTIES[state.player.partyId].shortName;
  const byMps = votedOnByMps(state);
  const members = byMps ? chamberOf(state.arena).members : 'activists';
  const lines = stage >= 2
    ? [
        `Allies of ${state.player.name} insist the numbers for a challenge are not there`,
        `${party} plotters are reported to be close to forcing a vote on ${state.player.name}`,
        `Letters are going in against ${state.player.name}, say ${party} rebels`,
      ]
    : [
        `Some ${party} ${members} are grumbling about ${state.player.name}'s leadership`,
        `A former ${party} frontbencher says ${state.player.name} "needs to show us the plan"`,
        `${party} ${byMps ? 'whips' : 'officials'} play down talk of unrest over ${state.player.name}`,
      ];
  return lines[Math.floor(state.day / 7) % lines.length];
}

/** The share of their own MPs who back the leader in a vote, 0-100. Standing in the
 *  party counts for most, then the polls; a leader who has been there a long time,
 *  only just survived the last one, broke their word or has just lost an election
 *  starts behind. */
export function confidenceShare(
  state: GameState, rng: Rng,
  { campaign, broken = false, seatsGained }: { campaign: number; broken?: boolean; seatsGained?: number }
): number {
  const s = state.player.stats;
  const p = pressureOf(state);
  const { below, slid } = pollGap(state);
  const tenure = (state.day - p.since) / 365;
  const recentWound = p.woundedDay !== undefined && state.day - p.woundedDay < 2 * WOUND_DAYS;
  return clamp(
    39
      + 0.45 * (s.partyStanding - 50) + 0.15 * (s.profile - 50) + 0.1 * (s.competence - 50)
      - 1.3 * (isPm(state) ? below : Math.max(below, slid))
      - 1.8 * Math.max(0, tenure - 4)
      - (recentWound ? 5 : 0)
      - (broken ? 14 : 0)
      - (seatsGained === undefined ? 0 : defeatPenalty(state, seatsGained))
      + campaign + rng.normal(0, 8),
    4, 97
  );
}

/** losing an election costs a leader dear, and less if the party moved forward */
function defeatPenalty(state: GameState, seatsGained: number): number {
  const chamber = Object.values(state.seats).reduce((t, n) => t + n, 0) || 650;
  return clamp(12 - seatsGained * (650 / chamber) * 0.06, 5, 16);
}

/** the leader carried the vote: safe for a year, but a narrow win leaves a mark */
export function surviveVote(state: GameState, share: number): void {
  const p = pressureOf(state);
  const narrow = share < CLEAR_WIN;
  p.discontent = narrow ? 22 : 8;
  p.hint = narrow ? 1 : 0;
  if (narrow) p.woundedDay = state.day;
  else delete p.woundedDay;
  state.player.flags._coupCooldownUntil = state.day + VOTE_COOLDOWN_DAYS;
}

/** a leader who takes the party into office, or keeps it there, is forgiven a good deal */
export function clearTheAir(state: GameState): void {
  const p = pressureOf(state);
  p.discontent *= 0.3;
  p.hint = 0;
  delete p.woundedDay;
}

