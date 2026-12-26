import { CabinetPost, CaucusRole, Character, GameState, PartyId, Wing } from '../types/game';
import { PARTIES } from '../data/parties';
import { OFFICES } from '../data/offices';
import { establishedCaucus, foundingNames } from '../data/caucuses';
import { gainStat } from './effects';
import { characterName, getRelationship } from './relationships';
import { clamp } from './rng';

/**
 * Wings and caucuses: where a politician stands within their OWN party, and the
 * organised group a backbencher or junior minister may lead there.
 *
 * Deliberately a minor flavouring. Nothing here draws from the career's random
 * stream: an NPC's wing is read off their id and name, so a save from before
 * wings existed already has them and no pinned stream moves for their sake.
 */

export const WINGS: Wing[] = ['left', 'centre', 'right'];
export const WING_LABEL: Record<Wing, string> = { left: 'Left', centre: 'Centre', right: 'Right' };

const LEAN: Record<Wing, -1 | 0 | 1> = { left: -1, centre: 0, right: 1 };

/** chances (%) of left and centre — the rest are right — for someone picked by
 *  nobody in particular, or by a leader of the given wing */
const NEUTRAL_ODDS: [number, number] = [30, 40];
const LED_ODDS: Record<Wing, [number, number]> = {
  left: [40, 40], centre: [25, 50], right: [20, 40],
};

/** Does this party have wings at all? Left and right mean little to Northern
 *  Ireland's parties, and an independent has no party to be on a wing of. */
export function hasWings(party: PartyId): boolean {
  return party !== 'ind' && party !== 'spk' && !!PARTIES[party] && !PARTIES[party].designation;
}

/** a stable 0..99 roll for a character (FNV-1a over their id and name) */
function wingRoll(c: Pick<Character, 'id' | 'name'>): number {
  let h = 0x811c9dc5;
  for (const ch of `${c.id}:${c.name}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  // the low bits of FNV over near-identical ids are poorly mixed
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) % 100;
}

function rolledWing(c: Pick<Character, 'id' | 'name'>, [left, centre]: [number, number]): Wing {
  const r = wingRoll(c);
  return r < left ? 'left' : r < left + centre ? 'centre' : 'right';
}

export function wingOf(c: Character | undefined): Wing | null {
  if (!c || !hasWings(c.partyId)) return null;
  return c.wing ?? rolledWing(c, NEUTRAL_ODDS);
}

export function playerWing(state: GameState): Wing | null {
  return hasWings(state.player.partyId) ? state.player.wing ?? 'centre' : null;
}

/** the wing of a character id, 'player' included */
export function wingOfId(state: GameState, id: string | undefined): Wing | null {
  if (!id) return null;
  return id === 'player' ? playerWing(state) : wingOf(state.characters[id]);
}

/** a name with the wing after it, "Jane Smith (Left)"; just the name where the
 *  party has no wings */
export function withWing(state: GameState, id: string | undefined, name = characterName(state, id)): string {
  const wing = wingOfId(state, id);
  return wing ? `${name} (${WING_LABEL[wing]})` : name;
}

/** how far a knocked-out leadership candidate's MPs lean to `a` over `b` for the
 *  sake of their own wing: nothing where both share it, or neither does */
export function wingLean(state: GameState, fallen: string, a: string, b: string | undefined): number {
  const wing = wingOfId(state, fallen);
  if (!wing) return 0;
  return (Number(wingOfId(state, a) === wing) - Number(wingOfId(state, b) === wing)) * 0.08;
}

/** the wing of whoever leads a party in the live chamber */
export function leaderWing(state: GameState, party: PartyId): Wing | null {
  if (!hasWings(party)) return null;
  const g = state.government;
  if (party === g.governingParty) return wingOfId(state, g.pmId);
  if (party === g.oppositionParty) return wingOfId(state, g.loId);
  if (party === state.player.partyId) {
    if (state.player.officeId === 'leader') return playerWing(state);
    const own = getRelationship(state, 'leader')?.characterId;
    if (own) return wingOfId(state, own);
  }
  return wingOf(Object.values(state.characters).find(
    (c) => c.active && c.partyId === party && c.officeId === 'leader'));
}

// ---------- the front bench follows its leader, a little ----------

/** what sharing the leader's wing is worth when candidates for a post are scored */
export const SAME_WING_EDGE = 5;

export function wingEdge(c: Character, leader: Wing | null): number {
  return leader !== null && wingOf(c) === leader ? SAME_WING_EDGE : 0;
}

/** a newcomer brought on by a leader is a shade likelier to share their wing */
export function stampWing(c: Character, leader: Wing | null): void {
  if (leader !== null && hasWings(c.partyId)) c.wing = rolledWing(c, LED_ODDS[leader]);
}

/** the same, for the benches a chamber opens with: each party's own leader picked them */
export function stampOpeningBenches(world: Pick<GameState, 'characters' | 'government'>): void {
  const g = world.government;
  for (const [posts, leaderId] of [[g.cabinet, g.pmId], [g.shadowCabinet, g.loId]] as [CabinetPost[], string][]) {
    const leader = world.characters[leaderId];
    for (const post of posts) {
      const c = world.characters[post.characterId];
      if (c && !c.wing && leader && c.partyId === leader.partyId) stampWing(c, wingOf(leader));
    }
  }
}

export type BenchLean = 'left' | 'balanced' | 'right';

/** past this the team is said to lean. High enough that a new leader seldom
 *  tips an even-handed team on their own, low enough that one they have picked
 *  themselves usually shows it. */
const LEAN_THRESHOLD = 0.3;
const LEADER_WEIGHT = 0.25;

/** which way a front bench leans: its ministers' average, with the leader
 *  counted on top. A coalition partner's ministers are left out. */
export function benchLean(state: GameState, side: 'cabinet' | 'shadowCabinet'): BenchLean | null {
  const g = state.government;
  const party = side === 'cabinet' ? g.governingParty : g.oppositionParty;
  const head = wingOfId(state, side === 'cabinet' ? g.pmId : g.loId);
  if (!head || !hasWings(party)) return null;
  const wings = g[side]
    .filter((p) => (p.characterId === 'player' ? state.player.partyId : state.characters[p.characterId]?.partyId) === party)
    .map((p) => wingOfId(state, p.characterId))
    .filter((w): w is Wing => w !== null);
  if (wings.length === 0) return null;
  const mean = wings.reduce((s, w) => s + LEAN[w], 0) / wings.length;
  const lean = (1 - LEADER_WEIGHT) * mean + LEADER_WEIGHT * LEAN[head];
  return lean <= -LEAN_THRESHOLD ? 'left' : lean >= LEAN_THRESHOLD ? 'right' : 'balanced';
}

// ---------- the player and their leader ----------

/** What a new leader's wing adds to how they first regard the player: warmer
 *  for a shared wing, cooler for the opposite one, nothing where either is in
 *  the centre — so no wing is the better bet. Leading a caucus sharpens it. */
export function newLeaderWarmth(state: GameState, leaderId: string): number {
  const mine = playerWing(state);
  const theirs = wingOfId(state, leaderId);
  if (!mine || !theirs) return 0;
  return LEAN[mine] * LEAN[theirs] * (state.player.caucus ? 9 : 6) || 0;
}

/** the player and their leader are on opposite wings of the party */
export function opposedToLeader(state: GameState): boolean {
  const mine = playerWing(state);
  const theirs = wingOfId(state, getRelationship(state, 'leader')?.characterId);
  return !!mine && !!theirs && LEAN[mine] * LEAN[theirs] === -1;
}

// ---------- changing wing ----------

export const WING_CHANGE_INTEGRITY = 5;
const COOLDOWN_DAYS = 730;

/** how a change of wing stands: 'free' for a career that has never picked one
 *  (an older save, or a new party), 'cost' where it is paid for, 'wait' while
 *  the last change is too recent */
export function wingChangeTerms(state: GameState): 'free' | 'cost' | 'wait' {
  if (state.player.wing === undefined) return 'free';
  const last = state.player.flags._wingChangedDay;
  return typeof last === 'number' && state.day - last < COOLDOWN_DAYS ? 'wait' : 'cost';
}

export function setWing(state: GameState, wing: Wing): void {
  if (!hasWings(state.player.partyId) || wing === playerWing(state)) return;
  const terms = wingChangeTerms(state);
  if (terms === 'wait') return;
  if (terms === 'cost') {
    gainStat(state, 'integrity', -WING_CHANGE_INTEGRITY);
    state.player.flags._wingChangedDay = state.day;
  }
  endCaucus(state);
  // the old wing's gratitude does not follow you across
  delete state.player.flags._ledCaucusOf;
  state.player.wing = wing;
}

/** a new party is a new set of wings: back to the centre, with the pick open again */
export function resetWing(state: GameState): void {
  endCaucus(state);
  delete state.player.wing;
  delete state.player.flags._wingChangedDay;
}

// ---------- caucuses ----------

const MIN_SEATS = 15;
const MIN_PROFILE = 35;
const MIN_STANDING = 45;
/** a wing's share of its party's seats, for sizing */
const WING_SHARE = 0.3;

/** a caucus is a Commons backbench affair: cabinet and shadow cabinet rank, the
 *  leadership, the deputy premiership and the Chair are all above it */
function caucusRank(state: GameState): boolean {
  const p = state.player;
  return (state.arena ?? 'uk') === 'uk' && p.hasSeat && !p.mayor && !p.flags._isSpeaker && !p.flags._isDeputyPM
    && hasWings(p.partyId) && (p.officeId ? OFFICES[p.officeId]?.tier ?? 0 : 0) < 4 && p.officeId !== 'speaker';
}

/** Why the player cannot take on a caucus just now, or null if they can.
 *  `hidden` where there is nothing worth telling them. */
export function caucusBlocker(state: GameState): string | null {
  const p = state.player;
  if (p.caucus || !caucusRank(state) || (state.seats[p.partyId] ?? 0) < MIN_SEATS) return 'hidden';
  const ended = p.flags._caucusEndedDay;
  if (typeof ended === 'number' && state.day - ended < COOLDOWN_DAYS) return 'You led one too recently to start again.';
  if (state.day - p.enteredParliament < 365) return 'You need a year in the House first.';
  if (p.stats.profile < MIN_PROFILE || p.stats.partyStanding < MIN_STANDING) {
    return `You need a profile of ${MIN_PROFILE} and a standing of ${MIN_STANDING}.`;
  }
  return null;
}

function beginCaucus(state: GameState, name: string, founded: boolean): void {
  const wing = playerWing(state)!;
  const role: CaucusRole = { name, wing, partyId: state.player.partyId, since: state.day, founded };
  state.player.caucus = role;
  state.history.push({ kind: 'caucusTenure', date: state.day, action: 'start', name });
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${state.player.name} ${founded ? 'founds' : 'becomes chair of'} the ${name}`,
  });
}

export function foundCaucus(state: GameState, name: string): void {
  if (caucusBlocker(state) !== null) return;
  if (!foundingNames(state.player.partyId, playerWing(state)!).includes(name)) return;
  beginCaucus(state, name, true);
}

/** Accept the chair of the wing's established caucus. False if it could not be
 *  taken up: the profile stays open while the invitation is on the table, so the
 *  player may have founded a group of their own in the meantime. */
export function takeCaucus(state: GameState): boolean {
  if (caucusBlocker(state) !== null) return false;
  beginCaucus(state, establishedCaucus(state.player.partyId, playerWing(state)!), false);
  return true;
}

export function endCaucus(state: GameState): void {
  const role = state.player.caucus;
  if (!role) return;
  delete state.player.caucus;
  state.player.flags._caucusEndedDay = state.day;
  state.player.flags._ledCaucusOf = role.partyId;
  state.history.push({ kind: 'caucusTenure', date: state.day, action: 'end', name: role.name });
  state.history.push({
    kind: 'event', date: state.day, headline: `${state.player.name} stands down as chair of the ${role.name}`,
  });
}

/** One check a turn closes the role however the player came to outgrow it,
 *  rather than relying on every route out of the back benches to remember. */
export function reconcileCaucus(state: GameState): void {
  const role = state.player.caucus;
  if (role && (!caucusRank(state) || role.partyId !== state.player.partyId || role.wing !== playerWing(state))) {
    endCaucus(state);
  }
}

/** the caucus's name, or that of the one the player might be asked to chair */
export function caucusName(state: GameState): string {
  const wing = playerWing(state);
  return state.player.caucus?.name ?? (wing ? establishedCaucus(state.player.partyId, wing) : 'backbench group');
}

/** Members, read off the chair's profile and standing and the party's seats.
 *  A group the player founded takes three years to fill out. */
export function caucusSize(state: GameState): number {
  const role = state.player.caucus;
  if (!role) return 0;
  const { profile, partyStanding } = state.player.stats;
  const pull = 0.15 + 0.85 * (profile + partyStanding) / 200;
  const ramp = role.founded ? Math.min(1, 0.25 + 0.25 * (state.day - role.since) / 365) : 1;
  return Math.max(3, Math.round((state.seats[role.partyId] ?? 0) * WING_SHARE * pull * ramp));
}

/** what a caucus adds to a leadership bid: 1–4 for its chair, by size, and 2
 *  for a former chair, since most contenders have reached the cabinet by then */
export function caucusContestBonus(state: GameState): number {
  const role = state.player.caucus;
  if (role) {
    const wingSeats = Math.max(1, (state.seats[role.partyId] ?? 0) * WING_SHARE);
    return clamp(Math.round(1 + 3 * caucusSize(state) / wingSeats), 1, 4);
  }
  return state.player.flags._ledCaucusOf === state.player.partyId ? 2 : 0;
}
