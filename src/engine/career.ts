import {
  ArenaId, CabinetPost, CauseId, Character, ContestState, DepartmentId, DevolvedArenaId, DrawnCard,
  ElectionResult, ForcedEvent, GameState, HistoryEntry, LegacySummary, Mentor, NpcContest, OfficeId,
  PartyId, Player, PlayerStats, PmTenure, RegionId, Relationship, RelationshipKind, StatDelta, UkDepartmentId, Wing,
} from '../types/game';
import type { CreationInput } from './newGame';
import { committeeChairNoun, committeeChairTitle, committeeDepartments, committeeNameFor } from '../data/committees';
import { pairSpans } from './historySpans';
import {
  DEPARTMENTS, EQUALITIES_OFFICE, GREAT_OFFICES, OFFICES, PM_CHIEF_SEC, cabinetOfficesFor, departmentInfo,
  isGreatOffice, officeArena, officeTitle, officeTitleFor, officeTitleIn, translateOffice, isSpokespersonOffice,
  seniorRungOf, specialistMinistersFor,
} from '../data/offices';
import { chamberAt, chamberOf, ministerialTitlesAt, nextFixedElectionDay } from '../data/chambers';
import { leaderOfTitle, outsidePartyPolitics, partyNameIn, partyNameWithArticle } from '../data/parties';
import { partyPollingShare, pollSnapshot } from './polling';
import { largestPartyOutside, seatsForMajorityIn, workingMajorityIn } from './seats';
import {
  ExecutivePlan, benchParties, blockingParty, decideFormation, executiveInBeing, executiveParties,
  hasOfficialOpposition, headOfGovernmentId, inGovernmentBloc, installExecutive, isJointExecutive,
  nonNominationHeadline, offerableOffice, planExecutive, postParty, teoJuniorParty,
} from './executive';
import { buildExecutiveCard, collapseExecutive, resolveExecutiveCard } from './collapse';
import { castContext } from './cast';
import { calibratedPolling } from './polling';
import { realignAfterDefeat, realignAfterDisgrace } from './support';
export { offerableOffice } from './executive';
import { recordLoChange, recordPmChange } from './tenure';
export { recordLoChange, recordPmChange } from './tenure';
import { incomingSeniorityBonus, installPlayerAsLeader, jumpToArena, pickSeatFor } from './arena';
import { initCalendar } from './calendar';
import { Mayoralty, mayoraltyById, mayoraltyName, nextMayoralElection } from '../data/mayoralties';
import {
  ExitRole, LostMayoraltyPayload, MayorDraftPayload, MayorElectionPayload,
  buildLostMayoraltyCard, buildMayorBystanderCard, buildMayorDraftCard, buildMayorElectionCard,
  buildMayorReturnOfferCard, countHeadline, countMargin, exitProse, mayorSelectionOdds, mayorSpans, mayorTitle,
  mayoralResult, playerMayoralty, servedFullTerm,
} from './mayor';
import {
  buildOutsideDraftCard, buildStandForSeatCard, isOutsideLeader, neverHeldProse, outsideApproachChance,
  outsideDraftEligible, outsideDraftOdds, recordOutsideApproach, recordOutsideDefeat,
} from './outsideLeader';
import { INTERLUDES } from './interludes';
import { BACKGROUNDS } from '../data/backgrounds';
import { causeDepartments } from '../data/causes';
import { PARTIES } from '../data/parties';
import { PARLIAMENTS } from '../data/parliaments';
import { UK_TERM_DAYS, formatMonthYear } from './clock';
import { generateCharacter } from '../generation/characters';
import {
  adjustRelationship, averageColleagueWarmth, characterName, getRelationship,
  relationshipValue, replaceLeader,
} from './relationships';
import { STAT_LABELS, applyPollingShock, gainStat } from './effects';
import { CONTEST_MOMENTS, ContestMoment } from '../content/contestMoments';
import {
  CLEAR_WIN, clearTheAir, confidenceShare, easeDiscontent, isWounded, surviveVote, usesLetters, votedOnByMps,
} from './letters';
import { nominationBroker, nominationPush, nominationsGathered, nominationsNeeded } from './nominations';
import { clearCommitteeChair } from './committeeChair';
import {
  caucusContestBonus, leaderWing, newLeaderWarmth, resetWing, stampWing,
  wingEdge, wingLean, wingOfId, withWing, WING_LABEL,
} from './wings';
import { titleCase } from './strings';
import { Rng, clamp } from './rng';

// ---------- text helpers ----------

/** the right indefinite article for a word, chosen by SOUND not by leading letter.
 *  Catches the cases a naive vowel-letter test gets wrong: silent-h words take
 *  "an" ("an honest"), and vowel letters that are pronounced as a consonant glide
 *  take "a" ("a university", "a unifying", "a one-off"). Returns just the article;
 *  the caller concatenates the word. */
export function aOrAn(word: string): 'a' | 'an' {
  const w = word.trim().toLowerCase();
  if (!w) return 'a';
  // silent-h words sound vowel-initial -> "an"
  if (/^(hon(est|our)|heir|hour)/.test(w)) return 'an';
  // "u"/"eu" words that open with a "yoo" glide sound consonant-initial -> "a"
  // (university, unifying, unique, useful, European, one-, once, ewe…)
  if (/^(uni(?![nm])|use|usu|ubi|eu|ewe|once|one)/.test(w)) return 'a';
  return /^[aeiou]/.test(w) ? 'an' : 'a';
}

// ---------- basic queries ----------

/** The player must never hold an office belonging to a chamber they are not in.
 *  giveOffice translates on the way in, but there are enough routes to an office
 *  — reshuffles, formation fates, pledges, contests — that a standing check each
 *  turn is worth more than trusting every one of them. */
export function reconcilePlayerOffice(state: GameState, rng: Rng): void {
  const held = state.player.officeId;
  if (!held) return;
  const arena = state.arena ?? 'uk';
  if (OFFICES[held] === undefined) { state.player.officeId = null; return; }
  if (officeArena(held) === arena) return;
  const translated = translateOffice(held, arena, (xs) => rng.pick(xs));
  state.player.officeId = translated && OFFICES[translated] ? translated : null;
}

/** the cabinet roster of the chamber the player currently sits in */
function benchOffices(state: GameState): OfficeId[] {
  return cabinetOfficesFor(state.arena ?? 'uk');
}

/** the head of government's title in the live chamber */
export function headTitle(state: GameState): string {
  return chamberOf(state.arena).head;
}

/** "enters Number 10" / "is sworn in as First Minister" */
function entersOfficePhrase(state: GameState): string {
  const arena = state.arena ?? 'uk';
  return arena === 'uk' ? 'enters Number 10' : `is sworn in as First Minister of ${chamberOf(arena).place}`;
}

/** "wins the general election" / "wins the Holyrood election" */
function winsElectionPhrase(state: GameState): string {
  const arena = state.arena ?? 'uk';
  return arena === 'uk' ? 'wins the general election' : `wins the ${chamberOf(arena).seat} election`;
}

export function playerTier(state: GameState): number {
  return state.player.officeId ? OFFICES[state.player.officeId].tier : 0;
}

export function playerInGovernment(state: GameState): boolean {
  return state.player.partyId === state.government.governingParty;
}

/** does a party have a tracked front bench: the governing party and the
 *  official opposition — and in a chamber with a joint Executive, every party
 *  holding a ministry, with the opposition counting only when it has a bench */
export function frontbenchParty(state: GameState, party: PartyId): boolean {
  return benchParties(state, 'cabinet').includes(party) || benchParties(state, 'shadowCabinet').includes(party);
}

/** is the player's party one of the frontbench parties */
export function onFrontbenchTrack(state: GameState): boolean {
  return frontbenchParty(state, state.player.partyId);
}

export function playerIsLeader(state: GameState): boolean {
  return state.player.officeId === 'leader';
}

export function playerIsPM(state: GameState): boolean {
  return playerIsLeader(state) && playerInGovernment(state) && executiveInBeing(state);
}

/** the player leads either the governing party (PM) or the official opposition
 *  (Leader of the Opposition) — i.e. one of the two front-bench parties. These are
 *  the only two leaders who face each other across the despatch box at PMQs; a
 *  third-party leader (Green/SNP/Reform/LD-not-in-govt) does not. */
export function playerIsGovernmentOrOppositionLeader(state: GameState): boolean {
  return playerIsLeader(state) && onFrontbenchTrack(state);
}

/** the player sits with a minor party — neither government nor official
 *  opposition — so they follow the lightweight spokesperson/critic track */
export function onMinorPartyTrack(state: GameState): boolean {
  return state.player.hasSeat && !onFrontbenchTrack(state);
}

/** an Independent sits outside every party, and the Speaker is non-partisan —
 *  neither can be offered ministerial/shadow office or contest a leadership */
export function canHoldOffice(state: GameState): boolean {
  return state.player.partyId !== 'ind' && !state.player.flags._isSpeaker;
}

/** has the player ever held the highest partisan rungs — Prime Minister or
 *  party leader? Read from the role-change ledger (no extra persisted state).
 *  A former PM or party leader has been the most partisan figure in the House;
 *  the impartial Chair is never offered to them, so they are barred from the
 *  Speaker contest even after returning to the backbenches. */
export function wasEverPmOrLeader(state: GameState): boolean {
  return state.history.some(
    (h) => h.kind === 'roleChange' && (h.how === 'becamePM' || h.how === 'electedLeader')
  );
}

/** the deputy-PM title prefix for a given variant ('dpm' | 'firstSec') */
function deputyPrefix(variant?: string, arena: ArenaId = 'uk'): string {
  if (arena !== 'uk') return chamberOf(arena).deputyHead;
  return variant === 'firstSec' ? 'First Secretary of State' : 'Deputy Prime Minister';
}

/** the deputy's title in a chamber: Deputy Prime Minister / First Secretary of
 *  State at Westminster, Deputy First Minister at Holyrood and in the Senedd */
export function deputyTitleFor(arena: ArenaId | undefined, variant?: string): string {
  return deputyPrefix(variant, arena ?? 'uk');
}

/** combined title for a cabinet office, applying the Deputy-PM overlay when the
 *  holder doubles as Deputy PM / First Secretary. Used for both player and NPCs,
 *  so it takes the chamber and the day rather than reading them off the player. */
export function cabinetTitleFor(
  officeId: OfficeId, inGovernment: boolean, isDeputy: boolean, variant?: string,
  arena: ArenaId = 'uk', day?: number
): string {
  const base = arena === 'uk'
    ? officeTitle(officeId, inGovernment)
    : officeTitleIn(officeId, inGovernment, arena, day);
  if (isDeputy && OFFICES[officeId]?.tier === 4) {
    return `${deputyPrefix(variant, arena)} and ${base}`;
  }
  return base;
}

/** in government either as the governing party OR as a formal coalition junior
 *  partner — both hold real government office and govern */
export function playerInGovernmentBloc(state: GameState): boolean {
  return inGovernmentBloc(state, state.player.partyId);
}

export type LeaderRole = 'pm' | 'lo' | 'minorLeader' | null;
/** which apex role the player-leader occupies (null when not a leader). A
 *  minor-party leader is distinct from the official Leader of the Opposition. */
export function playerLeaderRole(state: GameState): LeaderRole {
  if (!playerIsLeader(state)) return null;
  if (playerIsPM(state)) return 'pm';
  if (state.player.partyId === state.government.oppositionParty && hasOfficialOpposition(state)) return 'lo';
  return 'minorLeader';
}

/** years the player has held their current office (0 while a backbencher) */
export function timeInPostYears(state: GameState): number {
  return state.player.officeSinceDay == null ? 0 : (state.day - state.player.officeSinceDay) / 365;
}

/** the full party name, when the player is on the minor-party track — but NOT
 *  when their minor party has joined a coalition, where they hold genuine
 *  government office and take the real ministerial titles */
function minorPartyNameOf(state: GameState): string | undefined {
  if (playerInGovernmentBloc(state)) return undefined;
  return onMinorPartySide(state) ? partyNameIn(state.player.partyId, state.arena) : undefined;
}

/** an office's title for the player in the live chamber: the Westminster title
 *  at Westminster, the chamber's own rank nouns (dated) in a devolved parliament */
function titleInLiveChamber(state: GameState, officeId: OfficeId, inGovernment: boolean): string {
  const arena = state.arena ?? 'uk';
  if (arena === 'uk') return officeTitleFor(officeId, { inGovernment, minorPartyName: minorPartyNameOf(state) });
  // a spokesperson rung is the party's post whoever holds it, so it always
  // carries the party's name, even for a party sitting in the Executive
  const partyName = minorPartyNameOf(state)
    ?? (isSpokespersonOffice(officeId) ? partyNameIn(state.player.partyId, arena) : undefined);
  return officeTitleIn(officeId, inGovernment, arena, state.day, partyName);
}

export function playerOfficeTitle(state: GameState): string {
  const arena = state.arena ?? 'uk';
  // the Speaker is non-partisan — neither government nor opposition framing
  if (state.player.officeId === 'speaker') return chamberOf(arena).speakerTitle;

  if (state.player.officeId === null) {
    // a select-committee chairmanship is a prestige backbench role (held with no
    // frontbench office) — it takes over the title pill from "Backbench MP"
    if (state.player.committeeChair) {
      return committeeChairTitle(state.player.committeeChair, arena);
    }
    return `Backbench ${chamberAt(arena, state.day).member}`;
  }

  // the leader of a JUNIOR coalition partner keeps leading their party while
  // holding a government overlay — they are never "Prime Minister" or "First
  // Minister", in either kind of chamber
  if (state.player.officeId === 'leader'
    && playerInGovernmentBloc(state)
    && state.player.partyId !== state.government.governingParty) {
    const leaderTitle = leaderOfTitle(state.player.partyId, arena);
    // the brief (if any) the player holds in the government cabinet
    const briefPost = state.government.cabinet.find((p) => p.characterId === 'player');
    const briefTitle = briefPost && OFFICES[briefPost.officeId]
      ? titleInLiveChamber(state, briefPost.officeId, true)
      : null;
    if (state.player.flags._isDeputyPM) {
      // Deputy PM (+ optional department brief), Raab/Clegg-style
      return briefTitle
        ? `${deputyPrefix(state.government.deputyTitle, arena)} and ${briefTitle}`
        : deputyPrefix(state.government.deputyTitle, arena);
    }
    if (briefTitle) return `${briefTitle} and ${leaderTitle}`;
    return leaderTitle;
  }

  // the largest party's leader during a collapse leads a party, not a government
  if (state.player.officeId === 'leader' && !executiveInBeing(state)) {
    return leaderOfTitle(state.player.partyId, arena);
  }
  const base = titleInLiveChamber(state, state.player.officeId, playerInGovernmentBloc(state));
  // Deputy-PM / First-Secretary overlay on a sitting cabinet minister — only ever in
  // government (never a "shadow Deputy PM")
  if (
    state.player.flags._isDeputyPM && playerInGovernmentBloc(state) &&
    OFFICES[state.player.officeId]?.tier === 4
  ) {
    return `${deputyPrefix(state.government.deputyTitle, arena)} and ${base}`;
  }
  return holdsEqualitiesBrief(state) ? `${base} and ${equalitiesTitle(state)}` : base;
}

// ---------- Women and Equalities, on top of a job ----------

function equalitiesTitle(state: GameState): string {
  return officeTitle(EQUALITIES_OFFICE, playerInGovernmentBloc(state));
}

/** is the brief still live: the same job, on the same side of the House */
export function holdsEqualitiesBrief(state: GameState): boolean {
  const brief = state.player.equalitiesBrief;
  return !!brief && brief.officeId === state.player.officeId
    && brief.inGov === playerInGovernmentBloc(state) && onFrontbenchTrack(state);
}

function takeEqualitiesBrief(state: GameState): void {
  const officeId = state.player.officeId;
  if (!officeId) return;
  state.player.equalitiesBrief = { officeId, inGov: playerInGovernmentBloc(state) };
  state.history.push({ kind: 'equalitiesBrief', date: state.day, action: 'start', label: equalitiesTitle(state) });
}

/** Close the brief once the job it came with has gone. Offices are lost by many
 *  routes, so this reads what the player holds now rather than trusting each of
 *  them to say so; called each turn, and wherever an office changes hands. */
export function reconcileEqualitiesBrief(state: GameState): void {
  if (!state.player.equalitiesBrief || holdsEqualitiesBrief(state)) return;
  delete state.player.equalitiesBrief;
  state.history.push({ kind: 'equalitiesBrief', date: state.day, action: 'end' });
}

/** how often a departmental job comes with the brief attached */
const EQUALITIES_PAIRED_CHANCE = 0.015;

function offersEqualitiesToo(state: GameState, rng: Rng, officeId: OfficeId): boolean {
  const office = OFFICES[officeId];
  return (state.arena ?? 'uk') === 'uk' && onFrontbenchTrack(state)
    && office.tier >= 3 && !!office.department && !isGreatOffice(officeId)
    && rng.chance(EQUALITIES_PAIRED_CHANCE);
}

// ---------- Chief Secretary to the Prime Minister ----------

/** about one Prime Minister in three has one */
const PM_CHIEF_SEC_CHANCE = 1 / 3;
/** how close to the PM the player must be to be asked */
const PM_CHIEF_SEC_MIN_RELATIONSHIP = 40;

/** years served in ministerial or shadow ministerial rank (tier 3 and up) */
function ministerialYears(state: GameState): number {
  let days = 0;
  let since: number | null = null;
  for (const h of state.history) {
    if (h.kind !== 'roleChange') continue;
    const senior = !!h.officeId && (OFFICES[h.officeId]?.tier ?? 0) >= 3;
    if (senior && since === null) since = h.date;
    if (!senior && since !== null) { days += h.date - since; since = null; }
  }
  if (since !== null) days += state.day - since;
  return days / 365;
}

/** would the PM ask the player: close to them, and senior enough to matter
 *  without being the deputy or running a great office */
export function canBePmChiefSec(state: GameState): boolean {
  const tier = playerTier(state);
  return (state.arena ?? 'uk') === 'uk' && playerInGovernment(state) && !playerIsLeader(state)
    && relationshipValue(state, 'leader') >= PM_CHIEF_SEC_MIN_RELATIONSHIP
    && !state.player.flags._isDeputyPM
    && (tier === 4 ? !GREAT_OFFICES.includes(state.player.officeId!) : tier === 3 && ministerialYears(state) >= 2);
}

/** take the post off both benches (they swap at a change of government). Its
 *  holder goes back to the backbenches. */
function closePmChiefSec(state: GameState): void {
  for (const side of ['cabinet', 'shadowCabinet'] as const) {
    for (const post of state.government[side].filter((p) => p.officeId === PM_CHIEF_SEC)) {
      const c = state.characters[post.characterId];
      if (c?.officeId === PM_CHIEF_SEC) c.officeId = null;
    }
    state.government[side] = state.government[side].filter((p) => p.officeId !== PM_CHIEF_SEC);
  }
  if (state.player.officeId !== PM_CHIEF_SEC) return;
  state.player.officeId = null;
  state.player.officeSinceDay = null;
  state.history.push({ kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: null, how: 'leftOffice' });
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${state.player.name} leaves Number 10 with the Prime Minister they served`,
  });
}

/** The post is personal to a Prime Minister. When a new one arrives, by whatever
 *  route, the last one's Chief Secretary goes and it is decided afresh whether
 *  there is to be another. Called each turn. */
export function reconcilePmChiefSec(state: GameState, rng: Rng): void {
  const gv = state.government;
  if ((state.arena ?? 'uk') !== 'uk' || gv.pmChiefSecDecidedFor === gv.pmId) return;
  // the new PM's own reshuffle finds the player another job (`decideFormationFate`):
  // leave them in post until they have had, and answered, that call
  if (state.player.officeId === PM_CHIEF_SEC && playerInGovernment(state)
    && (state.player.flags._npcLeaderReshuffleBy !== undefined
      || state.forcedQueue.some((e) => e.kind === 'governmentFormation' || e.kind === 'reshuffleOffer'))) return;
  closePmChiefSec(state);
  gv.pmChiefSecDecidedFor = gv.pmId;
  if (rng.chance(PM_CHIEF_SEC_CHANCE)) {
    gv.cabinet.push({
      officeId: PM_CHIEF_SEC,
      characterId: newFrontbencher(state, rng, gv.governingParty, PM_CHIEF_SEC).id,
    });
  }
}

/** the player leads a party that is neither the government's nor the official
 *  opposition, seat or no seat (the minor-party track itself needs a seat) */
export function playerLeadsMinorParty(state: GameState): boolean {
  return playerLeaderRole(state) === 'minorLeader' && !playerInGovernmentBloc(state);
}

/** the minor-party side of the House: a seated member of one, or its leader with no seat */
export function onMinorPartySide(state: GameState): boolean {
  return onMinorPartyTrack(state) || playerLeadsMinorParty(state);
}

/** the title pill: the office held, City Hall, a leadership held from outside
 *  the House, or the wilderness */
export function playerStatusTitle(state: GameState): string {
  if (state.player.mayor) return mayorTitle(state);
  if (isOutsideLeader(state)) return `${playerOfficeTitle(state)} (no seat)`;
  if (!state.player.hasSeat) return `Out of ${chamberAt(state.arena, state.day).houseThe}`;
  return playerOfficeTitle(state);
}

// ---------- select committees ----------

/** the player can win a committee chair only as a pure backbencher with a seat
 *  (no frontbench office, not the Speaker) — matching the real convention */
export function canChairCommittee(state: GameState): boolean {
  return state.player.hasSeat && state.player.officeId === null && !state.player.flags._isSpeaker;
}

/** pick a committee for a contest, biased toward the player's causes/background
 *  (their expertise), else any department */
export function pickCommittee(state: GameState, rng: Rng): DepartmentId {
  const depts = committeeDepartments(state.arena);
  const affinity = new Set<DepartmentId>([
    ...causeDepartments(state.player.causes ?? []),
    ...(BACKGROUNDS[state.player.background]?.deptAffinity ?? []),
  ]);
  const preferred = depts.filter((d) => affinity.has(d));
  return preferred.length > 0 && rng.chance(0.7) ? rng.pick(preferred) : rng.pick(depts);
}

/** take a committee chair (a backbench overlay — officeId stays null). Opens a
 *  concurrent tenure span in the career timeline; a re-election (same committee
 *  already held) keeps the open span continuous rather than starting a new one. */
function setCommitteeChair(state: GameState, dept: DepartmentId): void {
  const fresh = state.player.committeeChair !== dept;
  state.player.committeeChair = dept;
  state.player.flags._committeeChair = true;
  state.player.flags._wasCommitteeChair = true;
  if (fresh) {
    state.history.push({ kind: 'committeeTenure', date: state.day, action: 'start', dept, arena: state.arena ?? 'uk' });
  }
}

export type RoleSide = 'gov' | 'opp' | 'minor';

/** the gov / official-opposition / minor-party framing for the player's CURRENT
 *  role. Captured when a role change is recorded so the career timeline keeps the
 *  right framing even after the player later crosses the floor. */
export function currentRoleSide(state: GameState): RoleSide {
  if (playerInGovernmentBloc(state)) return 'gov';
  if (state.player.partyId === state.government.oppositionParty) return 'opp';
  return 'minor';
}

/** the framing of the player's most recently RECORDED leader span (gov / opp /
 *  minor), from the timeline — used to decide whether a leader-role transition
 *  needs a fresh roleChange. Independent of the live government pointers. */
function lastPlayerLeaderRoleSide(state: GameState): RoleSide | null {
  for (let i = state.history.length - 1; i >= 0; i--) {
    const h = state.history[i];
    if (h.kind === 'roleChange' && h.officeId === 'leader') return h.roleSide ?? null;
  }
  return null;
}

/** label an office the player held, for the history/career timeline. Prefer the
 *  framing recorded on the history entry (`ctx`); fall back to recomputing from
 *  the current state for pre-v5 saves that lack it. */
export function playerOfficeLabel(
  state: GameState,
  officeId: OfficeId | null,
  date: number,
  ctx?: { roleSide?: RoleSide; partyId?: PartyId; arena?: ArenaId }
): string {
  const arena = ctx?.arena ?? state.arena ?? 'uk';
  if (arena !== 'uk') {
    if (officeId === null) return `Backbench ${chamberAt(arena, date).member}`;
    const inGov = ctx?.roleSide ? ctx.roleSide === 'gov' : playerInGovernmentBloc(state);
    const minorName = ctx
      ? (ctx.roleSide === 'minor' ? partyNameIn(ctx.partyId ?? state.player.partyId, arena) : undefined)
      : minorPartyNameOf(state);
    return officeTitleIn(officeId, inGov, arena, date, minorName);
  }
  if (ctx?.roleSide) {
    return officeTitleFor(officeId, {
      inGovernment: ctx.roleSide === 'gov',
      minorPartyName: ctx.roleSide === 'minor'
        ? partyNameIn(ctx.partyId ?? state.player.partyId, arena)
        : undefined,
    });
  }
  if (onMinorPartyTrack(state)) {
    return officeTitleFor(officeId, {
      inGovernment: false,
      minorPartyName: partyNameIn(state.player.partyId, arena),
    });
  }
  return officeTitle(officeId, governingPartyAt(state, date) === state.player.partyId);
}

function usedNamesOf(state: GameState): Set<string> {
  return castContext(state).usedNames;
}

function npcIdCounter(state: GameState): { value: number } {
  return castContext(state).idCounter;
}

function frontbenchSide(state: GameState): 'cabinet' | 'shadowCabinet' {
  // a junior coalition partner sits in the GOVERNMENT cabinet, not the shadow bench
  return playerInGovernmentBloc(state) ? 'cabinet' : 'shadowCabinet';
}

function setFrontbenchPost(
  state: GameState,
  side: 'cabinet' | 'shadowCabinet',
  officeId: OfficeId,
  characterId: string
): void {
  const list = state.government[side];
  const post = list.find((p) => p.officeId === officeId);
  if (post) post.characterId = characterId;
  else list.push({ officeId, characterId });
}

function newFrontbencher(state: GameState, rng: Rng, party: PartyId, officeId: OfficeId): Character {
  const c = generateCharacter(rng, usedNamesOf(state), {
    partyId: party, officeId, competenceMean: 55,
  }, npcIdCounter(state));
  // whoever leads the party picked them, and tends to pick their own
  if (officeId !== 'leader') stampWing(c, leaderWing(state, party));
  state.characters[c.id] = c;
  return c;
}

/** Seat a named character in a front-bench post, safely. Any OTHER post they already
 *  hold on that side is vacated and backfilled with a fresh NPC, so one character can
 *  never appear in two cabinet seats; whoever held the target seat is dropped to the
 *  back benches (never the player). Use this for every direct appointment of a named
 *  figure — honouring a contest pledge, bringing a beaten rival into the tent, etc.
 *  (`runBenchChurn` does the same vacate-then-backfill for its movers.) */
function seatCharacter(
  state: GameState,
  rng: Rng,
  side: 'cabinet' | 'shadowCabinet',
  party: PartyId,
  officeId: OfficeId,
  characterId: string
): void {
  // vacate any other seat this character holds on this bench, backfilling it
  for (const p of state.government[side]) {
    if (p.characterId === characterId && p.officeId !== officeId) {
      p.characterId = newFrontbencher(state, rng, party, p.officeId).id;
    }
  }
  // displace the incumbent of the target seat (the player is never displaced this way)
  const target = state.government[side].find((p) => p.officeId === officeId);
  if (target && target.characterId !== characterId && target.characterId !== 'player') {
    const displaced = state.characters[target.characterId];
    if (displaced) displaced.officeId = null;
  }
  const c = state.characters[characterId];
  if (c) c.officeId = officeId;
  setFrontbenchPost(state, side, officeId, characterId);
}

/** Fill any benchOffices(state) post missing from the stored benches with a fresh NPC.
 *  Used by the save migration when new cabinet offices are introduced (newGame
 *  builds the full roster, but older saves and post-election reconcile iterate the
 *  stored arrays). Idempotent. */
export function backfillCabinetOffices(state: GameState, rng: Rng): void {
  const fill = (side: 'cabinet' | 'shadowCabinet', party: PartyId) => {
    for (const officeId of benchOffices(state)) {
      if (!state.government[side].some((p) => p.officeId === officeId)) {
        state.government[side].push({ officeId, characterId: newFrontbencher(state, rng, party, officeId).id });
      }
    }
  };
  // a collapsed Executive has no cabinet to fill (its caretakers, if any, are already seated)
  if (executiveInBeing(state)) fill('cabinet', state.government.governingParty);
  // no bench to fill where the largest party outside the Executive is too small for one
  if (hasOfficialOpposition(state)) fill('shadowCabinet', state.government.oppositionParty);
}

/** Repair any character carrying a stale CABINET-rank office they no longer hold —
 *  e.g. a minister the player displaced who kept their old title ("ghost minister").
 *  Idempotent. Leaves 'leader', minor-party spokesperson (min_*) and other non-bench
 *  offices untouched (those are intentionally not on a tracked bench). */
export function reconcileCharacterOffices(state: GameState): void {
  const seated = new Set<string>();
  for (const side of ['cabinet', 'shadowCabinet'] as const) {
    for (const post of state.government[side]) seated.add(`${post.characterId}:${post.officeId}`);
  }
  for (const c of Object.values(state.characters)) {
    if (!c.officeId || !(c.officeId === PM_CHIEF_SEC || benchOffices(state).includes(c.officeId))) continue;
    if (!seated.has(`${c.id}:${c.officeId}`)) c.officeId = null;
  }
}

/** After an election, make the cabinet / shadow-cabinet rosters match the parties
 *  that actually won government and official-opposition status — so whether a
 *  party (and the player within it) is the official opposition or a third party
 *  is driven by results, not baked in. NPC posts held by the wrong party are
 *  regenerated; correctly-partied NPCs (and the player, while still on that side)
 *  stay put, so the common two-party swap keeps its continuity. The player is then
 *  (re)seated on their bench if they hold a cabinet-rank office for that party. */
function reconcileFrontbenches(state: GameState, rng: Rng, playerWonSeat: boolean): void {
  const sides: { side: 'cabinet' | 'shadowCabinet'; party: PartyId }[] = [
    { side: 'cabinet', party: state.government.governingParty },
    { side: 'shadowCabinet', party: state.government.oppositionParty },
  ];
  for (const { side, party } of sides) {
    // in a joint Executive the cabinet seats several parties' ministers, already
    // placed by the formation; anyone from a party of the bench is on the right one
    const rightBench = (p: PartyId) => benchParties(state, side).includes(p);
    for (const post of state.government[side]) {
      if (post.characterId === 'player') {
        // keep the player only if they still sit on this side with their seat
        if (playerWonSeat && (state.player.partyId === party || rightBench(state.player.partyId))) continue;
        post.characterId = newFrontbencher(state, rng, party, post.officeId).id;
        continue;
      }
      const holder = state.characters[post.characterId];
      if (!holder || !holder.active || !(holder.partyId === party || rightBench(holder.partyId))) {
        if (holder) { holder.officeId = null; holder.active = false; }
        post.characterId = newFrontbencher(state, rng, party, post.officeId).id;
      }
    }
  }
  // (re)seat the player on their own bench if they hold a cabinet-rank office —
  // e.g. a third-party spokesperson whose party has just become the opposition
  if (
    playerWonSeat && !playerIsLeader(state) && onFrontbenchTrack(state) &&
    state.player.officeId && benchOffices(state).includes(state.player.officeId)
  ) {
    const side = frontbenchSide(state);
    const post = state.government[side].find((p) => p.officeId === state.player.officeId);
    if (post && post.characterId !== 'player') {
      const displaced = state.characters[post.characterId];
      if (displaced) { displaced.officeId = null; displaced.active = false; }
    }
    setFrontbenchPost(state, side, state.player.officeId, 'player');
  }

  // the Leader of the Opposition must belong to the (new) opposition party
  const oppParty = state.government.oppositionParty;
  const playerLeadsOpp = playerWonSeat && state.player.partyId === oppParty && playerIsLeader(state);
  if (playerLeadsOpp) {
    state.government.loId = 'player';
    // open a fresh "Leader of the Opposition" career span whenever the player's
    // previous leader framing wasn't already opposition — covers a PM who just lost
    // government (last framing 'gov') and a minor leader who has just risen (was
    // 'minor'). Based on the recorded timeline, not the live loId (which aftermath
    // pre-sets to the outgoing PM), so the PM→LOO transition is captured.
    if (lastPlayerLeaderRoleSide(state) !== 'opp') {
      state.history.push({
        kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: 'leader', how: 'continued',
        roleSide: 'opp', partyId: state.player.partyId,
      });
    }
    recordLoChange(state, 'player');
  } else {
    const lo = state.characters[state.government.loId];
    if (state.government.loId === 'player' || !lo || !lo.active || lo.partyId !== oppParty) {
      // the leader the party already has: a third party that rises brings its own
      state.government.loId = sittingLeader(state, oppParty)?.id
        ?? newFrontbencher(state, rng, oppParty, 'leader').id;
    }
    recordLoChange(state, state.government.loId);
    // the player may have stayed a party leader while their party slipped OUT of the
    // top two (Leader of the Opposition / PM → minor-party leader). Record that
    // demotion so the Profile career timeline stops showing the stale opposition /
    // PM framing — the mirror of the minor→opposition and PM→LOO transitions above.
    if (
      playerWonSeat && playerIsLeader(state) &&
      currentRoleSide(state) === 'minor' && lastPlayerLeaderRoleSide(state) !== 'minor'
    ) {
      state.history.push({
        kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: 'leader', how: 'continued',
        roleSide: 'minor', partyId: state.player.partyId,
      });
    }
  }
  followOwnLeader(state, rng);
  reconcileBenchSeats(state, rng);
}

/** The NPC who leads a party now, or undefined where nobody has been named. For
 *  the player's own party that is whoever they have been serving under. */
function sittingLeader(state: GameState, party: PartyId): Character | undefined {
  const own = party === state.player.partyId
    ? state.characters[getRelationship(state, 'leader')?.characterId ?? ''] : undefined;
  if (own?.active && own.partyId === party) return own;
  const named = Object.values(state.characters).find(
    (c) => c.active && c.partyId === party && c.officeId === 'leader' && c.id !== 'player');
  if (named || own?.partyId !== party) return named;
  // still the leader the player sees, though marked as retired (an older build could
  // retire the winner of a contest)
  own.active = true;
  own.officeId = 'leader';
  return own;
}

/** keep the player's "leader" relationship on the person who leads their party, when
 *  that party is the government or the official opposition */
function followOwnLeader(state: GameState, rng: Rng): void {
  if (playerIsLeader(state)) return;
  const { governingParty, oppositionParty, pmId, loId } = state.government;
  const party = state.player.partyId;
  const leader = state.characters[party === governingParty ? pmId : party === oppositionParty ? loId : ''];
  if (!leader?.active || leader.partyId !== party || getRelationship(state, 'leader')?.characterId === leader.id) return;
  replaceLeader(state, leader.id, rng.int(-5, 5) + newLeaderWarmth(state, leader.id));
}

/** Hand on any front-bench seat whose holder has gone: the player after losing the
 *  job (a coup can take the leadership from a coalition partner who also ran a
 *  department), a character who has left politics, or a minister now leading their
 *  party. Jobs are lost by many routes, so this is checked every turn. */
export function reconcileBenchSeats(state: GameState, rng: Rng): void {
  const gv = state.government;
  for (const side of ['cabinet', 'shadowCabinet'] as const) {
    for (const post of gv[side]) {
      const holder = state.characters[post.characterId];
      const isPlayer = post.characterId === 'player';
      const stands = isPlayer
        ? state.player.officeId === post.officeId
          // a junior partner's leader runs a department while holding the office 'leader'
          || (playerIsLeader(state) && (!!gv.executive || gv.coalitionPartner === state.player.partyId))
        : !!holder?.active && (!!gv.executive || (holder.id !== gv.pmId && holder.id !== gv.loId));
      if (stands) continue;
      const party = isPlayer ? state.player.partyId : holder?.partyId;
      post.characterId = newFrontbencher(state, rng,
        side === 'shadowCabinet' ? gv.oppositionParty
          : party && inGovernmentBloc(state, party) ? party : gv.governingParty,
        post.officeId).id;
    }
  }
}

// ---------- eligibility ----------

export function eligibilityScore(state: GameState, targetOffice: OfficeId): number {
  const s = state.player.stats;
  const office = OFFICES[targetOffice];
  const bg = BACKGROUNDS[state.player.background];
  const deptBonus =
    (office.department && bg.deptAffinity.includes(office.department))
    || (targetOffice === 'attorney_general' && state.player.background === 'lawyer') ? bg.deptBonus : 0;
  // a small nudge toward the departments aligned with the player's chosen causes
  const causeBonus =
    office.department && causeDepartments(state.player.causes ?? []).has(office.department) ? 4 : 0;
  const scandalPenalty = state.player.flags.scandal ? 18 : 0;
  return (
    0.3 * s.competence +
    0.25 * (50 + relationshipValue(state, 'leader') / 2) +
    0.2 * s.partyStanding +
    0.15 * s.profile +
    0.1 * (50 + relationshipValue(state, 'chiefWhip') / 2) -
    4 * state.player.rebellionCount -
    scandalPenalty +
    deptBonus +
    causeBonus +
    // a newcomer from another chamber arrives with a reputation their party
    // standing does not yet reflect (see engine/arena.ts). Decays to nothing
    // once they have had time to build a record here.
    incomingSeniorityBonus(state)
  );
}

export const OFFER_THRESHOLDS: Record<number, number> = { 1: 41, 2: 47, 3: 52, 4: 59 };

/** the eligibility bar to be OFFERED a given office. The great offices of state
 *  are a notch harder to reach than other cabinet posts — the Chancellorship
 *  hardest of all, then the Foreign and Home Secretaries. */
export function offerThreshold(officeId: OfficeId): number {
  if (officeId === 'sos_treasury') return 63;
  if (officeId === 'sos_home' || officeId === 'sos_foreign') return 60;
  const office = OFFICES[officeId];
  // a devolved cabinet's great offices: Finance hardest, then Health and Education
  if (office?.arena && office.arena !== 'uk' && isGreatOffice(officeId)) {
    return office.department === 'finance' ? 63 : 60;
  }
  return OFFER_THRESHOLDS[office?.tier ?? 4] ?? 60;
}

/** the Treasury seniority sub-ladder (all tier 3 except the last two, tier 4) */
const TREASURY_LADDER: OfficeId[] = [
  'exchequer_sec', 'financial_sec', 'min_treasury', 'chief_sec', 'sos_treasury',
];
/** a player's home nation maps to its territorial Secretary of State */
const REGION_OFFICE: Partial<Record<RegionId, OfficeId>> = {
  scotland: 'sos_scotland', wales: 'sos_wales', ni: 'sos_ni',
};

/** entry to a tier-3 Treasury job starts low on the ladder, not at Minister of State */
function treasuryEntry(rng: Rng): OfficeId {
  return rng.chance(0.6) ? 'exchequer_sec' : 'financial_sec';
}

/** of the offers in departments that have them, how many are for a specialist
 *  Minister of State. A few departments have none, so this comes to about one
 *  ministerial offer in three overall. */
const SPECIALIST_SHARE = 0.42;
/** how often a ministerial offer is for Women and Equalities on its own */
const EQUALITIES_CHANCE = 0.015;

/** a front-bench minister's job in a department: the Treasury's own ladder, one of
 *  the specialist titles, or the general Minister of State. The specialist and
 *  equalities posts are Westminster's; a devolved chamber has its own ladder. */
function ministerOffice(state: GameState, rng: Rng, dept: UkDepartmentId): OfficeId {
  const uk = (state.arena ?? 'uk') === 'uk';
  if (uk && rng.chance(EQUALITIES_CHANCE)) return EQUALITIES_OFFICE;
  if (dept === 'treasury') return treasuryEntry(rng);
  const specialists = uk
    ? specialistMinistersFor(dept, state.day).filter((id) => id !== state.player.officeId)
    : [];
  return specialists.length > 0 && rng.chance(SPECIALIST_SHARE) ? rng.pick(specialists) : `min_${dept}`;
}

/** cabinet-rank posts outside the ordinary run of departments, each with its share
 *  (%) of the offers being made */
type SpecialPosts = [OfficeId, number][];
/** the departments keep at least this share, however many of the others an MP
 *  qualifies for (a Welsh barrister qualifies for nearly all of them) */
const MIN_DEPARTMENT_SHARE = 30;
const PM_CHIEF_SEC_SHARE = 3;

/** draw one of the special posts, or null for a department */
function pickSpecialPost(state: GameState, rng: Rng, posts: SpecialPosts): OfficeId | null {
  const open = posts.filter(([id]) => id !== state.player.officeId);
  const total = open.reduce((a, [, share]) => a + share, 0);
  const scale = Math.min(1, (100 - MIN_DEPARTMENT_SHARE) / total);
  let roll = rng.next() * 100;
  for (const [id, share] of open) {
    roll -= share * scale;
    if (roll < 0) return id;
  }
  return null;
}

/** a minister stepping up to cabinet rank */
function promotionPosts(state: GameState): SpecialPosts {
  const home = REGION_OFFICE[state.player.region];
  if ((state.arena ?? 'uk') !== 'uk') {
    // a devolved cabinet has none of these posts. Any of them stands for one of its
    // lesser briefs there (see translateOffice), and this share of such offers is
    // what keeps Finance, Health and Education hard to reach.
    return [['chiefWhip', 20], ['leader_house', 34]];
  }
  return [
    ['chiefWhip', 12],
    // an MP from one of the nations may be sent to run that nation's office; the
    // Northern Ireland Secretary can be anyone
    ...(home ? [[home, 25]] as SpecialPosts : []),
    ...(home !== 'sos_ni' ? [['sos_ni', 7]] as SpecialPosts : []),
    ['chief_sec', 10],
    ['leader_house', 9],
    ['chancellor_duchy', 5],
    // the law officers are lawyers, nearly always
    ['attorney_general', state.player.background === 'lawyer' ? 20 : 2],
    ...(canBePmChiefSec(state) ? [[PM_CHIEF_SEC, PM_CHIEF_SEC_SHARE]] as SpecialPosts : []),
  ];
}

/** a sitting cabinet minister being moved */
function cabinetMovePosts(state: GameState): SpecialPosts {
  if ((state.arena ?? 'uk') !== 'uk') return [];
  const home = REGION_OFFICE[state.player.region];
  return [
    ...(home ? [[home, 8]] as SpecialPosts : []),
    ['chancellor_duchy', 7],
    ['leader_house', 4],
    ['chief_sec', 2],
    ...(state.player.background === 'lawyer' ? [['attorney_general', 5]] as SpecialPosts : []),
    ...(canBePmChiefSec(state) ? [[PM_CHIEF_SEC, PM_CHIEF_SEC_SHARE]] as SpecialPosts : []),
  ];
}

/** how often a cabinet minister being moved is moved down, to Minister of State */
const DEMOTION_CHANCE = 0.01;

/** a minister of state's job for a cabinet minister on the way down, or null */
export function demotionFor(state: GameState, rng: Rng): OfficeId | null {
  // a single-tier Executive has no junior rung to be sent to
  if (playerTier(state) !== 4 || state.government.executive || !rng.chance(DEMOTION_CHANCE)) return null;
  const dept = rng.pick(Object.keys(DEPARTMENTS) as UkDepartmentId[]);
  return offerableOffice(state, rng, `min_${dept}`);
}

function deptOfficeId(
  state: GameState, rng: Rng, tier: 3 | 4,
  /** a front-bench minister's job, rather than a minor party's single spokesperson rung */
  frontbench = false
): OfficeId {
  const bg = BACKGROUNDS[state.player.background];
  const dept = (bg.deptAffinity.length > 0 && rng.chance(0.5)
    ? rng.pick(bg.deptAffinity)
    : rng.pick(Object.keys(DEPARTMENTS))) as UkDepartmentId;
  if (tier === 4) return `sos_${dept}`;
  return frontbench ? ministerOffice(state, rng, dept) : `min_${dept}`;
}

/** the next rung the player would plausibly be offered */
export function nextOfficeFor(state: GameState, rng: Rng): OfficeId | null {
  // computeNextOffice reasons entirely in Westminster office ids — the whole
  // ladder (tiers, the Treasury sub-ladder, skip chances, great offices) is shaped
  // that way. Rather than fork 500 lines per chamber, its answer is translated
  // onto the live chamber's equivalent rung at the last moment.
  const target = offerableOffice(state, rng, computeNextOffice(state, rng));
  // never offer the player a post they already hold — that reads as a no-op
  // "reshuffle" offering you your own job. Skip this cycle instead.
  return target === state.player.officeId ? null : target;
}


function computeNextOffice(state: GameState, rng: Rng): OfficeId | null {
  const tier = playerTier(state);
  const bg = BACKGROUNDS[state.player.background];

  // climbing the Treasury ladder: a sitting Treasury minister may be moved one
  // rung up (Exchequer → Financial → Minister of State → Chief Secretary →
  // Chancellor). The Chief Secretary and Chancellor jumps are deliberately rare.
  // If they don't climb, the normal tier logic below can still move them out of
  // the Treasury (a lateral to another department) or dismiss them.
  const cur = state.player.officeId;
  if (!onMinorPartyTrack(state) && cur && TREASURY_LADDER.includes(cur)) {
    const next = TREASURY_LADDER[TREASURY_LADDER.indexOf(cur) + 1];
    if (next) {
      const climbChance =
        next === 'chief_sec' ? 0.18 : next === 'sos_treasury' ? 0.3 : 0.5;
      if (rng.chance(climbChance)) return next;
    }
  }

  // minor parties have a single spokesperson rung (min_*). A backbencher is made
  // a spokesperson; an existing spokesperson is only ever offered a DIFFERENT
  // brief (never the one they already hold), and only occasionally — the next
  // step up from there is the leadership, via a contest.
  if (onMinorPartyTrack(state)) {
    if (tier >= 3) {
      if (!rng.chance(0.5)) return null; // keep brief-switches occasional
      const current = state.player.officeId ? OFFICES[state.player.officeId].department : undefined;
      const affinity = bg.deptAffinity.filter((d) => d !== current);
      const others = (Object.keys(DEPARTMENTS) as (keyof typeof DEPARTMENTS)[])
        .filter((d) => d !== current);
      const dept = affinity.length > 0 && rng.chance(0.5) ? rng.pick(affinity) : rng.pick(others);
      return `min_${dept}`;
    }
    return deptOfficeId(state, rng, 3); // tier 0/1/2 → a first spokesperson brief
  }

  // career memory: a returning ex-minister on the backbenches isn't sent back
  // to PPS — bring them in near their peak (peak tier, or one below).
  const peak = (state.player.flags._peakTier as number) ?? 0;
  if (tier === 0 && peak >= 3) {
    const comebackTier = rng.chance(0.6) ? peak : peak - 1;
    if (comebackTier >= 4) return deptOfficeId(state, rng, 4);
    if (comebackTier === 3) return deptOfficeId(state, rng, 3, true);
    // peak was a whip/PPS — fall through to the normal ladder
  }

  if (tier === 0) {
    // a rare meteoric rise: an exceptional newcomer is handed a ministry without
    // the usual PPS/whip apprenticeship
    const s = state.player.stats;
    if (s.competence > 65 && s.profile > 55 && s.partyStanding > 60 && rng.chance(0.15)) {
      return deptOfficeId(state, rng, 3, true);
    }
    return rng.chance(0.55) ? 'pps' : 'whip';
  }
  if (tier === 1 || tier === 2) {
    // a sitting Whip is the natural pick for promotion into the whips' office
    if (state.player.officeId === 'whip' && rng.chance(0.2)) return 'chiefWhip';
    return deptOfficeId(state, rng, 3, true);
  }
  if (tier === 3) {
    // "new ministerial role" (a lateral move to a fresh brief) is the common
    // offer; an actual promotion to Secretary of State is the rarer ~40%.
    const current = state.player.officeId ? OFFICES[state.player.officeId].department : undefined;
    if (rng.chance(0.6)) {
      // lateral: a different department at the same (minister) rank
      const others = (Object.keys(DEPARTMENTS) as (keyof typeof DEPARTMENTS)[])
        .filter((d) => d !== current);
      const dept = bg.deptAffinity.length > 0 && rng.chance(0.4)
        ? rng.pick(bg.deptAffinity)
        : rng.pick(others);
      return ministerOffice(state, rng, dept as UkDepartmentId);
    }
    // a tier-4 promotion is usually a Secretary of State, but there are other seats
    const special = pickSpecialPost(state, rng, promotionPosts(state));
    if (special) return special;
    const dept = current && rng.chance(0.45)
      ? current
      : bg.deptAffinity.length > 0 && rng.chance(0.4)
        ? rng.pick(bg.deptAffinity)
        : rng.pick(Object.keys(DEPARTMENTS)) as keyof typeof DEPARTMENTS;
    return `sos_${dept}`;
  }
  if (tier === 4) {
    // a sitting Cabinet minister is reshuffled AROUND the Cabinet — a sideways move to
    // a different department (or, occasionally, a promotion into a great office of state)
    // so they don't sit in one brief for a decade. Every target is of cabinet rank, so it
    // reads as a lateral shuffle; a real step down is `demotionFor`, and says so.
    const special = pickSpecialPost(state, rng, cabinetMovePosts(state));
    if (special) return special;
    const cur = state.player.officeId;
    const current = cur ? OFFICES[cur].department : undefined;
    if (cur && OFFICES[cur].department && !GREAT_OFFICES.includes(cur) && rng.chance(0.22)) {
      return rng.pick(GREAT_OFFICES.filter((o) => o !== cur));
    }
    const others = (Object.keys(DEPARTMENTS) as (keyof typeof DEPARTMENTS)[]).filter((d) => d !== current);
    if (others.length === 0) return null;
    const affinity = bg.deptAffinity.filter((d) => d !== current);
    const dept = affinity.length > 0 && rng.chance(0.4) ? rng.pick(affinity) : rng.pick(others);
    return `sos_${dept}`;
  }
  return null;
}

// ---------- office changes ----------

/** remember the highest tier the player has ever held, for comebacks */
export function recordPeakTier(state: GameState): void {
  const tier = playerTier(state);
  const peak = (state.player.flags._peakTier as number) ?? 0;
  if (tier > peak) state.player.flags._peakTier = tier;
}

/** a target office on which the Deputy-PM / First-Secretary overlay can sit */
function deputyEligibleOffice(officeId: OfficeId): boolean {
  // a full cabinet office: a departmental Secretary of State (not the Chief
  // Secretary), the Chancellor of the Duchy or the Leader of the House
  return officeId === 'leader_house' || officeId === 'chancellor_duchy'
    || (OFFICES[officeId]?.tier === 4 && !!OFFICES[officeId]?.department && officeId !== 'chief_sec');
}

/** whether the PM lets the player keep the deputy title across a move — scaled by the
 *  PM's regard (leader relationship + party standing), never certain either way */
function pmKeepsDeputy(state: GameState, rng: Rng): boolean {
  const regard = getRelationship(state, 'leader')?.value ?? 0;       // ~ -100..100
  const standing = state.player.stats.partyStanding;                 // 0..100
  const chance = clamp(0.25 + (regard - 30) / 100 + (standing - 55) / 150, 0.05, 0.9);
  return rng.chance(chance);
}

export function giveOffice(
  state: GameState, rng: Rng, officeId: OfficeId, how: 'appointed' | 'promoted', keepDeputy = false
): void {
  // belt and braces: a couple of paths build an office id directly from a
  // department rather than going through nextOfficeFor, so translate here too.
  // Idempotent — an office already in the live chamber passes straight through.
  const fitted = offerableOffice(state, rng, officeId);
  // in a joint Executive a post the party does not hold is never handed over
  if (!fitted && state.government.executive) return;
  officeId = fitted ?? officeId;
  // vacate any cabinet-level post the player held
  removePlayerFromFrontbench(state, rng);
  // a select-committee chair must give up the chair to take a frontbench office
  clearCommitteeChair(state, 'tookOffice');
  // a deputy normally loses the title on a move; keepDeputy (the PM's regard) carries it
  // across — but only onto another deputy-eligible brief
  if (!(keepDeputy && deputyEligibleOffice(officeId))) clearPlayerDeputyPM(state);
  state.player.officeId = officeId;
  state.player.officeSinceDay = state.day;
  recordPeakTier(state);
  // only government/opposition players occupy a tracked cabinet seat; minor-party
  // spokesperson roles are not part of any NPC bench
  if (onFrontbenchTrack(state) && (officeId === PM_CHIEF_SEC || benchOffices(state).includes(officeId))) {
    // displace the NPC holder — drop them to the backbenches so they don't keep a
    // stale title (a "ghost minister" who later shows the wrong role in a contest)
    const side = frontbenchSide(state);
    const post = state.government[side].find((p) => p.officeId === officeId);
    const displaced = post && post.characterId !== 'player' ? state.characters[post.characterId] : undefined;
    if (displaced) displaced.officeId = null;
    setFrontbenchPost(state, side, officeId, 'player');
  }
  reconcileEqualitiesBrief(state);
  state.history.push({
    kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId, how,
    roleSide: currentRoleSide(state), partyId: state.player.partyId,
  });
}

function removePlayerFromFrontbench(state: GameState, rng: Rng): void {
  const prev = state.player.officeId;
  // the PM's Chief Secretary was the PM's choice of person: nobody inherits it
  if (prev === PM_CHIEF_SEC) {
    state.government.cabinet = state.government.cabinet.filter((p) => p.officeId !== PM_CHIEF_SEC);
    return;
  }
  if (onFrontbenchTrack(state) && prev && benchOffices(state).includes(prev)) {
    // the Executive's formation may already have handed the post to another
    // party's minister; that holder is not replaced
    if (state.government.executive
      && state.government[frontbenchSide(state)].find((p) => p.officeId === prev)?.characterId !== 'player') return;
    const replacement = newFrontbencher(state, rng, state.player.partyId, prev);
    setFrontbenchPost(state, frontbenchSide(state), prev, replacement.id);
  }
}

export function stripOffice(
  state: GameState,
  rng: Rng,
  how: 'dismissed' | 'resigned' | 'leftOffice'
): void {
  removePlayerFromFrontbench(state, rng);
  clearPlayerDeputyPM(state);
  state.player.officeId = null;
  state.player.officeSinceDay = null;
  reconcileEqualitiesBrief(state);
  state.history.push({ kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: null, how });
}

/** clear the Deputy-PM overlay when the player loses the underlying SoS post */
function clearPlayerDeputyPM(state: GameState): void {
  if (state.player.flags._isDeputyPM || state.player.flags._govOverlayOpen) {
    delete state.player.flags._isDeputyPM;
    delete state.player.flags._govOverlayOpen;
    // close the concurrent overlay span on the profile timeline
    state.history.push({ kind: 'deputyOverlay', date: state.day, action: 'end' });
    if (state.government.deputyPmId === 'player') {
      state.government.deputyPmId = undefined;
      state.government.deputyTitle = undefined;
    }
  }
}

/** the Deputy-PM / First-Secretary role only exists in government. If the player has
 *  fallen into opposition (a lost election, or a mid-term change of government), drop
 *  the overlay — you can never be a "shadow Deputy PM". Called each turn. */
export function reconcilePlayerDeputy(state: GameState): void {
  // nobody deputises for themselves: the head of government holds no deputy's post
  if (playerIsLeader(state) && state.player.partyId === state.government.governingParty) {
    clearPlayerDeputyPM(state);
    return;
  }
  if ((state.player.flags._isDeputyPM || state.player.flags._govOverlayOpen) && !playerInGovernmentBloc(state)) {
    const role = state.player.flags._isDeputyPM
      ? `the office of ${deputyPrefix(state.government.deputyTitle, state.arena ?? 'uk')}`
      : 'their government office';
    clearPlayerDeputyPM(state);
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${state.player.name} loses ${role} as the party leaves government`,
    });
  }
}

/** The Deputy PM overlay follows the JUNIOR coalition partner's leader. Call when that
 *  party's leadership changes so the overlay moves to the new leader (or clears a stale
 *  player overlay). No-op outside a coalition, for other parties, or if the junior leader
 *  did not hold the DPM (e.g. they took a department brief instead). */
export function reassignJuniorPartnerDeputy(state: GameState, party: PartyId, newLeaderId: string): void {
  const partnered = state.government.arrangement === 'coalition' || state.government.arrangement === 'executive';
  if (!partnered || party !== state.government.coalitionPartner || !executiveInBeing(state)) return;
  const dpm = state.government.deputyPmId;
  const dpmWasJuniorLeader = !!dpm && (dpm === 'player'
    ? state.player.partyId === party
    : state.characters[dpm]?.partyId === party);
  if (!dpmWasJuniorLeader) return;
  const title = state.government.deputyTitle ?? 'dpm';
  clearPlayerDeputyPM(state); // clears _isDeputyPM + deputyPmId if it was 'player'
  state.government.deputyPmId = newLeaderId;
  state.government.deputyTitle = title;
  if (newLeaderId === 'player') {
    state.player.flags._isDeputyPM = true;
    state.player.flags._everDeputyPM = true;
    state.player.flags._everDeputyArena = state.arena ?? 'uk';
  }
}

/** ~75% of NPC governments run a single deputy (≈2/3 Deputy PM, ≈1/3 First
 *  Secretary of State), drawn from the strongest cabinet hand. Re-rolling this
 *  whole decision keeps the aggregate chance of a deputy at 75% at any snapshot,
 *  whether it runs at the start of a parliament or at a mid-term reshuffle. */
export function appointNpcDeputyPm(state: GameState, rng: Rng): void {
  // the deputy First Minister is nominated by the other community, not appointed
  if (state.government.executive) return;
  state.government.deputyPmId = undefined;
  state.government.deputyTitle = undefined;
  if (!rng.chance(0.75)) return;
  // candidates: governing-party cabinet Secretaries of State (a department) or the
  // Chancellor of the Duchy of Lancaster — never the Chief Whip / Chief Secretary,
  // and never a coalition partner's minister
  const pool = state.government.cabinet
    .filter((p) => p.characterId !== 'player'
      && (OFFICES[p.officeId]?.department || p.officeId === 'chancellor_duchy' || p.officeId === 'leader_house')
      && p.officeId !== 'chief_sec')
    .map((p) => ({ post: p, c: state.characters[p.characterId] }))
    .filter((x): x is { post: typeof x.post; c: Character } =>
      !!x.c && x.c.active && x.c.partyId === state.government.governingParty);
  if (pool.length === 0) return;
  // ~50% a great office of state (Chancellor/Home/Foreign), else another
  // secretary — and within the chosen bucket take the strongest by competence
  const great = pool.filter((x) => GREAT_OFFICES.includes(x.post.officeId));
  const other = pool.filter((x) => !GREAT_OFFICES.includes(x.post.officeId));
  const preferGreat = rng.chance(0.5);
  const primary = preferGreat ? great : other;
  const fallback = preferGreat ? other : great;
  const bucket = primary.length > 0 ? primary : fallback;
  if (bucket.length === 0) return;
  const best = bucket.sort((a, b) => b.c.competence - a.c.competence)[0];
  state.government.deputyPmId = best.c.id;
  state.government.deputyTitle = rng.chance(0.67) ? 'dpm' : 'firstSec';
}

/** the start-of-parliament re-decision: clears any holder (including a player
 *  deputy — re-earned each term) and re-rolls the NPC appointment */
function redecideNpcDeputyPm(state: GameState, rng: Rng): void {
  if (state.government.executive) return; // the Executive's formation decides it
  if (state.player.flags._isDeputyPM) {
    const dep = deputyPrefix(state.government.deputyTitle, state.arena ?? 'uk'); // capture before clearing
    // re-appointed for the new term only if still in government AND the PM still rates
    // you (relationship + standing + a little chance); losing government always loses it
    const eligible = playerInGovernmentBloc(state)
      && !!state.player.officeId && deputyEligibleOffice(state.player.officeId);
    if (eligible && pmKeepsDeputy(state, rng)) return; // kept — no NPC re-decision, no notice
    clearPlayerDeputyPM(state); // records the overlay end on the timeline
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${state.player.name} is dropped as ${dep} in the post-election reshuffle`,
    });
  }
  appointNpcDeputyPm(state, rng);
}

/** a reshuffle of the governing cabinet may add, drop or move the deputy — but
 *  never disturbs a sitting PLAYER deputy (whose tenure is governed elsewhere,
 *  to keep the player's odds of holding it exactly as before) */
function reshuffleNpcDeputyPm(state: GameState, rng: Rng): void {
  if (state.government.deputyPmId === 'player') return;
  appointNpcDeputyPm(state, rng);
}

/** the player-PM names a cabinet Secretary of State as their Deputy PM / First
 *  Secretary. Only a departmental SoS (never the Chief Whip) is eligible. */
export function setDeputyPmCore(state: GameState, _rng: Rng, characterId: string): void {
  if (!playerIsLeader(state) || !playerInGovernment(state) || state.government.executive) return;
  if (characterId === 'player' || characterId === state.government.deputyPmId) return;
  const post = state.government.cabinet.find((p) => p.characterId === characterId);
  // a departmental SoS or the Chancellor of the Duchy of Lancaster — not the Chief
  // Whip, the Chief Secretary, or a territorial secretary
  if (!post || (!OFFICES[post.officeId]?.department && post.officeId !== 'chancellor_duchy' && post.officeId !== 'leader_house') || post.officeId === 'chief_sec') return;
  delete state.player.flags._isDeputyPM;
  state.government.deputyPmId = characterId;
  state.government.deputyTitle = state.government.deputyTitle ?? 'dpm';
  const name = state.characters[characterId]?.name ?? 'a senior minister';
  const prefix = deputyPrefix(state.government.deputyTitle, state.arena ?? 'uk');
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${state.player.name} appoints ${name} ${prefix}`,
  });
}

// ---------- reshuffles ----------

export function runReshuffle(state: GameState, rng: Rng, emergency = false): void {
  if (!onFrontbenchTrack(state) || playerIsLeader(state)) return;
  // dedupe: if a player-facing reshuffle outcome (offer/dismissal) is already
  // queued and unresolved, don't stack a second on top. Two reshuffle triggers
  // can land within days of each other (e.g. a periodic reshuffle and an NPC
  // leader takeover); without this guard each queues its own appointment and the
  // first is silently overwritten — the same-month double-promotion glitch.
  if (state.forcedQueue.some((e) => e.kind === 'reshuffleOffer' || e.kind === 'dismissal')) return;

  const tier = playerTier(state);
  // a minister of any Executive party sits in the cabinet, not a shadow one
  const inGov = playerInGovernmentBloc(state);
  const leaderName = characterName(
    state,
    playerInGovernment(state) ? state.government.pmId : getRelationship(state, 'leader')?.characterId
  );

  state.history.push({
    kind: 'event', date: state.day,
    headline: emergency
      ? `${leaderName} forced into emergency ${inGov ? 'cabinet' : 'shadow cabinet'} reshuffle as polls slide`
      : inGov
        ? `${leaderName} reshuffles the cabinet`
        : `${leaderName} shakes up the shadow cabinet`,
  });

  // churn 1-2 NPC frontbench posts, with named winners and losers (leave any
  // coalition-partner ministers alone — they belong to the junior party)
  const side = frontbenchSide(state);
  const churnable = state.government[side].filter((p) =>
    p.characterId !== 'player' && state.characters[p.characterId]?.partyId === state.player.partyId);
  for (const post of rng.shuffle(churnable).slice(0, rng.int(1, emergency ? 3 : 2))) {
    const old = state.characters[post.characterId];
    if (old) old.officeId = null;
    const fresh = newFrontbencher(state, rng, state.player.partyId, post.officeId);
    post.characterId = fresh.id;
    const postTitle = inGov ? OFFICES[post.officeId].title : OFFICES[post.officeId].shadowTitle;
    state.history.push({
      kind: 'event', date: state.day,
      headline: old
        ? `${fresh.name} takes over as ${postTitle}; ${old.name} returns to the backbenches`
        : `${fresh.name} appointed ${postTitle}`,
    });
  }

  // a reshuffle of the governing cabinet may add/drop/move the deputy PM
  if (inGov) reshuffleNpcDeputyPm(state, rng);

  // is the player for the chop?
  if (state.player.officeId && !playerIsLeader(state)) {
    const holdScore = eligibilityScore(state, state.player.officeId) + rng.normal(0, 5);
    const floor = 39 + tier * 3 + (emergency ? 6 : 0);
    if (holdScore < floor || (state.player.flags.scandal && rng.chance(0.7))) {
      state.forcedQueue.push({ kind: 'dismissal' });
      return;
    }
  }

  // due a promotion / sideways move? A sitting Cabinet minister is left alone unless
  // they've served a good while (a fresh Secretary of State isn't shuffled out at every
  // reshuffle — that churns them too fast; the move-cadence handles longer-tenure moves).
  // A just-appointed minister of ANY rank is also off-limits in a routine reshuffle:
  // an MP handed a brief one fortnight and yanked to another the next reads as a glitch,
  // not a career. This closes the "same-month double promotion" where two reshuffles fire
  // days apart and the first appointment is overwritten before it can mean anything.
  const tenureYears = (state.day - (state.player.officeSinceDay ?? state.day)) / 365;
  const justAppointed = state.player.officeId != null && tenureYears < 0.75 && !emergency;
  const settled = (tier === 4 && tenureYears < 2.5 && !emergency) || justAppointed;
  const demotedTo = settled ? null : demotionFor(state, rng);
  if (demotedTo) {
    state.forcedQueue.push({ kind: 'reshuffleOffer', payload: { officeId: demotedTo, demotion: true } });
    return;
  }
  const target = settled ? null : nextOfficeFor(state, rng);
  if (target) {
    const score = eligibilityScore(state, target) + rng.normal(0, 6);
    if (score >= offerThreshold(target)) {
      state.forcedQueue.push({ kind: 'reshuffleOffer', payload: { officeId: target } });
      return;
    }
  }

  // not promotable — perhaps a sideways move to a fresh department.
  // Secretaries of State are moved around less often than junior ministers.
  // A minister appointed only weeks ago is not moved again in the same breath
  // (same just-appointed guard as the promotion branch above).
  const currentOffice = state.player.officeId ? OFFICES[state.player.officeId] : null;
  const sidewaysChance = currentOffice?.tier === 4 ? 0.15 : 0.3;
  if (currentOffice?.department && !justAppointed && rng.chance(sidewaysChance)) {
    const otherDepts = (Object.keys(DEPARTMENTS) as UkDepartmentId[])
      .filter((d) => d !== currentOffice.department);
    const dept = rng.pick(otherDepts);
    const sidewaysTo = offerableOffice(
      state, rng, currentOffice.tier === 4 ? `sos_${dept}` : ministerOffice(state, rng, dept));
    if (sidewaysTo && sidewaysTo !== state.player.officeId) {
      state.forcedQueue.push({
        kind: 'reshuffleOffer',
        payload: { officeId: sidewaysTo, sideways: true },
      });
    }
  }
}

/** an NPC-led party reshuffles its own front bench (texture for a living world) */
export function npcReshuffle(state: GameState, rng: Rng, party: PartyId): void {
  const side =
    party === state.government.governingParty ? 'cabinet'
    : party === state.government.oppositionParty ? 'shadowCabinet'
    : null;
  if (!side) return;
  const inGov = side === 'cabinet';
  const leaderName = characterName(
    state, inGov ? state.government.pmId : state.government.loId
  );
  // never churn a coalition partner's ministers (they belong to the junior party)
  const posts = state.government[side].filter((p) =>
    p.characterId !== 'player' && state.characters[p.characterId]?.partyId === party);
  const changed = rng.shuffle(posts).slice(0, rng.int(1, 2));
  if (changed.length === 0) return;
  for (const post of changed) {
    const old = state.characters[post.characterId];
    if (old) old.officeId = null;
    const fresh = newFrontbencher(state, rng, party, post.officeId);
    post.characterId = fresh.id;
  }
  const first = changed[0];
  const title = inGov ? OFFICES[first.officeId].title : OFFICES[first.officeId].shadowTitle;
  const newName = state.characters[first.characterId]?.name ?? 'a new face';
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${leaderName} reshuffles the ${inGov ? PARTIES[party].shortName + ' cabinet' : PARTIES[party].shortName + ' front bench'}; ${newName} appointed ${title}`,
  });

  // a reshuffle of the governing cabinet may add/drop/move the deputy PM
  if (inGov) reshuffleNpcDeputyPm(state, rng);
}

/** very rare: an NPC frontbencher steps back from public life */
export function npcFrontbencherRetires(state: GameState, rng: Rng, party: PartyId): void {
  const side =
    party === state.government.governingParty ? 'cabinet'
    : party === state.government.oppositionParty ? 'shadowCabinet'
    : null;
  if (!side) return;
  const inGov = side === 'cabinet';
  // only the party's own posts: in a joint Executive the cabinet seats several parties
  const post = rng.pick(state.government[side].filter((p) =>
    p.characterId !== 'player' && (!state.government.executive || postParty(state, p) === party)));
  if (!post) return;
  const old = state.characters[post.characterId];
  if (old) { old.officeId = null; old.active = false; }
  const fresh = newFrontbencher(state, rng, party, post.officeId);
  post.characterId = fresh.id;
  const title = inGov ? OFFICES[post.officeId].title : OFFICES[post.officeId].shadowTitle;
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${old?.name ?? 'A senior figure'} steps down from front-line politics; ${fresh.name} takes over as ${title}`,
  });

  // if the deputy PM was the one who retired, the post is re-decided
  if (inGov && old && state.government.deputyPmId === old.id) {
    reshuffleNpcDeputyPm(state, rng);
  }
}

// ---------- named bench pool & player-led reshuffles ----------

/** which emphasis a player-led reshuffle promotes on */
export type ReshuffleTilt = 'loyalty' | 'talent' | 'balance';

/** True when the player, as leader, actually controls a front bench they could
 *  reshuffle: a sitting PM (the government cabinet) or the official Leader of the
 *  Opposition (the shadow cabinet). A minor-party / junior-coalition leader controls
 *  neither, so the reshuffle button is theirs to look at, not to press. */
export function playerControlsOwnBench(state: GameState): boolean {
  if (!playerIsLeader(state)) return false;
  if (playerIsPM(state)) return true;
  return state.player.partyId === state.government.oppositionParty;
}

/** the side + party the player-leader's own bench sits on (or null if they hold no
 *  controllable bench). */
function playerBenchSide(state: GameState): { side: 'cabinet' | 'shadowCabinet'; party: PartyId } | null {
  if (!playerControlsOwnBench(state)) return null;
  return playerIsPM(state)
    ? { side: 'cabinet', party: state.government.governingParty }
    : { side: 'shadowCabinet', party: state.government.oppositionParty };
}

/** every active MP of a party who could be brought onto the front bench — not
 *  currently seated in either cabinet, not a party leader/deputy, not the player.
 *  Sacked and reshuffled-out ministers linger here, so cabinet-building draws on a
 *  real, persistent pool of named figures rather than an endless supply of anonymous
 *  newcomers. Sorted strongest-first for stable display. */
export function benchPoolFor(state: GameState, party: PartyId): Character[] {
  const seated = new Set<string>();
  for (const s of ['cabinet', 'shadowCabinet'] as const) {
    for (const p of state.government[s]) seated.add(p.characterId);
  }
  seated.add(state.government.pmId);
  seated.add(state.government.loId);
  if (state.government.deputyPmId) seated.add(state.government.deputyPmId);
  return Object.values(state.characters)
    .filter((c) => c.active && c.partyId === party && c.id !== 'player' && !seated.has(c.id))
    .sort((a, b) => b.competence - a.competence);
}

/** score a candidate for appointment under a given emphasis, with a small edge
 *  to the leader's own wing */
function appointeeScore(c: Character, tilt: ReshuffleTilt, rng: Rng, wing: Wing | null): number {
  const loy = c.loyalty ?? 0;
  const edge = wingEdge(c, wing);
  if (tilt === 'loyalty') return loy * 1.4 + c.competence * 0.4 + edge + rng.normal(0, 6);
  if (tilt === 'talent') return c.competence * 1.4 + loy * 0.2 + edge + rng.normal(0, 6);
  return c.competence * 0.8 + loy * 0.6 + edge + rng.normal(0, 8); // balance
}

/** choose who to promote into `officeId`, drawn from the party's real bench pool by
 *  the leader's chosen emphasis. Removes the pick from the passed working pool (so a
 *  multi-seat reshuffle never appoints the same person twice) and tops up with a
 *  freshly-generated named MP when the pool runs thin. Marks the appointee with a
 *  bump of loyalty — a job is a favour they remember. */
function pickAppointee(
  state: GameState, rng: Rng, party: PartyId, officeId: OfficeId, tilt: ReshuffleTilt,
  workingPool: Character[]
): Character {
  if (workingPool.length === 0) {
    const fresh = newFrontbencher(state, rng, party, officeId);
    fresh.loyalty = Math.round(clamp((fresh.loyalty ?? 0) + 15, -100, 100));
    return fresh;
  }
  // score each candidate ONCE (drawing the noise inside a sort comparator would make
  // it inconsistent), then take the strongest
  const wing = leaderWing(state, party);
  let chosen = workingPool[0];
  let best = appointeeScore(chosen, tilt, rng, wing);
  for (let i = 1; i < workingPool.length; i++) {
    const s = appointeeScore(workingPool[i], tilt, rng, wing);
    if (s > best) { best = s; chosen = workingPool[i]; }
  }
  const idx = workingPool.indexOf(chosen);
  if (idx >= 0) workingPool.splice(idx, 1);
  chosen.loyalty = Math.round(clamp((chosen.loyalty ?? 0) + 15, -100, 100));
  return chosen;
}

/** mean competence of the player-leader's own-party front bench (excludes coalition
 *  partners and the player). 0 when the player holds no bench. */
export function cabinetStrength(state: GameState): number {
  const bench = playerBenchSide(state);
  if (!bench) return 0;
  const members = state.government[bench.side]
    .filter((p) => p.characterId !== 'player' && state.characters[p.characterId]?.partyId === bench.party)
    .map((p) => state.characters[p.characterId])
    .filter((c): c is Character => Boolean(c));
  if (members.length === 0) return 0;
  return members.reduce((s, c) => s + c.competence, 0) / members.length;
}

/** mean loyalty of the player-leader's own-party front bench (-100..100). 0 when
 *  the player holds no bench or no member carries a loyalty reading. */
export function cabinetLoyalty(state: GameState): number {
  const bench = playerBenchSide(state);
  if (!bench) return 0;
  const members = state.government[bench.side]
    .filter((p) => p.characterId !== 'player' && state.characters[p.characterId]?.partyId === bench.party)
    .map((p) => state.characters[p.characterId])
    .filter((c): c is Character => Boolean(c));
  if (members.length === 0) return 0;
  return members.reduce((s, c) => s + (c.loyalty ?? 0), 0) / members.length;
}

/** How the player-leader's own front bench bears on their authority: a strong,
 *  loyal cabinet steadies them (negative pressure), a weak or mutinous one leaves
 *  them exposed (positive pressure). Fed into the coup / no-confidence hazards so
 *  cabinet composition is a real defence — who you appoint changes how safe you are.
 *  Deliberately modest in magnitude so it modulates the existing drivers (polling,
 *  scandal, rebellion) rather than swamping them. Zero when the player holds no bench. */
export function cabinetAuthorityPressure(state: GameState): number {
  if (!playerControlsOwnBench(state)) return 0;
  const strength = cabinetStrength(state); // ~25..92, neutral ≈ 55
  const loyalty = cabinetLoyalty(state);   // -100..100, neutral ≈ 0
  const raw = (55 - strength) * 0.35 + (-loyalty) * 0.16;
  return clamp(raw, -12, 14);
}

/** The shared heterogeneous churn engine. For a set of vacated seats on `party`'s
 *  bench it drops the outgoing holders, elevates sitting ministers into the senior
 *  vacancies (a lateral or a promotion, one hop only) and backfills the rest with
 *  fresh blood from the bench pool. Never touches the player (their seat is handled
 *  separately) or a coalition partner's ministers. Re-decides the deputy PM in
 *  government. Returns up to three headline strings describing the moves. Shared by
 *  the player-led reshuffle and a new NPC leader forming their government. */
function runBenchChurn(
  state: GameState, rng: Rng,
  opts: { side: 'cabinet' | 'shadowCabinet'; party: PartyId; churnPosts: CabinetPost[]; tilt: ReshuffleTilt }
): string[] {
  const { side, party, churnPosts, tilt } = opts;
  const inGov = side === 'cabinet';
  const titleOf = (officeId: OfficeId) => inGov ? OFFICES[officeId].title : OFFICES[officeId].shadowTitle;
  const ownPosts = state.government[side].filter((p) =>
    p.characterId !== 'player' && state.characters[p.characterId]?.partyId === party);
  const pool = benchPoolFor(state, party);
  // sitting own-party ministers who could be MOVED into a vacated seat (a lateral, or
  // a promotion) — everyone not being churned out, not the player, not the deputy PM.
  const churnSet = new Set(churnPosts.map((p) => p.officeId));
  const movable = ownPosts
    .filter((p) => !churnSet.has(p.officeId) && p.characterId !== state.government.deputyPmId)
    .map((p) => ({ officeId: p.officeId, c: state.characters[p.characterId] }))
    .filter((x): x is { officeId: OfficeId; c: Character } => !!x.c);
  // pecking order of a seat: great offices sit above the rest, then by tier/rank
  const seniority = (officeId: OfficeId) => {
    const o = OFFICES[officeId];
    return (GREAT_OFFICES.includes(officeId) ? 100 : 0) + (o?.tier ?? 0) * 10 + (o?.rank ?? 0);
  };
  const wing = leaderWing(state, party);
  const moverScore = (c: Character) => wingEdge(c, wing) + (
    tilt === 'loyalty' ? (c.loyalty ?? 0) * 1.2 + c.competence * 0.4 + rng.normal(0, 8)
    : tilt === 'talent' ? c.competence * 1.2 + (c.loyalty ?? 0) * 0.2 + rng.normal(0, 8)
    : c.competence * 0.7 + (c.loyalty ?? 0) * 0.5 + rng.normal(0, 10));
  const lateralChance = (officeId: OfficeId) => {
    let base = GREAT_OFFICES.includes(officeId) ? 0.6 : 0.35;
    if (tilt === 'talent') base += 0.12;
    else if (tilt === 'loyalty') base += 0.04;
    return base;
  };
  const LATERAL_CAP = 3; // keep it bounded, and the outcome text readable

  const moves: string[] = [];
  let lateralCount = 0;
  let strongAmbitiousDropped: Character | undefined;
  // fill the most senior vacancies first, so promotions flow UP into the top jobs
  const ordered = [...churnPosts].sort((a, b) => seniority(b.officeId) - seniority(a.officeId));
  for (const post of ordered) {
    const old = state.characters[post.characterId];
    if (old) {
      old.officeId = null;
      old.active = true;
      // being dropped stings — the more so if you were loyal and still got the chop
      old.loyalty = Math.round(clamp((old.loyalty ?? 0) - 20, -100, 100));
      if (old.competence > 70 && old.traits.includes('ambitious') && !strongAmbitiousDropped) {
        strongAmbitiousDropped = old;
      }
    }
    // a lateral/promotion: elevate a sitting minister from a no-more-senior seat into
    // this vacancy, then backfill THEIR old seat with fresh blood. One hop only.
    const eligible = movable.filter((m) => seniority(post.officeId) >= seniority(m.officeId));
    if (eligible.length > 0 && lateralCount < LATERAL_CAP && rng.chance(lateralChance(post.officeId))) {
      // score each candidate once, then take the strongest (see note in pickAppointee)
      let mover = eligible[0];
      let bestMover = moverScore(mover.c);
      for (let i = 1; i < eligible.length; i++) {
        const s = moverScore(eligible[i].c);
        if (s > bestMover) { bestMover = s; mover = eligible[i]; }
      }
      const fromOffice = mover.officeId;
      const promotion = seniority(post.officeId) > seniority(fromOffice);
      mover.c.officeId = post.officeId;
      mover.c.loyalty = Math.round(clamp((mover.c.loyalty ?? 0) + (promotion ? 8 : 3), -100, 100));
      setFrontbenchPost(state, side, post.officeId, mover.c.id);
      movable.splice(movable.indexOf(mover), 1); // no longer sitting where they were
      const fill = pickAppointee(state, rng, party, fromOffice, tilt, pool);
      fill.officeId = fromOffice;
      setFrontbenchPost(state, side, fromOffice, fill.id);
      lateralCount += 1;
      if (moves.length < 3) {
        moves.push(promotion
          ? `${mover.c.name} is promoted from ${titleOf(fromOffice)} to ${titleOf(post.officeId)}`
          : `${mover.c.name} moves from ${titleOf(fromOffice)} to ${titleOf(post.officeId)}`);
      }
      continue;
    }
    // otherwise, fresh blood from the back benches
    const fresh = pickAppointee(state, rng, party, post.officeId, tilt, pool);
    fresh.officeId = post.officeId;
    setFrontbenchPost(state, side, post.officeId, fresh.id);
    if (moves.length < 3 && old) moves.push(`${fresh.name} replaces ${old.name} as ${titleOf(post.officeId)}`);
  }

  // a strong, ambitious minister dumped to the backbenches becomes the natural rival —
  // the seed of a future leadership challenge (only meaningful for the player's own party)
  if (strongAmbitiousDropped && party === state.player.partyId && rng.chance(0.4)) {
    const rivalRel = state.relationships.find((r) => r.kind === 'rival');
    if (rivalRel) { rivalRel.characterId = strongAmbitiousDropped.id; rivalRel.value = clamp(rivalRel.value - 20, -100, 100); }
  }
  // a remake of the governing cabinet may add, drop or move the deputy PM
  if (inGov) reshuffleNpcDeputyPm(state, rng);
  return moves;
}

/** the rank-noun for a destination office: 'the cabinet' / 'the shadow cabinet' for a
 *  full cabinet post, 'a ministerial role' for a Minister of State, 'a junior role' for
 *  a whip or PPS — so a "brought in" beat reads correctly at every rank. */
function roleNoun(officeId: OfficeId, inGov: boolean): string {
  const tier = OFFICES[officeId]?.tier ?? 0;
  if (tier >= 4) return inGov ? 'the cabinet' : 'the shadow cabinet';
  if (tier === 3) return 'a ministerial role';
  return 'a junior role';
}

/** is `to` a promotion from `from`: a higher rank, or a great office from a lesser one */
function isStepUp(from: OfficeId, to: OfficeId): boolean {
  return OFFICES[to].tier > OFFICES[from].tier
    || (OFFICES[to].tier === OFFICES[from].tier && isGreatOffice(to) && !isGreatOffice(from));
}

export type FormationFate = 'retained' | 'moved' | 'promoted' | 'sacked' | 'broughtIn' | 'none';

/** When a new NPC leader forms their government, decide what becomes of the player,
 *  keyed off their (just-reseeded) standing with the incoming leader, their eligibility
 *  for the job, scandal, and noise. A sitting minister is kept, moved sideways, promoted
 *  or sacked; a backbencher of the party may be brought in. `none` = leave them be (a
 *  backbencher who doesn't get the call — no card is shown). Returns a target office for
 *  the moved / promoted / broughtIn cases. */
export function decideFormationFate(state: GameState, rng: Rng): { fate: FormationFate; officeId?: OfficeId } {
  const leaderVal = getRelationship(state, 'leader')?.value ?? 0;
  const cur = state.player.officeId;
  const scandal = !!state.player.flags.scandal;

  // any government office (cabinet, Minister of State, whip or PPS) — a sitting minister
  // whom the new leader keeps, moves or sacks. The handler already excludes the leader.
  if (cur === PM_CHIEF_SEC) {
    // the job was the last PM's to give; a former holder is found another
    return { fate: 'moved', officeId: deptOfficeId(state, rng, 4) };
  }
  if (cur) {
    const score = eligibilityScore(state, cur) + leaderVal * 0.25 + rng.normal(0, 8) - (scandal ? 18 : 0);
    if (score < 44 || (scandal && rng.chance(0.6))) return { fate: 'sacked' };
    if (score >= 58) {
      // strong: usually retained, occasionally promoted into a bigger job
      if (rng.chance(0.3)) {
        const target = nextOfficeFor(state, rng);
        if (target && target !== cur) return { fate: isStepUp(cur, target) ? 'promoted' : 'moved', officeId: target };
      }
      return { fate: 'retained' };
    }
    // middling: kept, or shuffled sideways
    if (rng.chance(0.5)) {
      const target = nextOfficeFor(state, rng);
      if (target && target !== cur) return { fate: 'moved', officeId: target };
    }
    return { fate: 'retained' };
  }

  // a backbencher of the party: a chance the new leader plucks them into the team
  const target = nextOfficeFor(state, rng);
  if (target) {
    const score = eligibilityScore(state, target) + leaderVal * 0.25 + rng.normal(0, 8) - (scandal ? 18 : 0);
    if (score >= 52 && rng.chance(0.5)) return { fate: 'broughtIn', officeId: target };
  }
  return { fate: 'none' };
}

/** Does the card currently in play stop the player opening a reshuffle? Only an ordinary
 *  deck card ('normal') is safe to supersede. Everything else is business that would be
 *  destroyed by swapping it out: forced decisions (a leadership contest, an election, a
 *  confidence vote, an office offer…), the multi-step set-pieces ('budget' | 'pmqs' |
 *  'conference'), and calendar beats — `nextStep` rolls `calendarDone` forward to the
 *  NEXT occurrence before the card is shown, so discarding one silently loses that
 *  year's budget / local elections / snap-election prompt.
 *
 *  A card that is merely showing its OUTCOME is not blocked here: the store dismisses it
 *  through the normal continue path first (so its day-advance is never skipped) and then
 *  opens the reshuffle. That was the most frequent false-block on the button.
 *
 *  Shared by the Cabinet screen's button and openPlayerReshuffle so the greying and the
 *  guard can never disagree. */
export function isReshuffleBlocking(card: DrawnCard | null | undefined): boolean {
  if (!card) return false;
  if (card.outcome) return false; // resolved — the store continues it, then reshuffles
  return card.kind !== 'normal';
}

/** Remember that a reshuffle beat just fired, so the periodic reshuffle hazards don't
 *  stack a second one on top days later (a new leader's remake followed immediately by
 *  a routine reshuffle read as two reshuffles in two months). */
export function noteReshuffle(state: GameState, rng: Rng): void {
  state.player.flags._reshuffleCooldownUntil = state.day + rng.int(75, 150);
}

/** True while a recent reshuffle still suppresses the periodic reshuffle hazards. */
export function reshuffleOnCooldown(state: GameState): boolean {
  return state.day < ((state.player.flags._reshuffleCooldownUntil as number) ?? 0);
}

/** Raise the player-led reshuffle decision card (the "Reshuffle" button on the
 *  Cabinet screen). Surfaces immediately as the current decision, superseding an
 *  unanswered ordinary deck card — reshuffling is a deliberate act and time has not
 *  advanced, so swapping which prompt they face is safe. It will NOT interrupt the vital
 *  business covered by isReshuffleBlocking, and it refuses a card that already carries an
 *  outcome: only the normal continue path may dismiss that, or the card's day-advance
 *  would be skipped (the caller does this first — see gameStore.reshuffleCabinet). */
export function openPlayerReshuffle(state: GameState, rng: Rng): void {
  if (!playerControlsOwnBench(state)) return;
  // an election result waiting to be acknowledged (or a finished game) owns the screen:
  // the card would be overwritten unseen, and arming a cooldown here would re-impose the
  // very suppression the post-election reset just cleared
  if (state.pendingElectionId || state.gameOver) return;
  if (state.currentCard?.outcome) return;
  if (isReshuffleBlocking(state.currentCard)) return;
  state.currentCard = materializeForced(state, rng, { kind: 'playerReshuffle' });
  // NB: the cooldown is armed when the reshuffle is RESOLVED, not here — opening the
  // card and then picking "Hold off" must not cost the player months of world events.
}

// ---------- leadership ----------

export function leadershipBaseSupport(state: GameState): number {
  const s = state.player.stats;
  const pastLosses = (state.player.flags._contestLosses as number) ?? 0;
  const brokenPromises = (state.player.flags._brokenPromises as number) ?? 0;
  const nearMiss = state.player.flags._nearMiss !== undefined ? 5 : 0;
  return clamp(
    0.28 * s.partyStanding +
      0.18 * s.profile +
      0.15 * (50 + averageColleagueWarmth(state) / 2) +
      0.14 * s.competence +
      (playerTier(state) >= 4 ? 6 : 0) +
      (state.player.flags._isDeputyPM ? 12 : 0) +
      // a respected select-committee chair is a credible backbench figure
      (state.player.committeeChair || state.player.flags._wasCommitteeChair ? 3 : 0) +
      caucusContestBonus(state) +
      // a narrow last defeat earns "next time it's yours" credit (cleared next contest)
      nearMiss -
      3 * state.player.rebellionCount -
      7 * pastLosses -
      // a known promise-breaker: colleagues trust the next pledge less
      4 * brokenPromises,
    5, 90
  );
}

/** The player's accumulated RECORD as a leadership contender, on a 0–100 scale.
 *  This is the spine of B3: a contest's outcome should track who the player has
 *  BECOME, not just their day's stats. Four pillars, weighted:
 *    • party standing — the live measure of how the parliamentary party sees them;
 *    • highest office reached (peak tier) — a sitting/former Chancellor or Home Sec
 *      carries authority a never-promoted backbencher simply does not;
 *    • years served — seniority and a known quantity;
 *    • a public-appeal blend (profile/competence/approval) — the membership's pull.
 *  Deputy-PM, a committee chair, rebellions and prior contest losses adjust it.
 *  Pure, deterministic, no rng — safe for Squad D to call for display/branching. */
export function leadershipRecordScore(state: GameState): number {
  const s = state.player.stats;
  const peak = Math.max(playerTier(state), (state.player.flags._peakTier as number) ?? 0);
  // peak office, mapped to authority: backbench 0, PPS/whip ~tier1-2, Min of State 3,
  // Cabinet/Shadow Cabinet 4, leader 5. Each rung is worth a few points of headroom.
  const officeWeight = peak >= 5 ? 26 : peak >= 4 ? 20 : peak >= 3 ? 12 : peak >= 1 ? 5 : 0;
  const yearsServed = Math.max(0, (state.day - state.player.enteredParliament) / 365);
  const seniority = Math.min(10, yearsServed * 0.7); // a small seniority bonus; caps ~14 years
  const publicAppeal = 0.5 * s.profile + 0.3 * s.competence + 0.2 * s.constituencyApproval;
  const pastLosses = (state.player.flags._contestLosses as number) ?? 0;
  const brokenPromises = (state.player.flags._brokenPromises as number) ?? 0;
  const nearMiss = state.player.flags._nearMiss !== undefined ? 5 : 0;
  // Calibrated to share a scale with fieldStrengthScore: a maxed tier-4 figure (all
  // stats ~90) lands ~85, matching a maxed rival, so a heavyweight player is NOT a
  // structural underdog against a heavyweight field — record decides the gap.
  return clamp(
    0.45 * s.partyStanding +
      officeWeight +
      seniority +
      0.30 * publicAppeal +
      (state.player.flags._isDeputyPM ? 8 : 0) +
      (state.player.committeeChair || state.player.flags._wasCommitteeChair ? 3 : 0) +
      caucusContestBonus(state) +
      nearMiss -
      3 * state.player.rebellionCount -
      6 * pastLosses -
      4 * brokenPromises,
    0, 100
  );
}

/** The strongest rival in a contest field, scored on the SAME record scale as the
 *  player (deterministic — no rng noise), so the player's record can be compared
 *  head-to-head against the field they actually face. A bench thick with heavy-
 *  hitting Secretaries of State is a far tougher field than a scratch backbench one. */
export function fieldStrengthScore(state: GameState, fieldIds: string[]): number {
  let best = 0;
  for (const id of fieldIds) {
    const c = state.characters[id];
    if (!c) continue;
    const tier = c.officeId ? OFFICES[c.officeId].tier : 0;
    const officeWeight = tier >= 4 ? 20 : tier >= 3 ? 12 : tier >= 1 ? 5 : 0;
    const traitBonus =
      (c.traits.includes('ambitious') ? 4 : 0) +
      (c.traits.includes('ruthless') ? 4 : 0) +
      (c.traits.includes('charming') ? 3 : 0) -
      (c.traits.includes('dull') ? 5 : 0);
    // rivals have no live "standing" stat; competence stands in for the whole record
    const score = clamp(0.7 * c.competence + officeWeight + traitBonus + 6, 0, 100);
    if (score > best) best = score;
  }
  return best;
}

/** CLEAN, REUSABLE contest scorer for Squad D (display + branching).
 *  Returns the player's record score, the toughest rival's score, and the player's
 *  implied probability of WINNING the whole contest given that field. The odds are a
 *  smooth logistic in the record GAP (each ~9-point edge ≈ a 2:1 swing), so a strong
 *  record converts and a weak one struggles — correlated, not random; incremental,
 *  not swingy. `fieldIds` are the rival candidate ids (the player's own id, if present,
 *  is ignored). Pass an empty field for a "bare" read of the player's standing. */
export function leadershipContestScore(
  state: GameState, fieldIds: string[] = []
): { playerScore: number; fieldScore: number; winChance: number } {
  const playerScore = leadershipRecordScore(state);
  const rivals = fieldIds.filter((id) => id !== 'player');
  // a contested field always has SOME baseline strength even if ids are thin
  const fieldScore = rivals.length ? Math.max(40, fieldStrengthScore(state, rivals)) : 45;
  const gap = playerScore - fieldScore;
  const winChance = clamp(1 / (1 + Math.exp(-gap / 9)), 0.02, 0.97);
  return { playerScore, fieldScore, winChance };
}

/** Distribute a party's seats across leadership candidates in proportion to their raw
 *  support scores, as whole MPs that sum EXACTLY to totalSeats (largest-remainder
 *  rounding). Used purely for display — so the vote tallies the player reads (both when
 *  standing and when backing an NPC) add up to the party's actual size. Every listed
 *  candidate gets at least 1 when there are enough seats to go round. */
export function seatProportionalTallies(
  raw: Record<string, number>, totalSeats: number
): Record<string, number> {
  const ids = Object.keys(raw);
  const out: Record<string, number> = {};
  if (ids.length === 0 || totalSeats <= 0) {
    for (const id of ids) out[id] = 0;
    return out;
  }
  // shift scores positive so a weak candidate still gets a sliver of weight, not zero
  const min = Math.min(...ids.map((id) => raw[id] ?? 0));
  const weight = (id: string) => Math.max(0.0001, (raw[id] ?? 0) - min + 1);
  const sum = ids.reduce((t, id) => t + weight(id), 0);

  // largest-remainder: floor each share, then give the leftover seats to the biggest
  // fractional parts — the result always sums to exactly totalSeats
  const exact = ids.map((id) => ({ id, q: (totalSeats * weight(id)) / sum }));
  let assigned = 0;
  for (const e of exact) { out[e.id] = Math.floor(e.q); assigned += out[e.id]; }
  let leftover = totalSeats - assigned;
  const byFrac = [...exact].sort((a, b) => (b.q - Math.floor(b.q)) - (a.q - Math.floor(a.q)));
  for (let i = 0; leftover > 0; i = (i + 1) % byFrac.length) { out[byFrac[i].id]++; leftover--; }

  // no listed candidate should read "0 MPs" when the party is big enough to share round:
  // borrow a seat from whoever currently has the most (keeps the total exact)
  if (totalSeats >= ids.length) {
    for (const id of ids) {
      if (out[id] === 0) {
        const big = ids.reduce((m, x) => (out[x] > out[m] ? x : m), ids[0]);
        if (out[big] > 1) { out[big]--; out[id]++; }
      }
    }
  }
  return out;
}

/** floor on a player's final members'-ballot score (the appeal-weighted `playerFinal`);
 *  stops a hopeless candidate sneaking the crown on noise alone. Tuned vs sim. */
const LEADERSHIP_WIN_THRESHOLD = 41;

/** Any sitting MP may put their name forward when the leadership falls vacant —
 *  even a backbencher. Whether they get anywhere is decided by support in the
 *  ballots (a long-shot is usually eliminated in the early rounds), not here. */
export function playerCanStandForLeader(state: GameState): boolean {
  return state.player.hasSeat && !playerIsLeader(state) && canHoldOffice(state);
}

/** assemble the named field for a leadership contest: 3-6 heavyweight rivals */
function pickContestCandidates(state: GameState, rng: Rng, party: PartyId): string[] {
  const fieldSize = rng.int(3, 6);
  const byComp = (a: Character, b: Character) => b.competence - a.competence;
  const members = (pred: (c: Character) => boolean) => Object.values(state.characters)
    .filter((c) => c.active && c.partyId === party && c.id !== 'player' && c.officeId !== 'leader' && pred(c))
    .sort(byComp);
  // the field is led by the strongest cabinet-rank front-benchers (the usual contest)
  const ids = members((c) => !!c.officeId && OFFICES[c.officeId].tier === 4)
    .slice(0, fieldSize).map((c) => c.id);
  // if the senior bench can't fill the field (a thin or minor party), Ministers of
  // State and then backbenchers join in — they can stand, they just rarely win
  // (the tier penalty in rivalStrengthOf), keeping major-party contests unchanged
  if (ids.length < fieldSize) {
    const extras = [
      ...members((c) => !!c.officeId && OFFICES[c.officeId].tier === 3),
      ...members((c) => !c.officeId),
    ];
    for (const c of extras) {
      if (ids.length >= fieldSize) break;
      if (!ids.includes(c.id)) ids.push(c.id);
    }
  }

  // your long-standing rival recurs as an antagonist: force them into the field
  // (if they're an active colleague in this party) so the same name keeps coming back,
  // unless they are the leader being replaced
  const rivalId = getRelationship(state, 'rival')?.characterId;
  if (
    rivalId && rivalId !== 'player' && state.characters[rivalId]?.active &&
    state.characters[rivalId]?.partyId === party && !ids.includes(rivalId) &&
    state.characters[rivalId]?.officeId !== 'leader'
  ) {
    ids.unshift(rivalId);
    if (ids.length > fieldSize) ids.length = fieldSize;
  }

  // top up a thin field with fresh hopefuls so every contest has a proper 3-6 names
  while (ids.length < fieldSize) {
    const c = generateCharacter(rng, usedNamesOf(state), {
      partyId: party, minAge: 40, maxAge: 60, competenceMean: 60, traitBias: ['ambitious'],
    }, npcIdCounter(state));
    state.characters[c.id] = c;
    ids.push(c.id);
  }

  // even with a full front bench, a major party's field occasionally includes an
  // insurgent: a Minister of State (~12%) or a backbencher (~9%) who stands anyway.
  // They take the weakest senior's slot (never the front-runner's) and rarely win.
  const isMajor =
    party === state.government.governingParty || party === state.government.oppositionParty;
  if (isMajor && ids.length >= 3) {
    let injected = 0;
    const injectInsurgent = (id: string) => {
      if (ids.includes(id)) return;
      const idx = ids.length - 1 - injected;
      if (idx >= 1) { ids[idx] = id; injected++; }
    };
    if (rng.chance(0.12)) {
      const realMos = members((c) => !!c.officeId && OFFICES[c.officeId].tier === 3)[0];
      let mosId: string;
      if (realMos) {
        mosId = realMos.id;
      } else {
        const depts = Object.keys(DEPARTMENTS) as (keyof typeof DEPARTMENTS)[];
        const mos = generateCharacter(rng, usedNamesOf(state), {
          partyId: party, minAge: 38, maxAge: 58, competenceMean: 58,
          traitBias: ['ambitious'], officeId: `min_${rng.pick(depts)}` as OfficeId,
        }, npcIdCounter(state));
        state.characters[mos.id] = mos;
        mosId = mos.id;
      }
      injectInsurgent(mosId);
    }
    if (rng.chance(0.09)) {
      const realBencher = members((c) => !c.officeId)[0];
      let benchId: string;
      if (realBencher) {
        benchId = realBencher.id;
      } else {
        const b = generateCharacter(rng, usedNamesOf(state), {
          partyId: party, minAge: 38, maxAge: 60, competenceMean: 56, traitBias: ['ambitious'],
        }, npcIdCounter(state));
        state.characters[b.id] = b;
        benchId = b.id;
      }
      injectInsurgent(benchId);
    }
  }

  // a minor party has no front bench; give SOME contenders a spokesperson brief so the
  // field reads as a mix of "[Party] Spokesperson for X" and "Backbench MP" (not all backbench)
  const isMinor =
    party !== state.government.governingParty && party !== state.government.oppositionParty;
  if (isMinor) {
    const prominent = ['treasury', 'home', 'foreign', 'health'] as (keyof typeof DEPARTMENTS)[];
    const allDepts = Object.keys(DEPARTMENTS) as (keyof typeof DEPARTMENTS)[];
    const used = new Set<string>();
    for (const id of ids) {
      const c = state.characters[id];
      if (!c || c.officeId) continue;       // leave any existing office / the rival's brief alone
      if (!rng.chance(0.45)) continue;       // many stay backbenchers
      const pref = (rng.chance(0.6) ? prominent : allDepts).filter((d) => !used.has(d));
      const dept = pref.length ? rng.pick(pref) : rng.pick(allDepts);
      used.add(dept);
      c.officeId = `min_${dept}` as OfficeId;
    }
  }

  return ids;
}

/** a rival's contest strength: competence-led, trait-flavoured, seeded once */
function rivalStrengthOf(c: Character, rng: Rng): number {
  const traitBonus =
    (c.traits.includes('ambitious') ? 4 : 0) +
    (c.traits.includes('ruthless') ? 4 : 0) +
    (c.traits.includes('charming') ? 3 : 0) +
    (c.traits.includes('fixer') ? 2 : 0) -
    (c.traits.includes('dull') ? 5 : 0);
  // seniority weighs heavily: cabinet-rank candidates are the baseline; a Minister of
  // State is a long shot and a backbencher a rank outsider. Anchored at 0 for tier-4 so
  // a field of front-benchers calibrates exactly as before. The backbench gap (-12 vs
  // the -7.1 head-to-head noise sd) leaves a backbencher ~5% odds against a Sec of State.
  const tier = c.officeId ? OFFICES[c.officeId].tier : 0;
  const tierBonus = tier >= 4 ? 0 : tier === 3 ? -8 : -12;
  return 0.6 * c.competence + traitBonus + tierBonus + rng.normal(0, 5);
}

/** put a rival's seeded strength on the same ~5–95 "MP support" scale as the player's
 *  leadershipBaseSupport, so the whole contest can run off a single tally table */
function rivalTallyFrom(strength: number): number {
  return clamp(strength + 18, 5, 95);
}

/** how many candidates fall at a ballot (incl. the player in `remaining`): usually one,
 *  but a big field sheds its no-hopers faster so the contest converges in ~3–5 ballots */
function dropCountFor(remaining: number): number {
  if (remaining >= 7) return 3;
  if (remaining >= 5) return 2;
  return 1;
}

/** the player is held to a higher bar in the ELIMINATION ballots, and again in the
 *  members' final: a strong candidate (stats of 75 and up) is meant to win something
 *  under two contests in five, and an ordinary one about one in seven. Tuned vs sim. */
const PRE_FINAL_HANDICAP = 6;
const FINAL_HANDICAP = 8.5;

const ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh'];
function ordinal(n: number): string {
  return ORDINALS[n] ?? `${n}th`;
}

// ---------- contest texture: varied, momentum-aware, non-repeating copy ----------
//
// A leadership contest used to read as a fixed timer: the same prompt and the same
// outcome sentence four ballots running. These helpers make every round and every
// outcome read differently — the copy tracks the player's MOMENTUM (are they climbing
// or sliding in the MP tally?), their PLACE in the field, and the SHAPE of the run
// (a first bid, a comeback after past losses, or a near-coronation). Selection is
// seeded off `rng` so a four-ballot contest never repeats a line, but the same save
// replays identically.

/** the player's standing in the field this round, used to colour the prompt */
type ContestPosition = 'leading' | 'chasing' | 'midfield' | 'trailing';

function contestPosition(rank: number, total: number): ContestPosition {
  if (rank === 1) return 'leading';
  if (rank === 2) return 'chasing';
  if (rank >= total) return 'trailing';
  return 'midfield';
}

/** is this a maiden bid, or a comeback after one or more prior defeats? */
function contestArc(state: GameState): 'first' | 'comeback' {
  return ((state.player.flags._contestLosses as number) ?? 0) > 0 ? 'comeback' : 'first';
}

/** pick a distinct line from a pool keyed on the round number, so consecutive rounds
 *  never collide even when the player keeps choosing the same option. A per-contest
 *  `salt` (derived from state.day, NOT from the contest rng) rotates the starting point
 *  so two contests on different days read differently — crucially WITHOUT consuming any
 *  rng draws, so the seeded outcome stream the balance tests rely on is untouched. */
function roundPick(pool: string[], round: number, salt: number): string {
  if (pool.length === 0) return '';
  const base = (round - 1 + salt) % pool.length;
  return pool[base];
}

/** a stable per-contest salt for text rotation, derived from the game day (no rng) */
function contestSalt(state: GameState): number {
  return Math.abs(Math.floor(state.day)) % 7;
}

// ---------- contest state adapter ----------
//
// One `ContestState` object rides in `payload.contest` through every card of a
// single leadership contest. Reads go through `contestFrom` and writes through
// `payloadWith`, which ALSO mirrors the legacy flat keys (tallies/round/fieldSize/
// justEliminated) so the materialize side and any rolled-back reader keep working.
// An older save whose in-flight contest predates `contest` is reconstructed from
// those flat keys with safe defaults — every scripted beat marked done, so it runs
// plain ballots to an old-style final rather than sprouting new beats mid-stream.

/** the scripted episode beats, in order — used as the "all done" default so a
 *  reconstructed (old-save) contest fires none of them */
const SCRIPTED_BEATS = ['launch', 'debate', 'scrutiny', 'hustings', 'headToHead', 'finalWeek'] as const;

/** the player's opening members'-ballot appeal, from the day's stats. This is the
 *  bank a contest starts with; courting the membership adds to it over the rounds.
 *  Identical to the historical final-round `memberAppeal` blend, so a player who
 *  never courts finals on exactly the old numbers (calibration anchor). */
export function initialMemberBank(state: GameState): number {
  const s = state.player.stats;
  return 0.34 * s.profile + 0.22 * s.competence + 0.18 * s.constituencyApproval + 0.12 * s.integrity + 8;
}

/** read the contest state from a forced-event payload, reconstructing from the
 *  legacy flat fields (and safe defaults) when a save predates `payload.contest` */
export function contestFrom(state: GameState, payload: Record<string, unknown> | undefined): ContestState {
  const existing = payload?.contest as ContestState | undefined;
  if (existing) return { ...existing, mpTally: { ...existing.mpTally } };
  return {
    party: state.player.partyId,
    shape: 'standard',
    round: (payload?.round as number) ?? 1,
    fieldSize: (payload?.fieldSize as number) ?? 3,
    mpTally: { ...((payload?.tallies as Record<string, number>) ?? {}) },
    memberBank: initialMemberBank(state),
    momentum: 0,
    beatsDone: [...SCRIPTED_BEATS],
    justEliminated: (payload?.justEliminated as { name: string; swungTo: string }[]) ?? [],
    finalistId: payload?.finalistId as string | undefined,
    prevPlayerTally: payload?.prevPlayerTally as number | undefined,
  };
}

/** build a forced-event payload carrying the contest state, mirroring the legacy
 *  flat keys so the materialize readout (which reads `tallies`/`round`/…) is unchanged.
 *  `extra` supplies per-card, non-contest fields (finalRound, advance, beat, …). */
export function payloadWith(
  contest: ContestState, extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    contest,
    tallies: contest.mpTally,
    round: contest.round,
    fieldSize: contest.fieldSize,
    justEliminated: contest.justEliminated,
    ...(contest.finalistId !== undefined ? { finalistId: contest.finalistId } : {}),
    ...(contest.prevPlayerTally !== undefined ? { prevPlayerTally: contest.prevPlayerTally } : {}),
    ...extra,
  };
}

/** map an implied win probability (0..1) to a bookmaker's-odds phrase for card
 *  flavour. Pure and deterministic — consumes no rng, so it never perturbs the
 *  seeded outcome stream. */
export function impliedOddsLine(winChance: number): string {
  const p = clamp(winChance, 0.02, 0.97);
  // fractional odds against: (1-p)/p to 1, rounded to a familiar-looking ratio
  const ratio = (1 - p) / p;
  const FRACS: [number, string][] = [
    [0.2, 'odds-on favourite'], [0.4, '1/2'], [0.6, '4/6'], [0.85, '4/5'],
    [1.15, 'evens'], [1.6, '6/4'], [2.2, '2/1'], [3.2, '3/1'], [4.5, '4/1'],
    [7, '6/1'], [12, '10/1'], [Infinity, 'a rank outsider'],
  ];
  const label = FRACS.find(([hi]) => ratio <= hi)?.[1] ?? 'evens';
  return `The bookmakers have you as ${
    label === 'odds-on favourite' || label === 'a rank outsider' ? label : `a ${label} shot`
  }.`;
}

// ---------- contest episode sequencing ----------
//
// A contest is not just ballots: scripted episode beats are interleaved between the
// numbered rounds so the campaign has texture — a launch (pick your lane) before the
// first ballot, a TV debate after it, and a scrutiny round after the second where the
// press digs through the player's real record. `nextScriptedBeat` decides which beat
// (if any) is due before the UPCOMING ballot; `queueContestBallot` queues either that
// episode (which then queues the ballot) or the ballot directly.

/** the scripted beat due before `contest.round`, or null. Only standard-shape contests
 *  run the elimination-stage beats; a two-horse race skips straight to the members' arc. */
function nextScriptedBeat(contest: ContestState): 'debate' | 'scrutiny' | null {
  if (contest.shape !== 'standard') return null;
  if (contest.round === 2 && !contest.beatsDone.includes('debate')) return 'debate';
  if (contest.round === 3 && !contest.beatsDone.includes('scrutiny')) return 'scrutiny';
  return null;
}

/** queue the next numbered ballot — but first interleave any scripted episode that is
 *  due (debate/scrutiny). The `extra` carries members'-final routing (finalRound/
 *  finalistId), which is never preceded by an elimination-stage beat. */
function queueContestBallot(
  state: GameState, contest: ContestState, extra: Record<string, unknown> = {}
): void {
  const beat = extra.finalRound ? null : nextScriptedBeat(contest);
  if (beat) {
    const carried: ContestState = { ...contest, beatsDone: [...contest.beatsDone, beat] };
    state.forcedQueue.unshift({
      kind: 'leadershipEpisode',
      payload: payloadWith(carried, { beat, pendingBallot: extra }),
    });
  } else {
    state.forcedQueue.unshift({ kind: 'leadershipBallot', payload: payloadWith(contest, extra) });
  }
}

/** the tactical plays available on an elimination ballot, given the standings. These are
 *  APPENDED after the three base choices (work/court/attack), so the base indices never
 *  move. Both the materialize (labels) and resolve (by key) read this. */
function situationalPlays(state: GameState, contest: ContestState): { key: string; label: string; sublabel: string }[] {
  const t = contest.mpTally;
  const me = t.player ?? 0;
  const rivals = Object.entries(t).filter(([id]) => id !== 'player' && state.characters[id])
    .sort((a, b) => b[1] - a[1]);
  if (rivals.length === 0) return [];
  const total = rivals.length + 1;
  const rank = 1 + rivals.filter(([, v]) => v > me).length;
  const topId = rivals[0][0];
  const topT = rivals[0][1];
  const plays: { key: string; label: string; sublabel: string }[] = [];
  // vote-lending: a clear front-runner can prop up a weaker rival to CHOOSE their final
  // opponent — the Cleverly-2024 gambit, with the same risk of misjudging the arithmetic
  if (rank === 1 && me - topT >= 12 && rivals.length >= 2) {
    const weakId = rivals[rivals.length - 1][0];
    plays.push({
      key: `lend:${weakId}`,
      label: `Lend votes to ${characterName(state, weakId)} — pick your final foe`,
      sublabel: 'engineer an easier final — if the numbers hold',
    });
  }
  // withdraw-and-deal: a trailing candidate can fold a losing hand WELL, trading their
  // candidacy to the front-runner for a named office (the Granita move)
  if (rank >= total - 1 && total >= 3) {
    plays.push({
      key: `withdraw:${topId}`,
      label: `Withdraw — and name your price to ${characterName(state, topId)}`,
      sublabel: 'trade a doomed run for a job at the top',
    });
  }
  // stop-X: a trailing candidate can broker an "anyone but the front-runner" pact —
  // but only ONCE per contest (a pact can't be brokered fresh every single ballot)
  if (rank >= 2 && rank <= 3 && topT - me >= 15 && !contest.consolidated) {
    plays.push({
      key: 'stopX',
      label: `Broker an "anyone but ${characterName(state, topId)}" pact`,
      sublabel: 'rally the field against the front-runner',
    });
  }
  return plays;
}

/** the members' stage is a campaign in its own right, not a single card: a hustings
 *  tour, a head-to-head debate, and the final week (postal votes locking in) all sit
 *  before the members' verdict. Open it with the hustings; each arc episode queues the
 *  next, and the final week queues the members' ballot itself.
 *  A two-horse race — which never had an elimination phase — opens instead with the
 *  `alsoRans` beat, where the candidates who never made the ballot pick a side. That
 *  courting fight is unique to a duel and gives it its own texture. */
function queueMembersFinal(state: GameState, contest: ContestState, finalistId: string): void {
  const c: ContestState = { ...contest, finalistId };
  const openingBeat = c.shape === 'twoHorse' && !c.beatsDone.includes('alsoRans') ? 'alsoRans' : 'hustings';
  state.forcedQueue.unshift({
    kind: 'leadershipEpisode',
    payload: payloadWith(c, { beat: openingBeat }),
  });
}

/** the thing that goes sideways in this campaign */
function momentOf(payload: Record<string, unknown> | undefined): ContestMoment {
  return CONTEST_MOMENTS[(payload?.moment as number) ?? 0] ?? CONTEST_MOMENTS[0];
}

/** the openings a hostile press can dig into at the scrutiny round, drawn from the
 *  player's ACTUAL record. Returns the most damaging first; an empty-ish record still
 *  yields the generic "what do you really stand for" angle. */
function scrutinyAngles(state: GameState): { key: string; line: string }[] {
  const out: { key: string; line: string }[] = [];
  if (state.player.flags.scandal) {
    out.push({ key: 'scandal', line: 'the scandal still clinging to your name' });
  }
  if (state.player.rebellionCount > 0) {
    out.push({
      key: 'rebellion',
      line: `the ${state.player.rebellionCount === 1 ? 'time you rebelled' : `${state.player.rebellionCount} times you rebelled`} against your own whip`,
    });
  }
  const resignations = state.history.filter(
    (h) => h.kind === 'roleChange' && h.how === 'resigned'
  ).length;
  if (resignations > 0) {
    out.push({ key: 'resigned', line: 'the job you walked out on when it suited you' });
  }
  const declined = (state.player.flags._declinedOffers as number) ?? 0;
  if (declined > 0) {
    out.push({ key: 'declined', line: 'the promotions you turned down while others did the work' });
  }
  if ((state.player.flags._brokenPromises as number) ?? 0) {
    out.push({ key: 'broken', line: 'the colleagues you promised jobs and then forgot' });
  }
  return out;
}

// ---------- contest shapes (the nomination stage) ----------
//
// Before the first ballot, the nominations decide the SHAPE of the contest: usually a
// standard multi-candidate field, occasionally a two-horse race, and — rarely — a
// coronation where one figure locks up the nominations before anyone else can file.

/** a nomination lead this big can lock up the leadership before a contest even starts */
const CORONATION_GAP = 20;
/** a clear gap back to third makes the top two a straight fight */
const TWO_HORSE_GAP = 20;

interface ShapeRoll {
  shape: ContestState['shape'];
  /** for a coronation: who locks it up ('player' or a rival id) */
  heirId?: string;
  /** the field, strongest first (by seeded nomination strength) */
  ranked: string[];
}

/** decide the shape of a contest from the nomination arithmetic. Consumes rng (the
 *  same seeded strength scale the contest itself uses), so a save replays identically.
 *  Frequencies land ~coronation 8% / two-horse 14% / standard 78% (see contestShapes test). */
export function rollContestShape(state: GameState, rng: Rng, party: PartyId, candidateIds: string[]): ShapeRoll {
  const scored = candidateIds
    .filter((id) => state.characters[id])
    .map((id) => ({ id, nom: rivalTallyFrom(rivalStrengthOf(state.characters[id], rng)) }))
    .sort((a, b) => b.nom - a.nom);
  const ranked = scored.map((s) => s.id);
  if (scored.length === 0) return { shape: 'standard', ranked };
  const top = scored[0];
  const second = scored[1];
  const third = scored[2];
  const gap = second ? top.nom - second.nom : 99;

  // player-as-heir: the player is the dominant, standing-eligible candidate and can
  // lock the field up before it forms
  if (party === state.player.partyId && playerCanStandForLeader(state)) {
    const { winChance, playerScore, fieldScore } = leadershipContestScore(state, candidateIds);
    if (winChance >= 0.7 && playerScore - fieldScore >= 10 && rng.chance(0.4)) {
      return { shape: 'coronation', heirId: 'player', ranked };
    }
  }

  // an NPC heir locks up the nominations (a commanding lead, or a dominant sitting
  // Secretary of State the rest won't run against)
  const topOffice = state.characters[top.id]?.officeId;
  const dominant = gap >= CORONATION_GAP
    || (!!topOffice && OFFICES[topOffice]?.tier === 4 && gap >= 15);
  if (dominant && rng.chance(0.65)) {
    return { shape: 'coronation', heirId: top.id, ranked };
  }

  // a clear top two (a big drop back to third), or occasionally just the luck of the
  // draw, narrows it to a straight fight
  const clearTopTwo = third ? (second!.nom - third.nom) >= TWO_HORSE_GAP : !!second;
  if ((second && clearTopTwo) || rng.chance(0.06)) {
    return { shape: 'twoHorse', ranked };
  }
  return { shape: 'standard', ranked };
}

/** record a job promise in the ledger — a debt made by the player (honoured or broken
 *  at their first reshuffle) or received (owed to them by an incoming NPC leader) */
function addPledge(
  state: GameState, characterId: string, officeId: OfficeId,
  context: import('../types/game').Pledge['context'], direction: 'made' | 'received'
): void {
  (state.player.promises ??= []).push({ characterId, officeId, madeDay: state.day, context, direction });
}

/** Settle the contest ledger the moment a leadership contest RESOLVES — a pledge is only
 *  worth anything if the person who ends up holding the power actually won:
 *    • a `made` pledge (the player promised someone a job to win) survives ONLY if the
 *      player won — you cannot honour a job you were never in a position to give;
 *    • a `received` pledge (someone promised the player a job for backing them) survives
 *      ONLY if that debtor is the one who won.
 *  Everything else evaporates, so a bet on the wrong horse leaves no stranded IOUs.
 *  `winnerId` is the new leader ('player' or an NPC id). Call only when resolving the
 *  PLAYER'S OWN party's contest — other parties never touch the player's ledger. */
function settlePledges(state: GameState, winnerId: string): void {
  const promises = state.player.promises;
  if (!promises || promises.length === 0) return;
  state.player.promises = promises.filter((p) =>
    p.direction === 'made' ? winnerId === 'player' : p.characterId === winnerId
  );
}

// ---------- a leader's own MPs vote on them ----------

/** the vote the letters force: the same one for a head of government or anyone else,
 *  under the card each has always had */
function partyVoteKind(state: GameState): 'pmPressure' | 'partyCoup' {
  return playerIsPM(state) ? 'pmPressure' : 'partyCoup';
}

/** a party with a handful of seats, or one, is run by its members, and they do the voting */
function smallPartyVoteBody(state: GameState, ev: ForcedEvent): string {
  if (ev.payload?.defeat === true) {
    return 'You said you would fight on, and they have taken you at your word. A special conference has been called, in a hall with a tea urn. The members will vote, in secret, on whether the leader who lost the election should lead them into another.';
  }
  if (ev.payload?.broken === true) {
    return 'You named a day and then stayed past it. A special conference has been called, and nobody asked you to help arrange it. The members will vote on whether to keep a leader whose word they have just priced.';
  }
  return isWounded(state)
    ? 'They came for you once and you only just held on, and you have been bleeding quietly ever since. Enough local branches have written in again. The members will vote, in secret, on whether you go on.'
    : 'The party chair asks for ten minutes and needs two. Enough local branches have written in to call a special conference. The members will vote, in secret, on whether you go on.';
}

function partyVoteCard(state: GameState, rng: Rng, ev: ForcedEvent): DrawnCard {
  const { members, headOffice } = chamberOf(state.arena);
  const body = !votedOnByMps(state) ? smallPartyVoteBody(state, ev) : ev.payload?.defeat === true
    ? `You said you would fight on, and they have taken you at your word. The letters went in before the bunting came down. Tonight your own ${members} vote, in secret, on whether the leader who lost the election should lead them into another.`
    : ev.payload?.broken === true
      ? `You named a day and then stayed past it. Nobody is hiding now: the letters are signed, dated and handed over in daylight. Tonight your own ${members} vote on whether to keep a leader whose word they have just priced.`
      : isWounded(state)
        ? `They came for you once and you only just held on, and you have been bleeding quietly ever since. The letters are in again. Tonight your own ${members} vote, in secret, on whether you go on.`
        : `The chair of the parliamentary party asks for ten minutes and needs two. Enough letters have gone in. Tonight your own ${members} will vote, in secret, on whether you go on${playerIsPM(state) ? `, and ${headOffice} has gone very quiet` : ''}.`;
  return {
    cardId: `forced_partyvote_${state.day}`,
    kind: partyVoteKind(state),
    title: 'A vote of no confidence',
    body,
    choices: [
      { label: 'Face the room and dare them', sublabel: 'could carry it, could sink it' },
      { label: votedOnByMps(state) ? 'Offer jobs to the waverers' : 'Ring round the waverers', sublabel: 'steady, and noticed' },
      { label: 'Concede a policy review', sublabel: 'the safest votes to find, at some cost to your word' },
    ],
    payload: { ...ev.payload, advance: rng.int(7, 14) },
  };
}

function resolvePartyVote(
  state: GameState, rng: Rng, card: DrawnCard, choiceIndex: number, deltas: StatDelta[],
  gain: (stat: keyof PlayerStats, amount: number, label: string) => void
): { text: string; deltas: StatDelta[] } {
  const party = state.player.partyId;
  const wasPm = playerIsPM(state);
  const counted = votedOnByMps(state);
  const { head } = chamberOf(state.arena);
  const members = counted ? chamberOf(state.arena).members : 'members';
  let campaign: number, line: string;
  if (choiceIndex === 0) {
    campaign = rng.chance(0.5) ? 8 : -6;
    line = campaign > 0
      ? `You walk in without notes, take every question, and leave to ${counted ? 'a drumming of desks' : 'applause'} that sounds almost sincere.`
      : 'You walk in without notes and dare them to do it to your face. It goes down as you might expect with people who prefer to do it behind your back.';
  } else if (choiceIndex === 1) {
    campaign = 3;
    line = counted
      ? 'You spend the afternoon on the telephone, finding out what each of them has always wanted to be a minister for.'
      : 'You spend a week on the telephone to branch secretaries, finding out how long each of them has been waiting for you to ring.';
  } else {
    campaign = 5;
    line = 'You promise a review of the thing they hate, chaired by somebody they like. It is not surrender. It is on the way there.';
  }
  const share = confidenceShare(state, rng, {
    campaign, broken: card.payload?.broken === true,
    ...(card.payload?.defeat === true ? { seatsGained: (card.payload.seatsGained as number) ?? 0 } : {}),
  });
  if (choiceIndex === 0) gain('profile', 3, 'Profile');
  if (choiceIndex === 1) gain('partyStanding', 2, 'Standing');
  if (choiceIndex === 2) gain('integrity', -4, 'Integrity');

  // the count, where there are enough of them for a count to be news
  const voters = state.seats[party] ?? 0;
  const forYou = Math.round((voters * share) / 100);
  const against = voters - forYou;
  const survived = counted ? forYou > against : share >= 50;
  const partyName = PARTIES[party].shortName;

  if (survived) {
    const clear = share >= CLEAR_WIN;
    surviveVote(state, share);
    state.player.rebellionCount = Math.max(0, state.player.rebellionCount - 1);
    // seeing off a challenge tests a soft mandate — it hardens
    delete state.player.flags._softMandate;
    if (!clear) gain('partyStanding', -6, 'Standing');
    state.history.push({
      kind: 'event', date: state.day,
      headline: clear
        ? `${state.player.name} wins a confidence vote of ${partyName} ${members}`
        : counted
          ? `${state.player.name} survives a confidence vote, but ${against} of ${forYou + against} ${partyName} ${members} vote to be rid of them`
          : `${state.player.name} narrowly survives a confidence vote`,
    });
    const tally = counted ? `${forYou} for you, ${against} against. ` : '';
    return {
      text: clear
        ? `${line} ${tally}You are safe, and under the rules nobody can try again for a year.`
        : `${line} ${tally}You have won, in the sense that you have not lost. Nobody can try again for a year, and everybody now knows how many would like to.`,
      deltas,
    };
  }
  state.player.officeId = null;
  state.player.officeSinceDay = null;
  delete state.player.flags._pledgeResignBy;
  state.history.push({ kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: null, how: 'resigned' });
  state.history.push({
    kind: 'event', date: state.day,
    headline: wasPm ? `${state.player.name} is forced out as ${head}` : `${state.player.name} is ousted as leader`,
  });
  gain('profile', 3, 'Profile');
  if (wasPm) realignAfterDisgrace(state, party);
  resolveNpcLeadership(state, rng, party);
  return {
    text: `${line} ${counted ? `${forYou} for you, ${against} against. ` : ''}It is not enough. ${wasPm
      ? 'You say what they all say at the lectern, about the honour of it, and watch a colleague take the keys.'
      : 'You thank them for their candour and clear your desk while a colleague is measured for it.'} The back benches await, and perhaps a road back.`,
    deltas,
  };
}

/** the last pushes still open to a candidate short of names: one favour, one promise */
function nominationPlays(state: GameState, payload: Record<string, unknown> | undefined) {
  return {
    favour: payload?.usedFavour === true ? undefined : (state.player.favours ?? [])[0],
    broker: payload?.promised === true
      ? null : nominationBroker(state, (payload?.candidateIds as string[]) ?? []),
  };
}

/** the player is on the ballot: they give up their job to run, win or lose, and
 *  the campaign opens. `support` is their base BEFORE they resigned. */
function launchCandidacy(
  state: GameState, rng: Rng, candidateIds: string[], shape: ContestState['shape'], support: number
): void {
  if (state.player.officeId && !playerIsLeader(state)) {
    stripOffice(state, rng, 'resigned');
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${state.player.name} resigns from the front bench to stand for the leadership`,
    });
  }
  beginPlayerContest(state, rng, state.player.partyId, candidateIds, shape, { baseTally: support });
}

/** seed a player-standing contest and open it with the launch episode. Shared by the
 *  ordinary "stand for leader" path and the nomination-stage paths (a two-horse race
 *  that emerges from a squeeze, or a scramble the player wins). The caller handles the
 *  office resignation, any favour spend, and the launch stat gains. */
function beginPlayerContest(
  state: GameState, rng: Rng, party: PartyId, candidateIds: string[],
  shape: ContestState['shape'],
  opts: { legitimacy?: boolean; baseTally?: number } = {}
): void {
  // the base MP support MUST reflect the office the player held when they declared —
  // callers compute it BEFORE resigning to stand, and pass it in
  const playerTally = opts.baseTally ?? Math.round(leadershipBaseSupport(state));
  const tallies: Record<string, number> = { player: playerTally };
  for (const id of candidateIds) {
    if (state.characters[id]) tallies[id] = Math.round(rivalTallyFrom(rivalStrengthOf(state.characters[id], rng)));
  }
  const finalistId = shape === 'twoHorse' ? candidateIds.find((id) => state.characters[id]) : undefined;
  const contest: ContestState = {
    party, shape, round: 1, fieldSize: candidateIds.length, mpTally: tallies,
    memberBank: initialMemberBank(state) + (opts.legitimacy ? 6 : 0), momentum: 0,
    beatsDone: [], justEliminated: [],
    ...(finalistId ? { finalistId } : {}),
    ...(opts.legitimacy ? { legitimacy: true } : {}),
  };
  state.forcedQueue.unshift({ kind: 'leadershipEpisode', payload: payloadWith(contest, { beat: 'launch' }) });
}

/** the round-opening line: distinct per ballot, coloured by where the player sits.
 *  Round 1 sets the scene; later rounds open on the previous eliminations (elimLine)
 *  plus a fresh, momentum-aware beat so no two ballots read the same. */
function ballotOpener(
  round: number, pos: ContestPosition, climbing: boolean, elimLine: string, salt: number
): string {
  if (round === 1) {
    return roundPick([
      'Nomination papers are in and the first ballot of MPs is called. ',
      'The field is set. The parliamentary party casts its first ballot. ',
      'The phoney war is over; the first round of MPs goes to the vote. ',
    ], round, salt);
  }
  // later rounds: report the eliminations, then a momentum beat
  const momentum = climbing
    ? roundPick([
        'Your numbers are firming up; the corridor whispers are turning your way. ',
        'You have momentum — a clutch of waverers came over since the last count. ',
        'The room can feel you climbing, and the undecideds are starting to move. ',
        'Your campaign smells blood: the trend line is finally yours. ',
      ], round, salt)
    : pos === 'leading'
      ? roundPick([
          'You still lead, but the chasing pack is consolidating against you. ',
          'Front-runner status is a target, and the others are beginning to aim. ',
          'You top the ballot again — the question is whether the rest now gang up. ',
        ], round, salt)
      : roundPick([
          'Your support is plateauing while rivals harden theirs. ',
          'The momentum has stalled; you need a moment to break back through. ',
          'A flat round — you are holding, not gaining, and the clock is the enemy. ',
          'The undecideds are drifting elsewhere; you have to arrest the slide. ',
        ], round, salt);
  return `${elimLine}${momentum}`;
}

/** the three round options reframed each ballot so the choices themselves don't
 *  read as a copy-paste menu. Returns [workMPs, courtMembers, attack-frontrunner]. */
function ballotChoiceLabels(round: number, frontrunner: string, salt: number): string[] {
  const work = roundPick([
    'Work the parliamentary party',
    'Lock down your MP backers one by one',
    'Twist arms in the tea room',
    'Shore up your bloc before the next round',
  ], round, salt);
  const court = roundPick([
    'Court the members and the media',
    'Take the fight to the membership',
    'Win the airwaves and the activists',
    'Go over the MPs’ heads to the grassroots',
  ], round, salt);
  const attack = roundPick([
    `Go after ${frontrunner}`,
    `Turn your fire on ${frontrunner}`,
    `Pick a public fight with ${frontrunner}`,
    `Expose the weaknesses in ${frontrunner}’s pitch`,
  ], round, salt);
  return [work, court, attack];
}

/** distinct "work the MPs" outcome lines (choice 0), so backing-the-PLP four ballots
 *  running no longer prints the identical sentence each time */
function workOutcomeText(round: number, climbing: boolean, salt: number): string {
  const pool = climbing
    ? [
        'You work the corridors late, and this time the doors open: two undecideds and a wavering whip come across.',
        'Quiet conversations, a promised committee here, a soothed ego there — and your whip count ticks up.',
        'You spend the day in the division lobby trading favours, and the tally moves your way.',
        'Your operation grinds out the unglamorous yes-votes; the numbers firm beneath you.',
      ]
    : [
        'You work the corridors; the wavering MPs feel courted, even if few commit today.',
        'A long day of one-to-ones. Polite nods, no firm pledges — the bloc holds but does not grow.',
        'You make the rounds again. Some are flattered, some are non-committal, and the count barely shifts.',
        'You press the flesh in the tea room, but the undecideds keep their counsel for another round.',
      ];
  return roundPick(pool, round, salt);
}

/** distinct "court the members/media" outcome lines (choice 1) */
function courtOutcomeText(round: number, strong: boolean, salt: number): string {
  const pool = strong
    ? [
        'A commanding media round and a packed hustings — the membership is yours and the MPs notice.',
        'You set the agenda all week; the grassroots roar and a few sceptical colleagues reconsider.',
        'The clip of your speech goes everywhere. The party out in the country is suddenly behind you.',
      ]
    : [
        'The membership warms to you, but some MPs sniff populism and stiffen against the outsider.',
        'You play to the hall and the cameras; it cheers the base and unsettles the parliamentary party.',
        'A good week with the activists, a wary one with the whips, who distrust a campaign run over their heads.',
      ];
  return roundPick(pool, round, salt);
}

/** a leadership vacancy has opened in `party` */
/** the player mounts a challenge for their own party's leadership (a card trigger).
 *  Routes through the same shaped-contest machinery as a natural vacancy, so a
 *  challenge gets the full launch/ballot/episode experience — not a bare empty field. */
export function openPlayerChallenge(state: GameState, rng: Rng): void {
  openLeadershipVacancy(state, rng, state.player.partyId);
}

export function openLeadershipVacancy(
  state: GameState, rng: Rng, party: PartyId, opts: { extraDelayDays?: number } = {}
): void {
  const isPlayerParty = party === state.player.partyId;
  // a sitting mayor with a national name may be asked to lead the party from
  // City Hall: rarely, once, and only an opposition or minor party. Everything
  // here is behind the mayoralty, so a career that never left the House draws
  // nothing from it.
  if (isPlayerParty && INTERLUDES.outsideDraft && outsideDraftEligible(state, party)
    && rng.chance(outsideApproachChance(state))) {
    recordOutsideApproach(state);
    state.forcedQueue.push({ kind: 'outsideDraft', payload: { party, step: 1, winChance: outsideDraftOdds(state) } });
    return;
  }
  const playerContest = isPlayerParty
    && playerCanStandForLeader(state) && playerCredibleForLeadership(state, rng);
  if (!playerContest) {
    // a vacancy NEVER resolves as a silent same-tick appointment:
    //   • the player's own party, but they can't credibly stand → they still witness and
    //     shape the contest as a kingmaker (the multi-round backing flow);
    //   • any other party → a visible, multi-tick contest that plays out as news beats.
    if (isPlayerParty && state.player.hasSeat && !playerIsLeader(state)) {
      startBacking(state, rng, party, pickContestCandidates(state, rng, party));
    } else {
      openNpcContest(state, rng, party, opts);
    }
    return;
  }
  const candidateIds = pickContestCandidates(state, rng, party);
  const roll = rollContestShape(state, rng, party, candidateIds);

  if (roll.shape === 'coronation' && roll.heirId === 'player') {
    // the player is the heir apparent — a squeeze: lock it up, or earn the mandate
    state.forcedQueue.push({
      kind: 'leadershipNomination',
      payload: { mode: 'squeeze', candidateIds, challengerId: roll.ranked[0] },
    });
    return;
  }
  if (roll.shape === 'coronation') {
    // an NPC heir is locking up the nominations — the player must scramble
    state.forcedQueue.push({
      kind: 'leadershipNomination',
      payload: { mode: 'scramble', heirId: roll.heirId, candidateIds },
    });
    return;
  }
  // standard or two-horse — a two-horse race is trimmed to the strongest rival
  const field = roll.shape === 'twoHorse' && roll.ranked[0] ? [roll.ranked[0]] : candidateIds;
  state.forcedQueue.push({ kind: 'leadershipStand', payload: { candidateIds: field, shape: roll.shape } });
}

/** Should the leadership vacancy actually reach the player as a standable contest?
 *  Anyone CAN stand (playerCanStandForLeader), but a committed backbencher who has
 *  never held frontbench office — and especially one who has REFUSED jobs when offered
 *  — is not a credible contender, and the parliamentary party would not let such a
 *  candidacy onto the ballot. We gate the OFFER here (whether the contest is even
 *  presented), leaving the contest SCORING itself untouched:
 *    • anyone who has held cabinet/shadow-cabinet rank (peak tier >= 3), is currently
 *      on the front bench, leads/led a committee, or is a recognised minor-party figure
 *      always gets the chance to stand;
 *    • a pure backbencher who has never climbed gets a slim shot that SHRINKS with every
 *      job they turned down — a serial decliner almost never makes the ballot, so the
 *      "decline everything and still become Leader" path is closed. */
function playerCredibleForLeadership(state: GameState, rng: Rng): boolean {
  const peak = (state.player.flags._peakTier as number) ?? 0;
  const everSeniorBench = peak >= 3
    || playerTier(state) >= 1
    || !!state.player.committeeChair || !!state.player.flags._wasCommitteeChair;
  // a minor-party figure has a far thinner field; the player is a natural contender
  if (everSeniorBench || onMinorPartyTrack(state)) return true;
  // a never-served backbencher: a slim base chance, eroded fast by each refused job
  const declined = (state.player.flags._declinedOffers as number) ?? 0;
  const chance = Math.max(0.04, 0.3 - 0.12 * declined);
  return rng.chance(chance);
}

/** an NPC wins the contest; updates PM/LO and the player's leader relationship.
 *  Pass `forcedWinnerId` when the winner is already decided (e.g. the named
 *  finalist who beat the player). */
export function resolveNpcLeadership(
  state: GameState,
  rng: Rng,
  party: PartyId,
  forcedWinnerId?: string,
  opts: { skipReshape?: boolean } = {}
): Character {
  // the field: front-benchers lead, but Ministers of State and even backbenchers can
  // win (rivalStrengthOf makes the senior names the likely victors), else fresh blood
  const members = Object.values(state.characters).filter(
    (c) => c.active && c.partyId === party && c.officeId !== 'leader'
  );
  const contenders = members.filter((c) => c.officeId && OFFICES[c.officeId].tier >= 3);
  const fieldForWin = contenders.length > 0 ? contenders : members;
  let winner: Character;
  if (forcedWinnerId && state.characters[forcedWinnerId]) {
    winner = state.characters[forcedWinnerId];
    const oldOffice = winner.officeId;
    if (oldOffice && benchOffices(state).includes(oldOffice)) {
      const side = party === state.government.governingParty ? 'cabinet' : 'shadowCabinet';
      const fresh = newFrontbencher(state, rng, party, oldOffice);
      setFrontbenchPost(state, side, oldOffice, fresh.id);
    }
  } else if (fieldForWin.length > 0 && rng.chance(0.8)) {
    const scored = fieldForWin.map((c) => ({ c, s: rivalStrengthOf(c, rng) }));
    winner = scored.reduce((a, b) => (a.s >= b.s ? a : b)).c;
    // a cabinet-rank old post gets a new holder (a min_* spokesperson holds no bench seat)
    const oldOffice = winner.officeId;
    const side = party === state.government.governingParty ? 'cabinet' : 'shadowCabinet';
    if (oldOffice && benchOffices(state).includes(oldOffice)) {
      const fresh = newFrontbencher(state, rng, party, oldOffice);
      setFrontbenchPost(state, side, oldOffice, fresh.id);
    }
  } else {
    winner = generateCharacter(rng, usedNamesOf(state), {
      partyId: party, officeId: 'leader', minAge: 42, maxAge: 60,
      competenceMean: 60, traitBias: ['ambitious'],
    }, npcIdCounter(state));
    state.characters[winner.id] = winner;
  }
  winner.officeId = 'leader';

  // retire the old leader. For the two frontbench parties the id is authoritative;
  // for the player's OWN party the leader relationship points at them; for any OTHER
  // party (a minor third party, or a former official opposition just demoted by a
  // realignment) find that party's sitting leader by scanning — the player's leader
  // relationship belongs to a different party and must not be used here.
  const oldLeaderId =
    party === state.government.governingParty ? state.government.pmId :
    party === state.government.oppositionParty ? state.government.loId :
    party === state.player.partyId ? getRelationship(state, 'leader')?.characterId :
    Object.values(state.characters).find(
      (c) => c.active && c.partyId === party && c.officeId === 'leader' && c.id !== winner.id
    )?.id;
  if (oldLeaderId && oldLeaderId !== 'player' && oldLeaderId !== winner.id && state.characters[oldLeaderId]) {
    state.characters[oldLeaderId].active = false;
    state.characters[oldLeaderId].officeId = null;
  }

  if (party === state.government.governingParty) {
    npcTakesHeadParty(state, winner.id, winner.name);
  } else if (party === state.government.oppositionParty) {
    state.government.loId = winner.id;
    recordLoChange(state, winner.id);
    // snapshot the polling the new NPC LO inherits — the baseline a later mid-term coup
    // measures their slide against (the NPC mirror of flags._leaderTookOverPolls)
    if (winner.id !== 'player') {
      state.government.loInheritedPolls = partyPollingShare(state, party) * 100;
    }
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${winner.name} elected ${partyNameIn(party, state.arena)} leader`,
    });
  } else if (party === state.government.coalitionPartner) {
    // the junior coalition partner's leadership changed — the Deputy PM overlay
    // follows the new leader (and clears any stale player overlay)
    reassignJuniorPartnerDeputy(state, party, winner.id);
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${winner.name} elected ${partyNameIn(party, state.arena)} leader`,
    });
  } else {
    // any other party (a minor/third party that is neither the government, the official
    // opposition, nor the coalition partner) — record it so no leadership change is silent
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${winner.name} elected ${partyNameIn(party, state.arena)} leader`,
    });
  }

  if (party === state.player.partyId) {
    const seed = clamp(
      5 + state.player.stats.partyStanding / 8 - state.player.rebellionCount * 4 + rng.int(-8, 8)
        + newLeaderWarmth(state, winner.id),
      -30, 30
    );
    replaceLeader(state, winner.id, seed);
    // a new leader of the player's own party soon remakes the team — schedule a
    // player-facing reshuffle so they are more likely to be moved, promoted or sacked
    if (state.player.hasSeat && onFrontbenchTrack(state) && !playerIsLeader(state)) {
      // promptly — the same month the contest concludes, so the player learns their
      // fate as part of the same event rather than weeks later
      state.player.flags._npcLeaderReshuffleBy = state.day + rng.int(3, 12);
    }
  }

  // neither the old leader nor the new one keeps a department
  reconcileBenchSeats(state, rng);

  // a new NPC leader forms their own government: a heterogeneous remaking of the front
  // bench — some kept, some promoted or moved sideways, some dropped, some fresh faces.
  // A slightly bigger deal than a routine reshuffle (the Blair→Brown / May→Johnson
  // moment). Skipped only when a general election is already rebuilding the bench in the
  // same breath (reconcileFrontbenches). Minor/coalition parties have no tracked bench.
  const inGov = benchParties(state, 'cabinet').includes(party);
  const isFrontbench = frontbenchParty(state, party);
  if (isFrontbench && !opts.skipReshape) {
    const side: 'cabinet' | 'shadowCabinet' = inGov ? 'cabinet' : 'shadowCabinet';
    const ownPosts = state.government[side].filter((p) =>
      p.characterId !== 'player' && state.characters[p.characterId]?.partyId === party);
    // ~30% of the bench: a bit more than a routine NPC reshuffle, well under a full purge.
    // Bias to the weakest, with noise, so the churn set is heterogeneous.
    const churnCount = Math.max(1, Math.round(ownPosts.length * (0.25 + rng.next() * 0.12)));
    // key each post ONCE (weakest-biased with noise), then take the churnCount lowest —
    // drawing the noise inside the comparator would make the sort inconsistent
    const churnPosts = ownPosts
      .map((p) => ({ p, k: (state.characters[p.characterId]?.competence ?? 100) + rng.normal(0, 14) }))
      .sort((a, b) => a.k - b.k)
      .slice(0, churnCount)
      .map((e) => e.p);
    const moves = runBenchChurn(state, rng, { side, party, churnPosts, tilt: 'balance' });
    state.history.push({
      kind: 'event', date: state.day,
      headline: inGov
        ? `${winner.name} forms a new government`
        : `${winner.name} reshapes the shadow cabinet`,
    });
    for (const m of moves.slice(0, 2)) {
      state.history.push({ kind: 'event', date: state.day, headline: m });
    }
    // NB: no cooldown is armed here. This remake is world texture the player may never
    // be part of; the cooldown belongs to beats the player actually SEES, and is set
    // where those are raised (the new-leader handlers in the scheduler). Arming it here
    // suppressed the player's own reshuffle/promotion churn for months on end.
  }
  // an NPC won the PLAYER'S OWN party's contest: the player lost, so any job they
  // promised evaporates; a job promised TO them survives only if THIS winner is the
  // debtor (they backed the right horse). Bets on the losers leave no stranded IOUs.
  if (party === state.player.partyId) settlePledges(state, winner.id);
  return winner;
}

/** the player isn't standing (or has just been knocked out): run the rest of the
 *  contest as a BACKER. Each round they get behind a candidate; the per-candidate
 *  tally (carried in the forced-event payload) decides how warm the new leader is
 *  with them. Strengths are fixed once so the field whittles consistently. */
export function startBacking(state: GameState, rng: Rng, party: PartyId, survivors: string[]): void {
  const field = survivors.filter((id) => state.characters[id]?.active);
  if (field.length <= 1) {
    resolveNpcLeadership(state, rng, party, field[0]);
    return;
  }
  const strengths: Record<string, number> = {};
  for (const id of field) strengths[id] = rivalStrengthOf(state.characters[id], rng);
  state.forcedQueue.unshift({
    kind: 'leadershipBacking',
    payload: { party, survivors: field, strengths, backing: {}, round: 1 },
  });
}

/** Open a visible, multi-tick leadership contest in a NON-player party. The field and
 *  winner are chosen NOW (rng draws local to this tick), the contest is announced, and it
 *  is recorded in state.pendingContests to resolve itself a few weeks later — surfacing as
 *  news headlines (open → [hustings] → result) rather than a silent same-tick appointment.
 *  See resolvePendingContests. */
export function openNpcContest(
  state: GameState, rng: Rng, party: PartyId, opts: { extraDelayDays?: number } = {}
): void {
  const pending = (state.pendingContests ??= []);
  // never stack a second contest on a party already mid-contest
  if (pending.some((c) => c.party === party)) return;
  const contenders = pickContestCandidates(state, rng, party);
  if (contenders.length === 0) {
    // no field at all (shouldn't happen) — resolve directly so a vacancy is never left open
    resolveNpcLeadership(state, rng, party);
    return;
  }
  // pre-pick the winner: the strongest declared contender (mirrors resolveNpcLeadership's
  // rivalStrengthOf scoring), so the announced field and the eventual winner agree
  const winnerId = contenders
    .map((id) => ({ id, s: rivalStrengthOf(state.characters[id], rng) }))
    .reduce((a, b) => (a.s >= b.s ? a : b)).id;
  // post-election successions run a bit longer (a more realistic interim before the new
  // leader is installed); mid-term contests use the base window
  const resolveDay = state.day + rng.int(28, 56) + (opts.extraDelayDays ?? 0);
  pending.push({ party, contenders, winnerId, openDay: state.day, resolveDay, beatsDone: [] });
  const names = contenders.map((id) => characterName(state, id));
  const field = names.length >= 2
    ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    : names[0];
  state.history.push({
    kind: 'event', date: state.day,
    headline: `A ${PARTIES[party].name} leadership contest opens: ${field} declare`,
  });
}

/** Advance any NPC leadership contests under way: emit an interim hustings beat around
 *  the midpoint, and install the pre-picked winner once resolveDay passes (or a fresh
 *  winner if the pick has since left the stage). Runs every ordinary tick; shows no card. */
export function resolvePendingContests(state: GameState, rng: Rng): void {
  const pending = state.pendingContests;
  if (!pending || pending.length === 0) return;
  const remaining: NpcContest[] = [];
  for (const c of pending) {
    if (state.day >= c.resolveDay) {
      const winnerValid = state.characters[c.winnerId]?.active;
      resolveNpcLeadership(state, rng, c.party, winnerValid ? c.winnerId : undefined);
      continue;
    }
    // interim hustings beat once, around the midpoint of the contest window
    const midpoint = c.openDay + (c.resolveDay - c.openDay) / 2;
    if (!c.beatsDone.includes('hustings') && state.day >= midpoint) {
      c.beatsDone.push('hustings');
      state.history.push({
        kind: 'event', date: state.day,
        headline: `The ${PARTIES[c.party].name} leadership hustings get under way`,
      });
    }
    remaining.push(c);
  }
  state.pendingContests = remaining;
}

const CONTEST_EVENTS: ForcedEvent['kind'][] = [
  'leadershipStand', 'leadershipNomination', 'leadershipEpisode', 'leadershipBallot', 'leadershipBacking',
];

/** The player has the job: call off any other contest for it, whether running in the
 *  background or still waiting in the queue, or it would crown a second leader. */
function endRivalContests(state: GameState): void {
  const party = state.player.partyId;
  state.pendingContests = (state.pendingContests ?? []).filter((c) => c.party !== party);
  state.forcedQueue = state.forcedQueue.filter((e) => !CONTEST_EVENTS.includes(e.kind));
}

export function makePlayerLeader(state: GameState, rng: Rng, opts: { softMandate?: boolean } = {}): void {
  const party = state.player.partyId;
  endRivalContests(state);
  // the player won: keep the debts they made (honoured/broken at the reshuffle), and
  // discard any pledges owed TO them (they are the leader now — those are moot)
  settlePledges(state, 'player');
  removePlayerFromFrontbench(state, rng);
  clearCommitteeChair(state, 'becameLeader');
  state.player.officeId = 'leader';
  state.player.officeSinceDay = state.day;
  // record the polling the player inherits, so "failed to improve" can bite later;
  // and clear any stale resignation pledge from a previous spell as leader
  state.player.flags._leaderTookOverPolls = partyPollingShare(state, party) * 100;
  delete state.player.flags._pledgeResignBy;
  // a leader crowned without a real contest carries a soft, never-tested mandate — the
  // party gave them the job but not the scars, and the authority frays faster (scheduler)
  if (opts.softMandate) state.player.flags._softMandate = state.day;
  else delete state.player.flags._softMandate;
  // reaching the leadership spends any near-miss credit
  delete state.player.flags._nearMiss;
  // a new leader remakes the bench at once — the same month they take over
  if (rng.chance(0.80)) {
    state.player.flags._newLeaderReshuffleBy = state.day + rng.int(3, 12);
  }
  recordPeakTier(state);
  // re-taking the JUNIOR coalition partner's leadership reclaims the Deputy PM overlay
  // (it followed the previous leader). Do this BEFORE recording history so the role
  // label reads as "Deputy Prime Minister…" and not the gov-side default "Prime Minister".
  const juniorCoalition = (state.government.arrangement === 'coalition' || state.government.arrangement === 'executive')
    && state.government.coalitionPartner === party
    && party !== state.government.governingParty
    && executiveInBeing(state);
  if (juniorCoalition) reassignJuniorPartnerDeputy(state, party, 'player');
  else clearPlayerDeputyPM(state); // a minister crowned unopposed never resigned to stand
  state.history.push({
    kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: 'leader', how: 'electedLeader',
    roleSide: currentRoleSide(state), partyId: state.player.partyId,
    ...(juniorCoalition ? { label: playerOfficeTitle(state) } : {}),
  });
  state.history.push({ kind: 'leadershipContest', date: state.day, won: true, partyId: party });

  const oldLeaderId =
    party === state.government.governingParty ? state.government.pmId :
    party === state.government.oppositionParty ? state.government.loId :
    getRelationship(state, 'leader')?.characterId;
  if (oldLeaderId && oldLeaderId !== 'player' && state.characters[oldLeaderId]) {
    state.characters[oldLeaderId].active = false;
    state.characters[oldLeaderId].officeId = null;
  }

  if (party === state.government.governingParty) {
    state.government.pmId = 'player';
    state.government.pmSinceDay = state.day;
    if (executiveInBeing(state)) {
      recordPmChange(state, 'player');
      state.history.push({
        kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: 'leader', how: 'becamePM',
        roleSide: 'gov', partyId: state.player.partyId,
      });
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} ${entersOfficePhrase(state)}`,
      });
    } else {
      // the largest party's leader with no Executive to lead: First Minister-designate
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} leads ${partyNameWithArticle(party, state.arena ?? 'uk')} with no Executive to head`,
      });
    }
  } else {
    // official opposition or a minor party — either way, "leader of the party"
    if (party === state.government.oppositionParty) {
      state.government.loId = 'player';
      recordLoChange(state, 'player');
    }
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${state.player.name} elected ${partyNameIn(party, state.arena)} leader`,
    });
  }
  const rel = getRelationship(state, 'leader');
  if (rel) rel.characterId = 'player';
  reconcileBenchSeats(state, rng);
}

// ---------- elections: government formation & aftermath ----------

/** After the Executive re-forms, a player minister whose department went to
 *  another party is moved to a brief their party kept, or leaves the Executive;
 *  a player on a shadow bench that no longer exists returns to the backbenches. */
function reseatPlayerInExecutive(state: GameState, rng: Rng, playerWonSeat: boolean): void {
  const held = state.player.officeId;
  if (!playerWonSeat || !held || held === 'leader' || held === 'speaker') return;
  const party = state.player.partyId;
  // the Executive Office's junior posts go with the First and deputy First
  // Ministers' parties; a department with the party the share-out gave it
  const teoParty = teoJuniorParty(state, held);
  let reason: string;
  if (teoParty !== undefined) {
    if (teoParty === party) return;
    reason = 'the post goes with the office their party no longer holds';
  } else {
    if (!benchOffices(state).includes(held)) return;
    if (state.government[frontbenchSide(state)].find((p) => p.officeId === held)?.characterId === 'player') return;
    reason = executiveInBeing(state) ? 'the brief has gone to another party' : 'there is no Executive to hold it';
  }
  const title = playerOfficeTitle(state);
  // the post is somebody else's now: no replacement is owed to it
  state.player.officeId = null;
  state.player.officeSinceDay = null;
  if (teoParty === undefined && playerInGovernmentBloc(state) && OFFICES[held]?.department) {
    const own = state.government.cabinet.filter((p) =>
      p.characterId !== 'player' && OFFICES[p.officeId]?.department && postParty(state, p) === party);
    if (own.length > 0) {
      giveOffice(state, rng, rng.pick(own).officeId, 'appointed');
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} moves from ${title} to ${playerOfficeTitle(state)} as the ministries are shared out`,
      });
      return;
    }
  }
  state.history.push({ kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: null, how: 'leftOffice' });
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${state.player.name} leaves office as ${title}: ${reason}`,
  });
}

/** The player's party has reached a front bench, or crossed between them, and the
 *  brief they held becomes the matching job there. With `promote` the party has
 *  come up from outside the top two, and its spokesperson on a brief is the
 *  obvious Secretary of State (or shadow) for it: a party that does well takes its
 *  people up with it. The leader can still pass them over. */
function takeUpBrief(state: GameState, rng: Rng, opts: { nowInGov: boolean; promote: boolean }): void {
  const held = state.player.officeId;
  if (!held) return;
  // a joint Executive's departments are shared out by party, not taken up
  const senior = opts.promote && !state.government.executive ? seniorRungOf(held) : null;
  const expected = senior ? titleInLiveChamber(state, senior, opts.nowInGov) : playerOfficeTitle(state);
  // the "Emily Thornberry effect": a shadow minister / spokesperson usually slots
  // straight into the matching brief, but the incoming leader occasionally passes
  // them over. More likely with weak party standing / competence — ~2% at the top,
  // ~14% at the bottom, 5-7% for a middling frontbencher.
  const s = state.player.stats;
  const snubChance = clamp(0.06 + (55 - (s.partyStanding + s.competence) / 2) * 0.0025, 0.02, 0.15);
  if (rng.chance(snubChance)) {
    if (rng.chance(0.7)) {
      // passed over entirely — back to the backbenches
      stripOffice(state, rng, 'leftOffice');
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} is overlooked for ${expected} and returns to the backbenches`,
      });
    } else {
      // handed a lesser brief instead of the job they shadowed
      giveOffice(state, rng, deptOfficeId(state, rng, 3), 'appointed');
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} is passed over for ${expected} and handed a junior brief`,
      });
    }
  } else {
    if (senior) {
      giveOffice(state, rng, senior, 'promoted');
    } else {
      // the equalities brief crosses the floor with the job it came with
      if (state.player.equalitiesBrief?.officeId === held && !holdsEqualitiesBrief(state)) {
        reconcileEqualitiesBrief(state);
        takeEqualitiesBrief(state);
      }
      state.history.push({
        kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: held, how: 'continued',
        roleSide: currentRoleSide(state), partyId: state.player.partyId,
      });
    }
    state.history.push({
      kind: 'event', date: state.day,
      headline: opts.nowInGov
        ? `${state.player.name} takes office as ${expected}`
        : `${state.player.name} becomes ${expected}`,
    });
  }
}

export function applyElectionAftermath(
  state: GameState,
  rng: Rng,
  result: ElectionResult,
  playerWonSeat: boolean,
  /** the House before the count, which `state.seats` no longer holds */
  seatsBefore: GameState['seats'] = state.seats
): void {
  const prevGov = state.government.governingParty;
  const prevOpp = state.government.oppositionParty;
  let newGov = result.governingParty;
  // snapshot the outgoing seat counts before they're overwritten — used to scale
  // NPC leader resignations by how much each party gained or lost
  const prevSeats = { ...seatsBefore };
  // was the player's party on a frontbench track going into the election
  const wasOnTrack = onFrontbenchTrack(state);
  // did the player go into the count as a party leader with no seat (the
  // predicate reads hasSeat, which the branches below flip, so it is taken here)
  const ledFromOutside = isOutsideLeader(state);

  // a joint Executive is designated, not won: the First Minister's party is the
  // largest, and the result decides who else sits in it and who leads the
  // opposition outside it, and whether the heads are nominated at all. The
  // party the player leads is never rolled for: they decide on the cards.
  const playerLeads = playerWonSeat && playerIsLeader(state) ? state.player.partyId : undefined;
  const plan: ExecutivePlan | null = isJointExecutive(state.arena)
    ? planExecutive(result.seats, result.voteShares, rng, state.day, state.arena ?? 'uk', undefined, { neverDeclines: playerLeads })
    : null;
  const stalemate = plan ? decideFormation(state, rng, plan, { playerLeads }) : undefined;
  if (plan) {
    newGov = plan.fm;
    result.governingParty = newGov;
    result.formation = stalemate ? 'none' : 'formed';
  }

  state.history.push({
    kind: 'election', date: state.day, resultId: result.id, heldSeat: playerWonSeat,
    // a sitting mayor who did not stand is a bystander, not a loser
    ...(state.player.mayor && !state.player.mayor.standingForSeat ? { bystander: true } : {}),
  });

  // seat status for the player
  if (playerWonSeat && !state.player.hasSeat) {
    state.player.hasSeat = true;
    if (state.player.mayor) {
      leaveMayoralty(state, rng, 'returned');
    } else if (ledFromOutside) {
      // the leader who could not sit can now: this seat has never seen them
      state.player.flags._seatSinceDay = state.day;
      const seat = state.seatMap.find((x) => x.id === state.player.seatId);
      if (seat) state.player.region = seat.region;
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} enters the Commons${seat ? ` as MP for ${seat.name}` : ''}, a party leader at last able to sit`,
      });
    } else {
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} returns to ${chamberAt(state.arena, state.day).houseThe}`,
      });
    }
  }

  // the official opposition is the largest non-governing party by seats — driven
  // by the actual result, not a fixed "major party" list, so e.g. the Lib Dems
  // can take it from a collapsed Conservative or Labour party. Sinn Féin abstain,
  // and the Speaker / independents sit outside party politics, so none can lead it.
  let newOpp = (plan ? plan.opposition : largestPartyOutside(result.seats, [newGov], state.arena))
    ?? (newGov === prevGov ? prevOpp : prevGov);

  // rare "rainbow coalition": in a CLOSE hung result the runner-up occasionally
  // forms a coalition and governs instead of the largest party (~4% of the time).
  // The former largest party is bumped into opposition. Not where the Executive
  // forms by right.
  let forceCoalition = false;
  if (!plan && result.outcome !== 'majority' && newOpp && newOpp !== newGov) {
    const lead = (result.seats[newGov] ?? 0) - (result.seats[newOpp] ?? 0);
    const partner = pickCoalitionPartner(result, rng, newOpp, state.arena);
    if (lead <= 18 && partner && rng.chance(0.04)) {
      newGov = newOpp;
      newOpp = largestPartyOutside(result.seats, [newGov], state.arena) ?? newGov;
      result.governingParty = newGov; // keep the stored result + PM history consistent
      forceCoalition = true;
    }
  }

  // "elections won as leader": the player led their party into this election and
  // it formed the government (winning from opposition, or an incumbent re-elected)
  if (playerWonSeat && playerIsLeader(state) && state.player.partyId === newGov) {
    state.player.flags._electionsWonAsLeader =
      (((state.player.flags._electionsWonAsLeader as number) ?? 0) + 1);
  }

  const changeOfGovernment = newGov !== prevGov;
  if (plan) {
    // the Executive re-forms around the result: the benches are not swapped,
    // the ministers of each party stay where their party keeps the brief, and
    // the heads are the parties' leaders
    const wasFm = headOfGovernmentId(state) === 'player';
    installExecutive(state, rng, plan, { playerSeated: playerWonSeat, collapsed: stalemate });
    state.history.push({
      kind: 'event', date: state.day,
      headline: changeOfGovernment
        ? `${partyNameIn(newGov, state.arena)} overtakes ${partyNameIn(prevGov, state.arena)} as the largest party at ${chamberOf(state.arena).seat}`
        : `${partyNameIn(newGov, state.arena)} returned as the largest party at ${chamberOf(state.arena).seat}`,
    });
    if (stalemate) {
      state.history.push({ kind: 'event', date: state.day, headline: nonNominationHeadline(stalemate.blocker, state.arena) });
      // the player blocker is asked whether to nominate now
      if (stalemate.blocker === playerLeads && !state.forcedQueue.some((e) => e.kind === 'executiveTalks')) {
        state.forcedQueue.push({ kind: 'executiveTalks', payload: { context: 'postElection' } });
      }
    }
    if (headOfGovernmentId(state) === 'player' && !wasFm) {
      state.history.push({
        kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: 'leader', how: 'becamePM',
        roleSide: 'gov', partyId: state.player.partyId,
      });
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} ${entersOfficePhrase(state)}`,
      });
    }
    // a minister whose brief went to another party moves to one their party kept, or leaves
    reseatPlayerInExecutive(state, rng, playerWonSeat);
    // an offer queued before the share-out changed is refitted to it, or dropped
    state.forcedQueue = state.forcedQueue.flatMap((e) => {
      if (e.kind !== 'reshuffleOffer') return [e];
      const fitted = offerableOffice(state, rng, e.payload?.officeId as OfficeId);
      return fitted ? [{ ...e, payload: { ...e.payload, officeId: fitted } }] : [];
    });
  } else if (changeOfGovernment) {
    // the outgoing PM's Chief Secretary has no counterpart in opposition
    closePmChiefSec(state);
    // the frontbenches swap across the despatch box
    const oldCabinet = state.government.cabinet;
    state.government.cabinet = state.government.shadowCabinet;
    state.government.shadowCabinet = oldCabinet;
    const oldPmId = state.government.pmId;
    // the new PM is the leader of the party that actually WON (newGov) — not
    // necessarily the old Leader of the Opposition (a third/runner-up party can
    // leap to government). The defeated PM usually becomes LO.
    let newPmId = (playerWonSeat && playerIsLeader(state) && state.player.partyId === newGov)
      ? 'player'
      : partyLeaderId(state, rng, newGov);
    // a leader who did not win a seat (the opposition's, read off loId) does not
    // walk into Number 10: the party's bench supplies the head of government
    if (newPmId === 'player' && !playerWonSeat) newPmId = npcSuccessorLeader(state, rng, newGov);
    state.government.pmId = newPmId;
    state.government.loId = oldPmId;
    state.government.pmSinceDay = state.day;
    recordPmChange(state, newPmId);
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${partyNameIn(newGov, state.arena)} ${winsElectionPhrase(state)}`,
    });
    if (state.government.pmId === 'player') {
      state.history.push({
        kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: 'leader', how: 'becamePM',
        roleSide: 'gov', partyId: state.player.partyId,
      });
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} ${entersOfficePhrase(state)}`,
      });
    }
  } else {
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${partyNameIn(newGov, state.arena)} returned to government`,
    });
  }

  if (!plan) {
    state.government.governingParty = newGov;
    state.government.oppositionParty = newOpp;
  }
  // the rosters (and the player's seat on them) follow the election result
  reconcileFrontbenches(state, rng, playerWonSeat);
  const govSeats = result.seats[newGov] ?? 0;
  state.government.majority = workingMajorityIn(result.seats, newGov, state.arena);

  // a government thrown out after years in office may take its party down with it
  if (newGov !== prevGov) realignAfterDefeat(state, prevGov, state.government.termsInPower ?? 1);
  // incumbent fatigue: count consecutive terms the same party has governed
  state.government.termsInPower = newGov === prevGov
    ? (state.government.termsInPower ?? 1) + 1
    : 1;

  // ---- government arrangement & coalition formation ----
  // a fresh parliament starts with no inherited coalition/supply partner — unless
  // the Executive has just been formed above, which is the whole arrangement
  if (!plan) {
    delete state.government.coalitionPartner;
    delete state.government.confidencePartner;
  }
  if (plan) {
    // nothing to negotiate
  } else if (result.outcome === 'majority') {
    state.government.arrangement = 'majority';
  } else {
    state.government.arrangement = 'minority'; // default; may be upgraded below
    const shortfall = Math.max(0, seatsForMajorityIn(result.seats, state.arena) - govSeats);
    const partner = pickCoalitionPartner(result, rng, newGov, state.arena);
    const playerParty = state.player.partyId;
    const playerSeats = result.seats[playerParty] ?? 0;
    if (playerWonSeat && playerIsLeader(state) && playerParty === newGov) {
      // the player is the incoming PM — they choose the arrangement, picking from
      // EVERY compatible partner (the Lib Dems and the SNP both, not just one)
      const partners = compatibleCoalitionPartners(result.seats, newGov, state.arena);
      state.forcedQueue.push({ kind: 'coalitionTalks', payload: { partners } });
    } else if (
      playerWonSeat && playerIsLeader(state) && playerParty !== newGov &&
      shortfall > 0 && playerSeats >= shortfall
    ) {
      // the player's party holds the balance of power. Usually they're courted —
      // but the largest party isn't bound to them: ~30% of the time, when another
      // willing partner exists, it deals elsewhere and the player gets no offer.
      const otherPartner = pickCoalitionPartner(result, rng, newGov, state.arena, playerParty);
      if (otherPartner && rng.chance(0.30)) {
        formNpcGovernment(state, rng, newGov, otherPartner);
      } else {
        const majorSeats = result.seats[newGov] ?? 0;
        // "genuinely close" — the runner-up is within reach of competing to govern
        const canCompete = playerSeats > 0 && (majorSeats - playerSeats) <= 40;
        state.forcedQueue.push({
          kind: 'coalitionOffer',
          payload: { majorParty: newGov, shortfall, partySeats: playerSeats, majorSeats, canCompete },
        });
      }
    } else if (forceCoalition && partner) {
      // the runner-up's rainbow coalition seizes government from the largest party
      state.government.arrangement = 'coalition';
      state.government.coalitionPartner = partner;
      seatCoalitionCabinet(state, rng);
      recomputeOpposition(state, rng);
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${PARTIES[newGov].name} forms a coalition with the ${PARTIES[partner].shortName} to govern, despite finishing second`,
      });
    } else {
      // NPCs settle it among themselves
      formNpcGovernment(state, rng, newGov, partner);
    }
  }

  // the deputy-PM job is re-decided for the new parliament
  redecideNpcDeputyPm(state, rng);

  state.parliamentStart = state.day;
  // a fixed-term chamber's next polling day is the first Thursday in May five
  // years on; a Westminster parliament runs its usual course
  state.nextElectionBy = chamberOf(state.arena).fixedTerm
    ? nextFixedElectionDay(state.day)
    : state.day + UK_TERM_DAYS;
  state.player.rebellionCount = 0;
  // a defection has now been tested at the ballot box
  delete state.player.flags.defected;
  // a new parliament re-opens the once-per-parliament "chosen exit" offer
  delete state.player.flags._exitOfferParliament;
  // …and a reshuffle cooldown armed before dissolution must not choke the new parliament
  delete state.player.flags._reshuffleCooldownUntil;
  // start a fresh polling tracker for the new parliament
  state.pollHistory = [pollSnapshot(state)];

  // ---- player seat lost? ----
  if (!playerWonSeat) {
    if (state.player.mayor) {
      // City Hall carries on: a mayor who did not stand, or stood and lost,
      // keeps the office and loses only the candidacy
      if (state.player.mayor.standingForSeat) {
        releaseSeatCandidacy(state);
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} fails to win a Commons seat and stays on as ${mayorTitle(state)}`,
        });
      }
      settleNpcLeaderships(state, rng, prevGov, newGov, prevOpp, result, prevSeats);
      return;
    }
    state.player.hasSeat = false;
    clearCommitteeChair(state, 'lostSeat'); // a chair who loses their seat loses the chair
    if (playerIsLeader(state)) {
      // losing your own seat as leader ends the leadership immediately
      state.player.officeId = null;
      state.player.officeSinceDay = null;
      // close the career-timeline span (PM / LO / minor leader) — without this the
      // Profile keeps showing the old role running "…–now" after they've left
      state.history.push({ kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: null, how: 'leftOffice' });
      if (state.player.partyId === newGov && state.government.pmId !== 'player') {
        // the party won without its leader: the bench's choice is already in
        // Number 10 (installed above, on a change of government), and the
        // player's leader is now that person. A sitting PM re-elected without
        // their own seat is still in Number 10 here, so falls through to the
        // succession below. Deliberately narrow: on the opposition side a seated
        // leader losing their seat is a Commons path whose pre-existing double
        // LO change is left for a change of its own.
        const rel = getRelationship(state, 'leader');
        if (rel) rel.characterId = state.government.pmId;
      } else {
        // the general-election aftermath (reconcileFrontbenches) already rebuilds the
        // bench, so skip the new-leader reshaping here to avoid churning it twice
        resolveNpcLeadership(state, rng, state.player.partyId, undefined, { skipReshape: true });
      }
    } else if (state.player.officeId) {
      stripOffice(state, rng, 'leftOffice');
    }
    state.forcedQueue.push({
      kind: 'lostSeat',
      // a leader who led from outside the House never held the seat they fought
      ...(ledFromOutside ? { payload: { neverHeld: true, partyWon: state.player.partyId === newGov } } : {}),
    });
    // any leadership fallout in other parties resolves quietly
    settleNpcLeaderships(state, rng, prevGov, newGov, prevOpp, result, prevSeats);
    return;
  }

  // ---- player kept their seat ----
  // if the player's party fell off the frontbench track, they lose office
  const onTrack = plan
    ? onFrontbenchTrack(state)
    // the coalition deal above may have made another party the official opposition
    : state.player.partyId === newGov || state.player.partyId === newOpp || onFrontbenchTrack(state);
  if (state.player.officeId && state.player.officeId !== 'speaker' && !playerIsLeader(state) && !onTrack) {
    stripOffice(state, rng, 'leftOffice');
  }

  // a retained portfolio flips between government and shadow (or vice versa) on a
  // change of government — OR when the player's party gains a frontbench track
  // (e.g. a third party becomes the official opposition) without one. Record it so
  // the career timeline and history show the correct current title (e.g. Health
  // Secretary → Shadow Health Secretary, or a spokesperson taking up a shadow brief).
  if (
    (changeOfGovernment || !wasOnTrack) &&
    onTrack &&
    state.player.officeId &&
    state.player.officeId !== 'speaker' &&
    !playerIsLeader(state)
  ) {
    takeUpBrief(state, rng, {
      nowInGov: plan ? playerInGovernmentBloc(state) : state.player.partyId === newGov,
      promote: !wasOnTrack && onFrontbenchTrack(state),
    });
  }

  // defeated leaders usually resign: one turned out of office, and one who asked
  // for office and was refused it
  if (playerIsLeader(state)) {
    const mine = state.player.partyId;
    const letters = usesLetters(state);
    const turnedOut = mine === prevGov && changeOfGovernment;
    const refused = letters && mine === prevOpp && mine !== newGov && !playerInGovernmentBloc(state);
    if (turnedOut || refused) {
      state.forcedQueue.push({
        kind: 'resignPrompt',
        payload: {
          reason: 'electionDefeat',
          ...(letters ? { refused, seatsGained: (result.seats[mine] ?? 0) - (seatsBefore[mine] ?? 0) } : {}),
        },
      });
    } else if (letters && mine === newGov) {
      clearTheAir(state);
    }
  }

  // every parliament opens with the election of a Speaker. Offer it to an eligible
  // player: a sitting backbencher (or the incumbent Speaker recontesting). Solid
  // integrity is the price of entry — unqualified backbenchers aren't pestered.
  // A former Prime Minister or party leader is barred: the most partisan figures
  // in the House never take the impartial Chair, even back on the benches. (This
  // closes the Speaker→former-PM/leader pairing that surfaced as wasSpeaker:true
  // on a PM career — the player had won the Chair years AFTER serving as PM.)
  const isSpeaker = !!state.player.flags._isSpeaker;
  const eligibleForChair =
    state.player.hasSeat &&
    // not on the day they arrive from City Hall, nor on the way to it
    state.player.flags._incomingDay !== state.day && !state.player.mayorCandidacy &&
    (isSpeaker || state.player.officeId === null) &&
    (isSpeaker || state.player.stats.integrity > 55) &&
    (isSpeaker || !wasEverPmOrLeader(state));
  if (eligibleForChair) {
    state.forcedQueue.push({ kind: 'speakerContest' });
  }

  // a sitting select-committee chair must seek re-election to the chair each
  // parliament (incumbents are strongly favoured). Fresh chairs come up via the
  // mid-parliament scheduler hazard, so this doesn't clash with the Speaker offer.
  if (state.player.hasSeat && state.player.committeeChair && state.player.officeId === null) {
    state.forcedQueue.push({
      kind: 'committeeChairContest',
      payload: { dept: state.player.committeeChair, incumbent: true },
    });
  }

  settleNpcLeaderships(state, rng, prevGov, newGov, prevOpp, result, prevSeats);
}

const POPULIST_PARTIES: PartyId[] = ['reform', 'brexit', 'ukip'];
/** the maximum ideology gap two parties will bridge to govern together */
const MAX_COALITION_DISTANCE = 75;

/** would these two parties ever sit in government together? Hard bans aside
 *  (Labour never with a populist right party; the Conservatives never with the
 *  Greens), they must be within an ideological reach of each other. */
export function coalitionCompatible(a: PartyId, b: PartyId): boolean {
  const banned = (x: PartyId, y: PartyId) =>
    (x === 'lab' && POPULIST_PARTIES.includes(y)) || (x === 'con' && y === 'green')
    // the Conservatives and the nationalists have never governed together in
    // either devolved chamber, and their ideology gap alone does not rule it out
    || (x === 'con' && (y === 'snp' || y === 'pc' || y === 'sgp' || y === 'alba'))
    || (x === 'con' && y === 'sgp');
  if (banned(a, b) || banned(b, a)) return false;
  if (!PARTIES[a] || !PARTIES[b]) return false;
  return Math.abs(PARTIES[a].ideology - PARTIES[b].ideology) <= MAX_COALITION_DISTANCE;
}

/** pick a plausible coalition/supply partner for the largest party: any seated,
 *  compatible party (not just the single nearest), chosen weighted by seats so
 *  the partner varies but plausibly favours larger ones. Returns null if no
 *  compatible partner exists (→ the major party governs as a minority). */
export function pickCoalitionPartner(
  result: { seats: Partial<Record<PartyId, number>> }, rng: Rng, newGov: PartyId,
  arena: ArenaId, exclude?: PartyId
): PartyId | null {
  const candidates = (Object.entries(result.seats) as [PartyId, number][])
    .filter(([p, seats]) =>
      p !== newGov && p !== exclude && seats > 0 &&
      !outsidePartyPolitics(p, arena) &&
      coalitionCompatible(newGov, p));
  if (candidates.length === 0) return null;
  return rng.pickWeighted(candidates, ([, seats]) => seats)[0];
}

/** every seated, ideologically-compatible coalition partner for the largest party,
 *  largest first, capped — so the player-PM is offered a real choice (e.g. the Lib
 *  Dems AND the SNP), not just one. Opposed parties (per coalitionCompatible) are
 *  excluded, as before. */
export function compatibleCoalitionPartners(
  seats: Partial<Record<PartyId, number>>, newGov: PartyId, arena: ArenaId, max = 3
): PartyId[] {
  return (Object.entries(seats) as [PartyId, number][])
    .filter(([p, n]) =>
      p !== newGov && (n ?? 0) > 0 &&
      !outsidePartyPolitics(p, arena) &&
      coalitionCompatible(newGov, p))
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .slice(0, max)
    .map(([p]) => p);
}

/** the player's party wrests government from the largest party after a hung result:
 *  they form a (precarious) minority government and the former leader falls into
 *  opposition. The front benches are rebuilt around the new line-up. */
function playerSeizesGovernment(state: GameState, rng: Rng): void {
  const major = state.government.governingParty;
  state.government.governingParty = state.player.partyId;
  state.government.oppositionParty = major;
  state.government.pmId = 'player';
  state.government.pmSinceDay = state.day;
  state.government.arrangement = 'minority';
  delete state.government.coalitionPartner;
  delete state.government.confidencePartner;
  state.government.majority = workingMajorityIn(state.seats, state.player.partyId, state.arena);
  reconcileFrontbenches(state, rng, true);
  recomputeOpposition(state, rng);
  recordPmChange(state, 'player');
  state.history.push({
    kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: 'leader', how: 'becamePM',
    roleSide: 'gov', partyId: state.player.partyId,
  });
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${state.player.name} forms a minority government and ${entersOfficePhrase(state)}`,
  });
}

/** NPCs settle a sub-majority government: form a coalition (~10%), confidence-and-
 *  supply (~20%), or a bare minority. Used when the player isn't the kingmaker, or
 *  declines to be — so the largest party can still strike a deal with someone else. */
function formNpcGovernment(state: GameState, rng: Rng, newGov: PartyId, partner: PartyId | null): void {
  if (!partner) {
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${PARTIES[newGov].name} to govern as a minority`,
    });
    return;
  }
  const roll = rng.next();
  if (roll < 0.10) {
    state.government.arrangement = 'coalition';
    state.government.coalitionPartner = partner;
    seatCoalitionCabinet(state, rng);
    recomputeOpposition(state, rng);
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${PARTIES[newGov].name} forms a coalition with the ${PARTIES[partner].shortName}`,
    });
  } else if (roll < 0.30) {
    state.government.arrangement = 'supplyConfidence';
    state.government.confidencePartner = partner;
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${PARTIES[newGov].name} to govern with ${PARTIES[partner].shortName} support`,
    });
  } else {
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${PARTIES[newGov].name} to govern as a minority`,
    });
  }
}

/** seat a coalition partner in the governing cabinet, proportional to its seats:
 *  a small junior partner gets a couple of mid-rank secretaries (never a great
 *  office or the Chief Whip), a tiny 1–2 MP partner at most one (maybe none). */
/** the official opposition is the largest party NOT in the government bloc
 *  (governing party + any coalition partner). Refreshes the LO and shadow bench. */
function recomputeOpposition(state: GameState, rng: Rng): void {
  const bloc = executiveParties(state);
  const ranked = (Object.entries(state.seats) as [PartyId, number][])
    .filter(([p, n]) =>
      !bloc.includes(p) &&
      !outsidePartyPolitics(p, state.arena) && (n ?? 0) > 0)
    .sort((a, b) => b[1] - a[1]);
  const opp = ranked[0]?.[0];
  // the current opposition is invalid if it has joined the government bloc, or if
  // the player is still flagged as LO despite no longer leading the opposition
  const oppInvalid = state.government.oppositionParty === state.government.governingParty
    || state.government.oppositionParty === state.government.coalitionPartner
    || state.government.loId === 'player';
  if (!opp) {
    // no eligible opposition party at all — don't strand the player as LO
    if (state.government.loId === 'player') {
      state.government.loId = '';
      // close the player's still-open LO tenure (recordLoChange('') no-ops)
      const last = state.loHistory?.[state.loHistory.length - 1];
      if (last && last.endDay === null) last.endDay = state.day;
    }
    return;
  }
  if (opp === state.government.oppositionParty && !oppInvalid) return;
  // resolve the new opposition leader BEFORE mutating oppositionParty: partyLeaderId
  // short-circuits `party === oppositionParty` and would just echo back the stale loId
  // (still the player). Reuse the opp party's existing leader, else mint a fresh one.
  let newLo = state.government.loId;
  if (state.government.loId === 'player' || state.characters[state.government.loId]?.partyId !== opp) {
    if (opp === state.player.partyId && playerIsLeader(state)) {
      // the player leads the largest opposition party (e.g. just after withdrawing from
      // a coalition) — they ARE the Leader of the Opposition again, not a minted NPC
      newLo = 'player';
    } else {
      newLo = (sittingLeader(state, opp) ?? newFrontbencher(state, rng, opp, 'leader')).id;
    }
  }
  state.government.oppositionParty = opp;
  // the shadow bench now belongs to the new opposition party
  for (const post of state.government.shadowCabinet) {
    const h = state.characters[post.characterId];
    if (post.characterId !== 'player' && (!h || !h.active || h.partyId !== opp)) {
      if (h) { h.officeId = null; h.active = false; }
      post.characterId = newFrontbencher(state, rng, opp, post.officeId).id;
    }
  }
  state.government.loId = newLo;
  recordLoChange(state, state.government.loId);
  followOwnLeader(state, rng);
}

/** seat the player-leader of a JUNIOR coalition partner: the senior party's leader
 *  becomes PM; the player keeps leading their party and takes a government overlay —
 *  Deputy PM if their party is significant (≥15 seats), otherwise a cabinet brief.
 *  In both cases the player sits in a government cabinet post (officeId stays
 *  'leader') and the opposition is recomputed to exclude the government bloc. */
export function seatPlayerJuniorPartner(state: GameState, rng: Rng, forceBrief = false): void {
  // the senior (governing) party's leader is Prime Minister
  const seniorLeader = partyLeaderId(state, rng, state.government.governingParty);
  if (state.government.pmId !== seniorLeader && seniorLeader !== 'player') {
    state.government.pmId = seniorLeader;
    state.government.pmSinceDay = state.day;
    recordPmChange(state, seniorLeader);
  }
  // a significant junior partner's leader becomes Deputy PM; a "junior post" deal
  // (forceBrief) is a department brief instead
  const deputy = (state.seats[state.player.partyId] ?? 0) >= 15 && !forceBrief;
  // a Deputy PM only takes a department ~half the time (Clegg-style otherwise); a
  // non-deputy junior partner always takes a brief
  const takeBrief = !deputy || rng.chance(0.5);
  let post: CabinetPost | undefined;
  if (takeBrief) {
    // seat the player in a government cabinet department (never a great office /
    // Chief Secretary / Chief Whip), keeping officeId 'leader'
    const candidates = state.government.cabinet.filter(
      (p) => p.characterId !== 'player' && OFFICES[p.officeId]?.department &&
        p.officeId !== 'chief_sec' && !GREAT_OFFICES.includes(p.officeId));
    post = candidates.length ? rng.pick(candidates)
      : state.government.cabinet.find((p) => OFFICES[p.officeId]?.department && p.characterId !== 'player');
    if (post) {
      const old = state.characters[post.characterId];
      if (old && old.id !== 'player') { old.officeId = null; old.active = true; }
      post.characterId = 'player';
    }
  }
  if (deputy) {
    state.government.deputyPmId = 'player';
    state.government.deputyTitle = 'dpm';
    state.player.flags._isDeputyPM = true;
    state.player.flags._everDeputyPM = true;
    state.player.flags._everDeputyArena = state.arena ?? 'uk';
  } else {
    delete state.player.flags._isDeputyPM;
  }
  // hand the official opposition to the largest party outside the new government bloc
  recomputeOpposition(state, rng);
  // The player REMAINS their party's leader, and the timeline keeps the ONE leader
  // span it already has: joining a coalition is not a new job. The government
  // role (Deputy PM, or a department brief) goes on the concurrent overlay track,
  // so both read at once without a second "party leader" entry.
  const govRole = deputy
    ? deputyPrefix('dpm', state.arena ?? 'uk')
    : (post ? titleInLiveChamber(state, post.officeId, true) : playerOfficeTitle(state));
  // a Deputy PM who also runs a department holds both, and the timeline shows both
  const brief = deputy && post ? titleInLiveChamber(state, post.officeId, true) : undefined;
  state.history.push({ kind: 'deputyOverlay', date: state.day, action: 'start', label: govRole, ...(brief ? { brief } : {}) });
  if (!deputy) state.player.flags._govOverlayOpen = true; // the DPM case uses _isDeputyPM
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${state.player.name} becomes ${govRole}${brief ? ` and ${brief}` : ''} in coalition`,
  });
}

export function seatCoalitionCabinet(state: GameState, rng: Rng): void {
  const partner = state.government.coalitionPartner;
  if (state.government.arrangement !== 'coalition' || !partner) return;
  const govSeats = state.seats[state.government.governingParty] ?? 0;
  const partnerSeats = state.seats[partner] ?? 0;
  if (partnerSeats <= 0 || govSeats <= 0) return;
  const share = partnerSeats / (govSeats + partnerSeats);
  // base the partner's share on the distributable cabinet (territorial offices are
  // region-locked and never handed to a coalition partner)
  const distributable = benchOffices(state).filter((id) => !OFFICES[id].region).length;
  let count = Math.min(Math.round(share * distributable), partnerSeats);
  if (partnerSeats <= 2) count = Math.min(count, 1);
  if (partnerSeats === 1 && rng.chance(0.5)) count = 0;
  if (count <= 0) return;
  // eligible posts: departmental secretaries that aren't great offices, held by
  // the governing party (not the player, not the Chief Whip)
  const eligible = rng.shuffle(state.government.cabinet.filter((p) =>
    p.characterId !== 'player' &&
    OFFICES[p.officeId]?.department && !GREAT_OFFICES.includes(p.officeId) &&
    state.characters[p.characterId]?.partyId === state.government.governingParty));
  for (const post of eligible.slice(0, count)) {
    const old = state.characters[post.characterId];
    if (old) { old.officeId = null; old.active = false; }
    post.characterId = newFrontbencher(state, rng, partner, post.officeId).id;
  }
}

/** End the coalition: the junior partner's ministers (including the player if they led
 *  the junior party) leave cabinet, those seats revert to the senior governing party,
 *  and the government drops to a normal minority (or majority if the senior party clears
 *  it alone) — with the standard vulnerability that implies, no bespoke danger. Generic:
 *  works whether the player is the senior PM, the junior leader, or uninvolved. */
export function dissolveCoalition(state: GameState, rng: Rng): void {
  const partner = state.government.coalitionPartner;
  // (the Executive is not a coalition that can be dissolved: a party walking out
  // collapses it, which is its own event, not yet modelled)
  if (state.government.arrangement !== 'coalition' || !partner) return;
  const gov = state.government.governingParty;
  for (const post of state.government.cabinet) {
    const holderParty = post.characterId === 'player'
      ? state.player.partyId
      : state.characters[post.characterId]?.partyId;
    if (holderParty === partner) {
      const old = state.characters[post.characterId];
      if (old && old.id !== 'player') { old.officeId = null; old.active = false; }
      post.characterId = newFrontbencher(state, rng, gov, post.officeId).id;
    }
  }
  // a Deputy PM drawn from the partner leaves with them
  if (state.government.deputyPmId && state.government.deputyPmId !== 'player') {
    const dep = state.characters[state.government.deputyPmId];
    if (dep?.partyId === partner) {
      state.government.deputyPmId = undefined;
      state.government.deputyTitle = undefined;
    }
  }
  state.government.coalitionPartner = undefined;
  state.government.majority = workingMajorityIn(state.seats, gov, state.arena);
  state.government.arrangement = state.government.majority > 0 ? 'majority' : 'minority';
  // the former partner is no longer in the government bloc — it may now be the opposition
  const wasOnTrack = onFrontbenchTrack(state);
  recomputeOpposition(state, rng);
  if (!wasOnTrack && onFrontbenchTrack(state) && state.player.officeId && !playerIsLeader(state)) {
    takeUpBrief(state, rng, { nowInGov: false, promote: true });
  }
}

/** Player-initiated coalition exit. Junior partner → the player loses their government
 *  role and their party leaves cabinet (they stay party leader, and resume as Leader of
 *  the Opposition if their party is now the largest opposition). Senior PM → the player
 *  stays PM and the junior partner is dropped. Either way the government becomes a normal
 *  minority. */
export function withdrawFromCoalitionCore(state: GameState, rng: Rng): void {
  if (state.government.arrangement === 'executive') {
    // a head party's leader walks: the offices are joint, so the Executive falls
    if (!playerIsLeader(state) || !executiveInBeing(state)) return;
    const party = state.player.partyId;
    if (party === state.government.governingParty) collapseExecutive(state, 'fmWalkout', party);
    else if (party === state.government.coalitionPartner) collapseExecutive(state, 'dfmWalkout', party);
    return;
  }
  if (state.government.arrangement !== 'coalition') return;
  // only a party leader can take their party out of the coalition
  if (!playerIsLeader(state)) return;
  const isJunior = state.player.partyId === state.government.coalitionPartner;
  const isSenior = state.player.partyId === state.government.governingParty;
  if (!isJunior && !isSenior) return;
  const govParty = state.government.governingParty;

  // closing the government-role overlay is the whole of the timeline change: the
  // leader span the player already has runs on, and leaving a coalition does not
  // open a second "party leader" entry
  if (isJunior) clearPlayerDeputyPM(state); // close the gov-role overlay; stays party leader
  dissolveCoalition(state, rng);

  const arena = state.arena ?? 'uk';
  state.history.push({
    kind: 'event', date: state.day,
    headline: isJunior
      ? `${state.player.name} withdraws ${partyNameWithArticle(state.player.partyId, arena)} from the coalition; ${partyNameIn(govParty, arena)} governs as a minority`
      : `${state.player.name} ends the coalition; the ${partyNameIn(govParty, arena)} government continues as a minority`,
  });
}

function settleNpcLeaderships(
  state: GameState,
  rng: Rng,
  prevGov: PartyId,
  newGov: PartyId,
  prevOpp: PartyId,
  result: ElectionResult,
  prevSeats: Partial<Record<PartyId, number>>
): void {
  // the player first: a party they lead may have just dropped out of both front rows
  const leaderOf = (party: PartyId): string =>
    party === state.player.partyId && playerIsLeader(state) ? 'player' :
    party === state.government.governingParty ? state.government.pmId :
    party === state.government.oppositionParty ? state.government.loId : '';

  const changeOfGov = newGov !== prevGov;

  // an outgoing Prime Minister has become Leader of the Opposition. They usually
  // resign — but after a NARROW defeat may stay on to fight another day (a
  // "Harold Wilson"). After a heavy loss they always go.
  if (changeOfGov && leaderOf(prevGov) !== 'player') {
    const gap = (result.seats[newGov] ?? 0) - (result.seats[prevGov] ?? 0);
    const narrow = result.outcome !== 'majority' || gap < 60;
    const stayChance = narrow ? 0.22 : 0;
    if (!rng.chance(stayChance)) openLeadershipVacancy(state, rng, prevGov, { extraDelayDays: rng.int(14, 28) });
  }

  // the party that WAS the official opposition (no change of government). A leader who
  // stayed the opposition churns hard on a performance gradient — a flat or poor result
  // usually ends them, while a genuine advance or denying the winner a majority earns real
  // credit. A leader DEMOTED from official-opposition status by a third party almost
  // always goes: that humiliation is rarely survived.
  // This includes the player's own party when an NPC leads it — the player then gets
  // the usual own-party contest (stand, or back a candidate) — so a defeated opposition
  // leader answers for the result whichever side of the House the player sits on. Only a
  // player who IS the leader is exempt (their fate is decided by their own choices).
  if (!changeOfGov && leaderOf(prevOpp) !== 'player') {
    const demoted = prevOpp !== state.government.oppositionParty;
    let p: number;
    if (demoted) {
      p = 0.95;
    } else {
      const gained = (result.seats[prevOpp] ?? 0) - (prevSeats[prevOpp] ?? 0);
      p = 0.72;
      if (gained > 30) p -= 0.5;
      else if (gained > 10) p -= 0.3;
      else if (gained < -10) p += 0.28;
      else if (gained < 0) p += 0.1;
      if (result.outcome !== 'majority') p -= 0.22; // denied them a majority — real credit
    }
    if (rng.chance(clamp(p, 0.1, 0.96))) openLeadershipVacancy(state, rng, prevOpp, { extraDelayDays: rng.int(14, 28) });
  }

  // minor parties churn their leaders on a gentler performance gradient too:
  // a real advance buys credit, a heavy loss invites a challenge. The player's own minor
  // party is included unless the player leads it.
  const oppParty = state.government.oppositionParty;
  for (const [p, seats] of Object.entries(result.seats) as [PartyId, number][]) {
    if (p === newGov || p === oppParty) continue;
    if (p === state.player.partyId && playerIsLeader(state)) continue;
    if (outsidePartyPolitics(p, state.arena)) continue;
    const gained = seats - (prevSeats[p] ?? 0);
    let prob = 0.45;
    if (gained > 15) prob -= 0.34;
    else if (gained > 3) prob -= 0.22;
    else if (gained < -10) prob += 0.24;
    else if (gained < 0) prob += 0.1;
    if (rng.chance(clamp(prob, 0.05, 0.85))) openLeadershipVacancy(state, rng, p, { extraDelayDays: rng.int(14, 28) });
  }
}

// ---------- forced events: materialise & resolve ----------

export function materializeForced(state: GameState, rng: Rng, ev: ForcedEvent): DrawnCard {
  switch (ev.kind) {
    case 'reshuffleOffer': {
      const officeId = ev.payload?.officeId as OfficeId;
      const sideways = ev.payload?.sideways === true;
      const demotion = ev.payload?.demotion === true;
      const jobTitle = officeTitleFor(officeId, {
        inGovernment: playerInGovernmentBloc(state),
        minorPartyName: minorPartyNameOf(state),
      });
      const equalities = !demotion && ev.payload?.unityOffer !== true && offersEqualitiesToo(state, rng, officeId);
      const title = equalities ? `${jobTitle} and ${equalitiesTitle(state)}` : jobTitle;
      const from = onMinorPartyTrack(state)
        ? `the ${PARTIES[state.player.partyId].shortName} leader's office`
        : playerInGovernment(state) ? 'Number 10' : "the Leader's office";
      // a sitting deputy may carry the title across to the new brief (the PM's call) —
      // decide it now and state it plainly, so the card and the outcome always agree
      const isDeputy = !!state.player.flags._isDeputyPM;
      const keepDeputy = isDeputy && deputyEligibleOffice(officeId) && pmKeepsDeputy(state, rng);
      const deputyLine = isDeputy
        ? (keepDeputy
          ? ` You would keep your post as ${deputyPrefix(state.government.deputyTitle, state.arena ?? 'uk')} alongside the new brief.`
          : ` Taking it means giving up your post as ${deputyPrefix(state.government.deputyTitle, state.arena ?? 'uk')}.`)
        : '';
      const office = from === 'Number 10' ? 'Number 10' : "The Leader's office";
      if (demotion) {
        const inCabinet = playerInGovernmentBloc(state);
        return {
          cardId: `forced_offer_${state.day}`,
          kind: 'reshuffleOffer',
          title: 'A step down',
          body: `${office} calls, and the voice is a little too warm. You are leaving the ${inCabinet ? 'cabinet' : 'shadow cabinet'}. There is a job for you still, as ${title}, a rung below the one you have. Take it, or go to the back benches.` + deputyLine,
          choices: [{ label: 'Accept the demotion' }, { label: 'Resign instead' }],
          payload: { officeId, advance: rng.int(7, 14), demotion: true, forced: true },
        };
      }
      // a sideways/demotion move can arrive as a forced "accept or resign" push half the
      // time (a promotion or a first-rung offer is never forced — there's a free decline)
      const forced = sideways && !!state.player.officeId && rng.chance(0.5);
      // a friend who owes you can spare you the standing cost of a lateral move —
      // any banked favour counts (favours are one currency; kind records who owes you)
      const reshuffleFavour = (state.player.favours ?? [])[0];
      if (forced) {
        const forcedChoices = [{ label: 'Accept the move' }];
        if (reshuffleFavour) {
          forcedChoices.push({
            label: `Call in ${characterName(state, reshuffleFavour.characterId)}'s favour — keep your post`,
          });
        }
        forcedChoices.push({ label: 'Resign instead' });
        return {
          cardId: `forced_offer_${state.day}`,
          kind: 'reshuffleOffer',
          title: 'Reshuffled',
          body: `${office} is blunt this time: you are being moved to ${title} — same rank, new brief — and it is not a request. Take it, or resign from ${playerInGovernment(state) ? 'the government' : 'the front bench'} altogether.` + deputyLine,
          choices: forcedChoices,
          payload: {
            officeId, advance: rng.int(7, 14), keepDeputy, forced: true,
            ...(equalities ? { equalities: true } : {}),
            ...(reshuffleFavour ? { favourKind: reshuffleFavour.kind } : {}),
          },
        };
      }
      const fromPledge = ev.payload?.fromPledge === true;
      const unityOffer = ev.payload?.unityOffer === true;
      const victor = characterName(state, ev.payload?.fromCharacterId as string);
      return {
        cardId: `forced_offer_${state.day}`,
        kind: 'reshuffleOffer',
        title: unityOffer ? 'The olive branch' : fromPledge ? 'A promise kept' : sideways ? 'A sideways glance' : 'The call',
        body: (unityOffer
          ? `The contest is lost — but ${victor}, the victor, wants you in the tent, not sniping from outside it. They offer you ${title}: a great office, and a very public burying of the hatchet. Serve under the person who beat you, or keep your independence on the back benches?`
          : fromPledge
            ? `${office} calls, and the new leader is as good as their word: the job you were promised during the contest is yours — ${title}. Debts, it turns out, run both ways in this party.`
            : sideways
              ? `${office} rings with an unusual offer: same rank, new brief — ${title}. A fresh start, a fresh department to master, and a quiet test of your flexibility.`
              : `Your phone buzzes. It's ${from}. They want you as ${title}. The whips are waiting on your answer.`) + deputyLine,
        choices: unityOffer
          ? [{ label: 'Accept — serve in the new government' }, { label: 'Decline — the king over the water' }]
          : [{ label: 'Accept the job' }, { label: 'Politely decline' }],
        payload: { officeId, advance: rng.int(7, 14), keepDeputy, ...(unityOffer ? { unityOffer: true } : {}), ...(equalities ? { equalities: true } : {}) },
      };
    }
    case 'dismissal': {
      // any banked favour can buy a stay of execution — one quiet word and your name
      // comes off the list, this once (favours are one currency; kind records who owes you)
      const dismissalFavour = (state.player.favours ?? [])[0];
      const dismissalChoices = [{ label: 'Go quietly and loyally' }];
      if (dismissalFavour) {
        dismissalChoices.push({
          label: `Call in ${characterName(state, dismissalFavour.characterId)}'s favour — keep the post`,
        });
      }
      dismissalChoices.push({ label: 'Make your displeasure known' });
      return {
        cardId: `forced_dismissal_${state.day}`,
        kind: 'dismissal',
        title: 'The reshuffle',
        body: `The call comes early. "Thank you for your service," the voice says, "but the ${playerInGovernment(state) ? 'Prime Minister' : 'Leader'} is making changes." You are out.`,
        choices: dismissalChoices,
        payload: {
          advance: rng.int(7, 14),
          ...(dismissalFavour ? { favourKind: dismissalFavour.kind } : {}),
        },
      };
    }
    case 'resignPrompt': {
      const reason = ev.payload?.reason as string;
      if (reason === 'electionDefeat') {
        return {
          cardId: `forced_resign_${state.day}`,
          kind: 'resignPrompt',
          title: 'After the defeat',
          body: ev.payload?.refused === true
            ? `You asked ${chamberOf(state.arena).place} for the job and ${chamberOf(state.arena).place} said no. ${(ev.payload.seatsGained as number) > 0 ? 'There are more of you than there were, which your allies are saying loudly and everybody else is not.' : 'There are no more of you than there were.'} The cameras are outside your door asking the same question: will you resign the leadership?`
            : 'The exit poll was right. The party has lost, and the cameras are outside your door asking the same question: will you resign the leadership?',
          choices: [
            { label: 'Resign with dignity' },
            {
              label: 'Fight on as leader',
              ...(usesLetters(state) ? { sublabel: `your ${votedOnByMps(state) ? chamberOf(state.arena).members : 'members'} will want a vote on it` } : {}),
            },
          ],
          payload: { ...ev.payload, reason, advance: rng.int(7, 14) },
        };
      }
      if (reason === 'pledgeHonoured') {
        return {
          cardId: `forced_resign_${state.day}`,
          kind: 'resignPrompt',
          title: 'The day you promised',
          body: 'The date you named has arrived. The party has held its peace on the understanding that today you go. You could honour the pledge and leave with your reputation — or tear it up and try to cling on.',
          choices: [{ label: 'Stand down, as promised' }, { label: 'Break the pledge and fight on' }],
          payload: { reason, advance: rng.int(7, 14) },
        };
      }
      if (reason === 'scandal') {
        return {
          cardId: `forced_resign_${state.day}`,
          kind: 'resignPrompt',
          title: 'The reckoning',
          body: 'You have accepted the charge in public; now comes the act itself. The honourable thing is to lay down your office cleanly and let the story end — or you can defy the lot of them and cling on, daring the leadership to wield the knife.',
          choices: [{ label: 'Resign your office' }, { label: 'Cling on anyway' }],
          payload: { reason: 'scandal', advance: rng.int(7, 14) },
        };
      }
      return {
        cardId: `forced_resign_${state.day}`,
        kind: 'resignPrompt',
        title: 'A matter of principle',
        body: 'You cannot defend this policy. Your conscience, your inbox and your mentor all say the same thing. Resigning would cost you the job — and earn you something harder to buy.',
        choices: [{ label: 'Resign from the frontbench' }, { label: 'Swallow it and stay' }],
        payload: { reason: 'principle', advance: rng.int(7, 14) },
      };
    }
    case 'lostSeat':
      return {
        cardId: `forced_lostseat_${state.day}`,
        kind: 'lostSeat',
        title: 'The count',
        body: ev.payload?.neverHeld === true
          ? neverHeldProse(ev.payload?.partyWon === true).body
          : 'The returning officer reads the numbers and the room goes quiet. You have lost your seat. Outside, a journalist asks what you will do now.',
        choices: [{ label: ev.payload?.neverHeld === true ? 'Vow to fight on' : 'Vow to win it back' }, { label: 'Retire from politics' }],
        payload: { ...ev.payload, advance: rng.int(14, 30) },
      };
    case 'leadershipStand': {
      const candidateIds = (ev.payload?.candidateIds as string[]) ?? [];
      const shape = (ev.payload?.shape as ContestState['shape']) ?? 'standard';
      const names = candidateIds.map((id) => withWing(state, id));
      const field = names.length >= 2
        ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} have already declared`
        : names.length === 1
          ? `${names[0]} has already declared`
          : 'Several heavyweights are circling';
      // the number of candidates sets the shape of the fight — spelt out so the player
      // knows whether they face a straight duel or a long war of attrition
      const scale = shape === 'twoHorse'
        ? ' This one is a straight two-way fight — no ballots to survive, just you, them, and the membership.'
        : candidateIds.length >= 5
          ? ' A crowded field: it will take the MPs several brutal ballots to whittle it down to two.'
          : candidateIds.length === 4
            ? ' A four-way race — a couple of ballots of attrition before the members get their say.'
            : ' A tight field — one ballot of MPs, then it is down to the membership.';
      // if anyone owes you, you can cash that in to shore up your launch — any banked
      // favour counts (favours are one currency; kind records who owes you)
      const favour = (state.player.favours ?? [])[0];
      const choices = [{ label: 'Stand for leader' }];
      if (favour) {
        choices.push({
          label: `Call in ${characterName(state, favour.characterId)}'s favour — and stand`,
        });
      }
      choices.push({ label: 'Sit this one out' });
      return {
        cardId: `forced_stand_${state.day}`,
        kind: 'leadershipStand',
        title: 'The leadership is vacant',
        body: `${partyNameIn(state.player.partyId, state.arena)} needs a new leader. ${field}, and the tea room is a hive of arithmetic.${scale} More than one colleague has glanced your way. Nomination papers close on Friday.`,
        choices,
        payload: { candidateIds, shape, advance: rng.int(7, 14), ...(favour ? { favourKind: favour.kind } : {}) },
      };
    }
    case 'leadershipBallot': {
      const tallies = (ev.payload?.tallies as Record<string, number>) ?? {};
      const round = (ev.payload?.round as number) ?? 1;
      const finalRound = !!ev.payload?.finalRound;
      const justElim = (ev.payload?.justEliminated as { name: string; swungTo: string }[]) ?? [];
      const pass = { ...ev.payload, advance: rng.int(8, 14) };

      // a sorted "vote tally" readout of the surviving field, the player marked as "You".
      // counts are scaled so the whole field sums to the party's actual seats.
      const counts = seatProportionalTallies(tallies, state.seats[state.player.partyId] ?? 0);
      const ranked = Object.entries(tallies)
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => ({ id, v: counts[id] ?? 0, name: id === 'player' ? 'You' : characterName(state, id) }));
      const readout = ranked.map((r) => `${withWing(state, r.id, r.name)} ${r.v}`).join(' · ');
      const elimLine = justElim.length
        ? `${justElim.map((e) => `${e.name} falls, their backers swinging to ${e.swungTo}`).join('; ')}. `
        : '';

      if (finalRound) {
        const finalistName = characterName(state, ev.payload?.finalistId as string);
        const finalistAndWing = withWing(state, ev.payload?.finalistId as string);
        const arc = contestArc(state);
        // a comeback final reads differently from a maiden one — the player carries
        // the scar tissue of a prior defeat into the hall
        const finalSetup = arc === 'comeback'
          ? `${elimLine}You have been here before, and lost. Now it is you and ${finalistAndWing} — except this time the parliamentary party put you through, and the membership has the final word.`
          : `${elimLine}It is down to you and ${finalistAndWing}, and now the whole party membership decides — this is won in the country, not the tea room.`;
        return {
          cardId: `forced_ballot_final_${state.day}`, kind: 'leadershipBallot',
          title: `Members' ballot — you vs ${finalistName}`,
          body: `${finalSetup} The count is tonight. One last argument to the members before the result — what note do you end on?`,
          choices: [
            { label: 'A barnstorming, emotional rally' },
            { label: 'Sober, detailed, prime-ministerial' },
            { label: 'Quietly promise jobs to waverers' },
          ],
          payload: pass,
        };
      }

      const myRank = ranked.findIndex((r) => r.id === 'player') + 1;
      const frontrunner = ranked.find((r) => r.id !== 'player')?.name ?? 'the frontrunner';
      const pos = contestPosition(myRank, ranked.length);
      // momentum: is the player's MP tally up on last round? (seeded into the payload)
      const prevTally = (ev.payload?.prevPlayerTally as number | undefined);
      const climbing = prevTally !== undefined && (tallies.player ?? 0) > prevTally + 0.5;
      const salt = contestSalt(state);
      const opener = ballotOpener(round, pos, climbing, elimLine, salt);
      const labels = ballotChoiceLabels(round, frontrunner, salt);
      // place line varies with where the player actually sits — not always "Nth of M"
      const placeLine = pos === 'leading'
        ? `You top the ballot of ${ranked.length}`
        : pos === 'chasing'
          ? `You are second of ${ranked.length}, snapping at ${frontrunner}`
          : `You sit ${ordinal(myRank)} of ${ranked.length}; ${frontrunner} leads`;
      // the betting markets' read on the whole contest — deterministic, no rng draw
      const rivalIds = ranked.filter((r) => r.id !== 'player').map((r) => r.id);
      const odds = impliedOddsLine(leadershipContestScore(state, rivalIds).winChance);
      // situational tactical plays (vote-lending / withdraw-deal / stop-X) append AFTER
      // the three base choices, so the base indices the balance tests use never move
      const plays = situationalPlays(state, contestFrom(state, ev.payload));
      return {
        cardId: `forced_ballot${round}_${state.day}`, kind: 'leadershipBallot',
        title: `Ballot ${round}`,
        body: `${opener}MPs declare — ${readout}. ${placeLine}. ${odds} What is your move this round?`,
        choices: [
          { label: labels[0] },
          { label: labels[1] },
          { label: labels[2] },
          ...plays.map((p) => ({ label: p.label, sublabel: p.sublabel })),
        ],
        payload: { ...pass, situational: plays.map((p) => p.key) },
      };
    }
    case 'leadershipBacking': {
      const survivors = (ev.payload?.survivors as string[]) ?? [];
      const strengths = (ev.payload?.strengths as Record<string, number>) ?? {};
      const round = (ev.payload?.round as number) ?? 1;
      // offer EVERY surviving contender to back, strongest first (cap generously)
      const backable = [...survivors]
        .sort((a, b) => (strengths[b] ?? 0) - (strengths[a] ?? 0))
        .slice(0, 8);
      const names = backable.map((id) => withWing(state, id));
      const field = names.length > 1
        ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
        : names[0] ?? 'the survivors';
      const body = round === 1
        ? `You are not in the running, but a leadership contest is a market in loyalty. ${field} are in the field. Whom do you get behind?`
        : `The field narrows to ${field}. A leader will emerge within days. Where do you throw your weight now?`;
      // each candidate's current position, so the player can tell the (procedurally
      // named) contenders apart when deciding whom to back
      const roleOf = (id: string): string | undefined => {
        const c = state.characters[id];
        if (!c) return undefined;
        const gov = state.government.governingParty, opp = state.government.oppositionParty;
        const minorName = c.partyId !== gov && c.partyId !== opp ? partyNameIn(c.partyId, state.arena) : undefined;
        return officeTitleFor(c.officeId, { inGovernment: c.partyId === gov, minorPartyName: minorName });
      };
      // MP backing for each contender, scaled so the field sums to the party's seats —
      // the player reads who is likely to win while still seeing each candidate's role
      const party = (ev.payload?.party as PartyId) ?? state.player.partyId;
      const counts = seatProportionalTallies(strengths, state.seats[party] ?? 0);
      return {
        cardId: `forced_backing_${round}_${state.day}`,
        kind: 'leadershipBacking',
        title: `Leadership contest — ballot ${round}`,
        body,
        choices: backable.map((id) => {
          const role = roleOf(id);
          const n = counts[id] ?? 0;
          const mps = `${n} MP${n === 1 ? '' : 's'}`;
          const wing = wingOfId(state, id);
          return {
            label: `Back ${characterName(state, id)}`,
            sublabel: [wing && WING_LABEL[wing], role, mps].filter(Boolean).join(' · '),
          };
        }),
        payload: { ...ev.payload, candidateIds: backable, advance: rng.int(7, 12) },
      };
    }
    case 'leadershipEpisode': {
      const contest = contestFrom(state, ev.payload);
      const beat = (ev.payload?.beat as string) ?? 'launch';
      const pass = { ...ev.payload, advance: rng.int(4, 9) };
      if (beat === 'launch') {
        return {
          cardId: `forced_launch_${state.day}`, kind: 'leadershipEpisode',
          title: 'The launch',
          body: `The cameras are waiting on the steps and the party — and the country — want to know what kind of leader you would be. You have one chance to define the pitch. What is your campaign about?`,
          choices: [
            { label: 'Continuity — a safe pair of hands', sublabel: 'reassures the parliamentary party' },
            { label: 'Change — sweep the cobwebs out', sublabel: 'excites the membership' },
            { label: 'Unity — heal the divisions', sublabel: 'a foot in both camps' },
          ],
          payload: pass,
        };
      }
      if (beat === 'debate') {
        const front = withWing(
          state,
          Object.entries(contest.mpTally).filter(([id]) => id !== 'player').sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
        );
        const laneLine = contest.lane === 'change'
          ? 'You are the change candidate, and a debate is your natural stage. '
          : contest.lane === 'continuity'
            ? 'Steady is your brand; a debate is all downside for the front-runner’s stalking-horse. '
            : '';
        return {
          cardId: `forced_debate_${state.day}`, kind: 'leadershipEpisode',
          title: 'The television debate',
          body: `${laneLine}The candidates line up under the studio lights against ${front} and the rest. Millions are watching, and one moment — a breakout or a blunder — can define the whole contest. How do you play it?`,
          choices: [
            { label: 'Go on the attack', sublabel: 'high risk, high reward' },
            { label: 'Stay statesmanlike and above it', sublabel: 'safe, small gain' },
            { label: 'Land a rehearsed, viral zinger', sublabel: 'medium risk' },
          ],
          payload: pass,
        };
      }
      if (beat === 'endorsementBid') {
        const fallenName = (ev.payload?.fallenName as string) ?? 'the fallen candidate';
        const front = characterName(
          state,
          Object.entries(contest.mpTally).filter(([id]) => id !== 'player').sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
        );
        return {
          cardId: `forced_endorse_${state.day}`, kind: 'leadershipEpisode',
          title: 'The kingmaker\'s price',
          body: `${withWing(state, ev.payload?.fallenId as string | undefined, fallenName)} is out, and their bloc of MPs is the richest prize left in the contest. ${front} is already on the phone to them — but so can you be, if you are willing to promise ${fallenName} a seat at the very top table. What do you offer for their endorsement?`,
          choices: [
            { label: 'Promise them the Exchequer', sublabel: 'a great office — and a great debt' },
            { label: 'Promise them the Foreign Office', sublabel: 'a serious job, a serious pledge' },
            { label: `Make no promises — let ${front} have them`, sublabel: 'keep your hands free' },
          ],
          payload: pass,
        };
      }
      // ---- the members' campaign arc: hustings → head-to-head → final week ----
      const finalistName = withWing(state, contest.finalistId ?? '');
      if (beat === 'alsoRans') {
        // unique to a two-horse duel: the figures who never made the ballot line up
        // behind one of you, and their people are worth courting
        return {
          cardId: `forced_alsorans_${state.day}`, kind: 'leadershipEpisode',
          title: 'The also-rans line up',
          body: `A straight fight, you and ${finalistName} — and no one else on the ballot. But the party's other big names, the ones who looked and decided not to run, still have followings worth having. As they weigh whom to endorse, how do you court them?`,
          choices: [
            { label: 'Woo the party grandees', sublabel: 'the establishment brings its blocs' },
            { label: 'Rally the grassroots factions', sublabel: 'the activists bring the noise' },
            { label: 'Stay above the horse-trading', sublabel: 'look like the unifier, win no favours' },
          ],
          payload: pass,
        };
      }
      if (beat === 'hustings') {
        return {
          cardId: `forced_hustings_${state.day}`, kind: 'leadershipEpisode',
          title: 'The hustings tour',
          body: `It is you and ${finalistName} now, criss-crossing the country in draughty halls to win the members one region at a time. Six weeks, forty hustings, endless warm white wine. How do you spend the tour?`,
          choices: [
            { label: 'Tour relentlessly — every hall, every hand', sublabel: 'grind out the grassroots' },
            { label: 'Target the big membership heartlands', sublabel: 'efficient, where the votes are' },
            { label: 'Play it safe and protect your lead', sublabel: 'low risk, low reward' },
          ],
          payload: pass,
        };
      }
      if (beat === 'moment') {
        const moment = momentOf(ev.payload);
        return {
          cardId: `forced_moment_${state.day}`, kind: 'leadershipEpisode',
          title: moment.title,
          body: moment.body.replace(/\{rival\}/g, characterName(state, contest.finalistId)),
          choices: moment.choices.map(({ label, sublabel }) => ({ label, sublabel })),
          payload: pass,
        };
      }
      if (beat === 'headToHead') {
        return {
          cardId: `forced_h2h_${state.day}`, kind: 'leadershipEpisode',
          title: 'The head-to-head',
          body: `The set-piece of the whole contest: you and ${finalistName}, one stage, no one else to hide behind. The members are watching, and many have not yet voted. Everything you have built comes down to ninety minutes. How do you fight it?`,
          choices: [
            { label: 'Take the fight to them', sublabel: 'a knockout — or a backfire' },
            { label: 'Rise above and look like the leader', sublabel: 'steady, statesmanlike' },
            { label: 'Speak past them, straight to the members', sublabel: 'court the hall directly' },
          ],
          payload: pass,
        };
      }
      if (beat === 'finalWeek') {
        return {
          cardId: `forced_finalweek_${state.day}`, kind: 'leadershipEpisode',
          title: 'The final week',
          body: `The ballots are out and the first postal votes are already coming back — from here, most minds are made up. A last week to close it out against ${finalistName}. What is your final move?`,
          choices: [
            { label: 'A barnstorming closing rally', sublabel: 'end on a high, high variance' },
            { label: 'A sober, prime-ministerial closing pitch', sublabel: 'reassure the last waverers' },
            { label: 'Get out the vote — chase every ballot', sublabel: 'grind, dependable' },
          ],
          payload: pass,
        };
      }
      // scrutiny — the press digs through the player's actual record
      const angles = scrutinyAngles(state);
      const dossier = angles.length
        ? `They have a dossier: ${angles.slice(0, 3).map((a) => a.line).join(', ')}.`
        : 'They rake over your record and find little to grip — but a hostile press never comes back empty-handed, and the question of what you actually stand for hangs in the air.';
      return {
        cardId: `forced_scrutiny_${state.day}`, kind: 'leadershipEpisode',
        title: 'The scrutiny',
        body: `The contest turns nasty. The papers, and your rivals' outriders, start going through your career line by line. ${dossier} The story runs all week. How do you handle it?`,
        choices: [
          { label: 'Own it — contrition and a clean line', sublabel: 'limits the damage, costs nothing but pride' },
          { label: 'Brazen it out — give them nothing', sublabel: 'defiant; the members either love it or don’t' },
          { label: 'Turn your fire on the press', sublabel: 'a gamble — rally the base or look rattled' },
        ],
        payload: pass,
      };
    }
    case 'leadershipNomination': {
      const mode = (ev.payload?.mode as string) ?? 'squeeze';
      const pass = { ...ev.payload, advance: rng.int(5, 10) };
      if (mode === 'squeeze') {
        const favour = (state.player.favours ?? [])[0];
        const choices = [
          { label: 'Move fast — lock up the nominations', sublabel: 'a coronation, but never truly tested' },
        ];
        if (favour) {
          choices.push({
            label: `Call in ${characterName(state, favour.characterId)}'s favour to clear the field`,
            sublabel: 'spend a banked favour for a clean coronation',
          });
        }
        choices.push({ label: 'Let them stand — win the mandate properly', sublabel: 'a real contest earns real authority' });
        return {
          cardId: `forced_nom_squeeze_${state.day}`, kind: 'leadershipNomination',
          title: 'The heir apparent',
          body: `The party has all but handed it to you — the big names are falling in behind, and the whips are counting your nominations, not anyone else's. Only ${withWing(state, ev.payload?.challengerId as string)} is still gathering signatures. You have a narrow window to close the whole thing down before it starts. Do you?`,
          choices,
          payload: { ...pass, ...(favour ? { favourKind: favour.kind } : {}) },
        };
      }
      if (mode === 'short') {
        const have = ev.payload?.have as number, need = ev.payload?.need as number;
        const members = chamberOf(state.arena).members;
        const { favour, broker } = nominationPlays(state, ev.payload);
        const choices: { label: string; sublabel?: string }[] = [];
        if (favour) {
          choices.push({
            label: `Call in ${characterName(state, favour.characterId)}'s favour`,
            sublabel: 'a banked debt, spent on signatures',
          });
        }
        if (broker) {
          choices.push({
            label: `Promise ${characterName(state, broker.id)} a job`,
            sublabel: `${officeTitle(broker.officeId, playerInGovernment(state))}, if you win, for their friends' names now`,
          });
        }
        choices.push({ label: 'Withdraw before you are counted out', sublabel: 'a small embarrassment, not a large one' });
        return {
          cardId: `forced_nom_short_${have}_${state.day}`, kind: 'leadershipNomination',
          title: 'Short of names',
          body: `The rules ask for the names of ${need} ${members} before you can go on the ballot. You have ${have}. Nominations close on Friday, and everyone who has not signed has started walking the long way round the building.`,
          choices,
          payload: { ...pass, plays: [...(favour ? ['favour'] : []), ...(broker ? ['promise'] : [])] },
        };
      }
      // scramble — an NPC heir is locking it up; the player fights for a place
      const heir = characterName(state, ev.payload?.heirId as string);
      return {
        cardId: `forced_nom_scramble_${state.day}`, kind: 'leadershipNomination',
        title: 'Locked out?',
        body: `${withWing(state, ev.payload?.heirId as string)} has moved with ruthless speed: the Cabinet heavyweights, the whips and the money are already lined up, and the nominations are closing. You are short of the numbers to get onto the ballot at all. What do you do?`,
        choices: [
          { label: 'Fight for the nominations you need', sublabel: 'an uphill battle onto the ballot' },
          { label: `Endorse ${heir} early — bank the goodwill`, sublabel: 'a friend in the new leader' },
          { label: 'Stand aside and keep your powder dry', sublabel: 'live to fight another day' },
        ],
        payload: pass,
      };
    }
    case 'pmReshuffle': {
      const side = playerInGovernment(state) ? 'cabinet' : 'shadowCabinet';
      // seats just filled to honour a contest debt are protected from this reshuffle
      const honoured = (ev.payload?.honouredOffices as OfficeId[] | undefined) ?? [];
      const posts = state.government[side].filter((p) =>
        p.characterId !== 'player' && state.characters[p.characterId]?.partyId === state.player.partyId
        && !honoured.includes(p.officeId));
      const members = posts
        .map((p) => state.characters[p.characterId])
        .filter((c): c is Character => Boolean(c));
      const weakest = [...members].sort((a, b) => a.competence - b.competence)[0];
      // the ambitious colleague loitering in the corridor is the strongest of the
      // pack (the one with designs on your job); fall back gracefully if the
      // cabinet is empty so the body never ships a raw token to the player.
      const rivalName =
        [...members].sort((a, b) => b.competence - a.competence)[0]?.name ?? 'a hungry-looking junior minister';
      // debts made to win the leadership come due at the first reshuffle
      const madePledges = (state.player.promises ?? []).filter(
        (p) => p.direction === 'made' && state.characters[p.characterId]?.active
      );
      const baseChoices: { label: string; sublabel?: string }[] = [
        { label: 'Promote your loyalists' },
        { label: 'Big tent — bring in your critics' },
        { label: weakest ? `Sack ${weakest.name} and refresh` : 'Refresh the weakest performers' },
      ];
      // the leadership finalist you just beat can be brought into the tent (unity) —
      // the classic post-contest olive branch
      const defeatedId = state.player.flags._defeatedFinalistId as string | undefined;
      const defeated = defeatedId ? state.characters[defeatedId] : undefined;
      if (defeated?.active) {
        baseChoices.push({ label: `Bring ${defeated.name} into the tent`, sublabel: 'unity — a great office for the one you beat' });
      }
      // With debts outstanding the reshuffle runs in two steps: settle the IOUs first,
      // then remake the rest of the bench. They are separate decisions — honouring your
      // word shouldn't cost you the choice of how to shape the team.
      const pledgesSettled = ev.payload?.pledgesSettled === true;
      if (madePledges.length > 0 && !pledgesSettled) {
        const debts = madePledges.slice(0, 3)
          .map((p) => `${characterName(state, p.characterId)} (${officeTitle(p.officeId, playerInGovernment(state))})`).join(', ');
        return {
          cardId: `forced_pmreshuffle_debts_${state.day}`,
          kind: 'pmReshuffle',
          title: 'Reshuffle day — the debts come due',
          body: `You did not get here for nothing. There are debts to settle from the contest — you promised jobs to ${debts} — and the corridor outside knows it. Honour the deals and hand out the offices you pledged, or tear up the IOUs? Settle that first; the rest of the bench comes after. Politics remembers either way.`,
          choices: [
            { label: 'Honour your debts — pay what you promised', sublabel: 'loyalty banked; a bench you did not fully choose' },
            { label: 'Break them — your bench, your rules', sublabel: 'freedom now; enemies who never forget' },
          ],
          // a short beat: the two cards read as one reshuffle day, not two events.
          // (No weakestId — this card only settles debts; the tilt is the next card's job.)
          payload: { advance: rng.int(1, 3), pledgeStep: true },
        };
      }
      return {
        cardId: `forced_pmreshuffle_${state.day}`,
        kind: 'pmReshuffle',
        title: 'Reshuffle day',
        body: `The corridor outside your office contains, at various distances, hope, dread, and ${rivalName} pretending to read their phone. The ${playerInGovernment(state) ? 'cabinet' : 'shadow cabinet'} is yours to remake — whose career do you make today, and whose do you end?`,
        choices: baseChoices,
        // carry the debt-paid seats through to the resolve, or this reshuffle could
        // sack the very minister the player was just told they had paid
        payload: { weakestId: weakest?.id, advance: rng.int(7, 14), honouredOffices: honoured },
      };
    }
    case 'playerReshuffle': {
      const inGov = playerInGovernment(state);
      const side = inGov ? 'cabinet' : 'shadowCabinet';
      const benchName = inGov ? 'cabinet' : 'shadow cabinet';
      // the weakest own-party department, to name in the targeted option
      const deptPosts = state.government[side].filter((p) =>
        p.characterId !== 'player'
        && OFFICES[p.officeId]?.department
        && state.characters[p.characterId]?.partyId === state.player.partyId);
      const weakestDept = [...deptPosts]
        .sort((a, b) => (state.characters[a.characterId]?.competence ?? 100) - (state.characters[b.characterId]?.competence ?? 100))[0];
      const weakDeptName = weakestDept && OFFICES[weakestDept.officeId]?.department
        ? departmentInfo(OFFICES[weakestDept.officeId].department!).casual
        : undefined;
      const strength = Math.round(cabinetStrength(state));
      const loyalty = Math.round(cabinetLoyalty(state));
      const mood = loyalty < -10 ? 'restive and briefing against you'
        : loyalty > 25 ? 'loyal, and watching to see who you reward'
        : 'watchful';
      const choices: { label: string; sublabel?: string }[] = [
        { label: 'Reward loyalty — promote your allies', sublabel: 'a broad reshuffle; loyal hands over brilliant ones' },
        { label: 'Promote on merit — field your ablest team', sublabel: 'a broad reshuffle; talent over friendship' },
        { label: 'Balance the party — bring in every wing', sublabel: 'a wide, steadying reshuffle' },
      ];
      if (weakDeptName) {
        choices.push({ label: `Shore up ${titleCase(weakDeptName)}`, sublabel: 'a focused change, not a purge' });
      }
      choices.push({ label: 'Hold off — not today', sublabel: 'keep your powder dry' });
      return {
        cardId: `forced_playerreshuffle_${state.day}`,
        kind: 'playerReshuffle',
        title: 'Plan a reshuffle',
        body: `The ${benchName} is yours to remake. Your team averages ${strength} for competence and looks ${mood}. A broad reshuffle would move around half the bench — promoting your best into the top jobs, shuffling briefs, and dropping the dead weight — a show of authority that spends political capital and unsettles the ones you pass over. How do you want to wield the knife?`,
        choices,
        payload: { hasTargetDept: !!weakDeptName, advance: rng.int(5, 12) },
      };
    }
    case 'governmentFormation': {
      const fate = (ev.payload?.fate as FormationFate) ?? 'retained';
      const targetOffice = ev.payload?.officeId as OfficeId | undefined;
      const leaderId = ev.payload?.leaderId as string | undefined;
      const inGov = playerInGovernmentBloc(state);
      const leaderName = leaderId ? characterName(state, leaderId) : (playerInGovernment(state) ? 'The new Prime Minister' : 'The new leader');
      const leaderTitle = playerInGovernment(state) ? 'Prime Minister' : inGov ? 'leader' : 'Leader of the Opposition';
      const teamWord = inGov ? 'government' : 'shadow cabinet';
      const curTitle = state.player.officeId ? officeTitle(state.player.officeId, inGov) : 'your post';
      const newTitle = targetOffice ? officeTitle(targetOffice, inGov) : '';
      const wasCabinet = !!state.player.officeId && (OFFICES[state.player.officeId]?.tier ?? 0) >= 4;
      const card = (title: string, body: string, choices: { label: string; sublabel?: string }[]): DrawnCard => ({
        cardId: `forced_govformation_${state.day}`, kind: 'governmentFormation',
        title, body, choices, payload: { ...(ev.payload ?? {}), advance: rng.int(5, 12) },
      });
      if (fate === 'sacked') {
        return card(
          `${leaderName} lets you go`,
          `${leaderName} is forming a ${teamWord}, and you are not in it. The call comes early — a short, careful conversation — and then ${wasCabinet ? 'the red box is gone' : 'the job is gone'}. After ${curTitle}, you are out. How you leave is up to you.`,
          [{ label: 'Leave with grace', sublabel: 'the loyal soldier; a debt the new leader may remember' },
           { label: 'Go out fighting', sublabel: 'a parting shot the papers will love' }]
        );
      }
      if (fate === 'retained') {
        return card(
          `${leaderName} keeps you on`,
          `The new ${leaderTitle} is assembling a ${teamWord} — and, to relief or surprise, there is a place in it for you. ${leaderName} wants you to stay on as ${curTitle}. Serve the new regime, or make a point of going?`,
          [{ label: 'Serve on' },
           { label: 'Resign in protest' }]
        );
      }
      if (fate === 'moved' || fate === 'promoted') {
        const promoted = fate === 'promoted';
        return card(
          promoted ? `${leaderName} promotes you` : `${leaderName} moves you`,
          `${leaderName}'s new ${teamWord} takes shape, and there is a job in it for you — ${promoted ? 'a step up' : 'a fresh brief'}: ${newTitle}, in place of ${curTitle}. Take it, or refuse and take your chances on the back benches?`,
          [{ label: promoted ? 'Accept the promotion' : 'Accept the move', sublabel: `become ${newTitle}` },
           { label: 'Refuse — back to the benches', sublabel: 'no thank you' }]
        );
      }
      // broughtIn
      return card(
        `${leaderName} wants you in`,
        `${leaderName} is building a ${teamWord}, and the call you did not quite expect comes anyway: they want you in it, as ${newTitle}. The back benches, or the front?`,
        [{ label: inGov ? 'Accept — join the government' : 'Accept — join the front bench', sublabel: `become ${newTitle}` },
         { label: 'Decline — stay on the benches', sublabel: 'bide your time' }]
      );
    }
    case 'pmPressure': {
      if (usesLetters(state)) return partyVoteCard(state, rng, ev);
      const severe = ev.payload?.severe === true;
      return {
        cardId: `forced_pmpressure_${state.day}`,
        kind: 'pmPressure',
        title: severe ? 'A vote of no confidence' : 'Your authority is questioned',
        body: severe
          ? 'It has come to this. Enough of your own MPs have put in letters to force a confidence vote, and the men and women in grey suits have been to see you. Tonight the parliamentary party decides whether you go on — and the numbers are genuinely too close to call.'
          : 'The mood has soured. The backbenches are restive, the papers scent blood, and a delegation of the awkward squad wants "a frank conversation". Your grip on the party needs reasserting, and quickly.',
        choices: [
          { label: 'Face down the rebels head-on' },
          { label: 'Reshuffle to reassert your grip' },
          { label: 'Offer concessions to buy peace' },
        ],
        payload: { severe, advance: rng.int(7, 14) },
      };
    }
    case 'resignPledge':
      return {
        cardId: `forced_pledge_${state.day}`,
        kind: 'resignPledge',
        title: 'The men in grey suits',
        body: 'A delegation of the party\'s most senior figures files into your office and shuts the door. They are not quite threatening you. They simply want a timetable: name a date to go, they suggest, and the knives go back in the drawer. For now.',
        choices: [
          { label: 'Pledge to stand down within the year' },
          { label: 'Refuse — I am going nowhere' },
          { label: 'Resign now, with dignity' },
        ],
        payload: { advance: rng.int(7, 14) },
      };
    case 'confidenceVote': {
      const broken = ev.payload?.broken === true;
      const fixed = chamberOf(state.arena).fixedTerm;
      return {
        cardId: `forced_confidence_${state.day}`,
        kind: 'confidenceVote',
        title: 'A motion of no confidence',
        body: broken
          ? 'You broke your word, and the party has not forgiven it. The opposition tables a motion of no confidence and your own benches are ominously quiet. Tonight the House decides whether your government stands.'
          : fixed
            ? 'The opposition has tabled a motion of no confidence, and without a majority the arithmetic is brutal. Every vote must be whipped, every waverer found. Lose, and you fall — there is no dissolution here, only a new First Minister to be nominated within twenty-eight days, and it will not be you.'
            : 'The opposition has tabled a motion of no confidence, and without a majority the arithmetic is brutal. Every vote must be whipped, every waverer found. Lose, and the government falls — and the country votes.',
        choices: [
          { label: 'Whip every loyalist mercilessly' },
          { label: 'Buy off the waverers with concessions' },
          { label: fixed ? 'Dare them — stake your own position on it' : 'Dare them — tie it to a dissolution' },
        ],
        payload: { broken, advance: rng.int(7, 14) },
      };
    }
    case 'partyCoup': {
      if (usesLetters(state)) return partyVoteCard(state, rng, ev);
      const broken = ev.payload?.broken === true;
      return {
        cardId: `forced_coup_${state.day}`,
        kind: 'partyCoup',
        title: 'The heave',
        body: broken
          ? 'Your broken promise hangs over everything. The plotters no longer bother to hide; they have the names, the numbers and the nerve. A formal leadership challenge is lodged.'
          : 'It has been coming for weeks. A bloc of your own MPs has organised, the letters are in, and a stalking-horse challenger has emerged. To survive you must out-organise the organised.',
        choices: [
          { label: 'Face down the plotters' },
          { label: 'Reshuffle the team to reassert grip' },
          { label: 'Concede a policy review to the rebels' },
        ],
        payload: { broken, advance: rng.int(7, 14) },
      };
    }
    case 'coalitionTalks': {
      // every compatible partner the player can choose from (largest first); older
      // saves may still carry a single partnerId
      const partners = (ev.payload?.partners as PartyId[] | undefined)
        ?? (ev.payload?.partnerId ? [ev.payload.partnerId as PartyId] : []);
      const names = partners.map((p) => PARTIES[p].name);
      const balance = names.length === 0 ? 'no one will deal'
        : names.length === 1 ? `${names[0]} hold the balance`
          : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} could each hold the balance`;
      const choices = partners.map((p) => ({ label: `Form a full coalition with the ${PARTIES[p].shortName}` }));
      if (partners.length > 0) {
        choices.push({ label: `Confidence-and-supply with the ${PARTIES[partners[0]].shortName}` });
      }
      choices.push({ label: 'Govern alone as a minority' });
      return {
        cardId: `forced_coalitiontalks_${state.day}`,
        kind: 'coalitionTalks',
        title: 'A hung parliament',
        body: `Nobody has a majority. As leader of the largest party you have first go at forming a government, and ${balance} — at a price. Your options run from a formal coalition to going it alone and daring the House to stop you.`,
        choices,
        payload: { partners, advance: rng.int(7, 14) },
      };
    }
    case 'coalitionOffer': {
      const majorParty = ev.payload?.majorParty as PartyId | undefined;
      const majorName = majorParty ? PARTIES[majorParty].name : 'the largest party';
      const canCompete = ev.payload?.canCompete === true;
      const choices = [
        { label: 'Demand senior cabinet seats' },
        { label: 'A focused policy win and a junior post' },
        { label: 'Confidence-and-supply only' },
        { label: 'Stay out — pure opposition' },
      ];
      // when the result is close, the runner-up can refuse and try to govern instead
      if (canCompete) choices.push({ label: 'Refuse — try to form your own government' });
      return {
        cardId: `forced_coalitionoffer_${state.day}`,
        kind: 'coalitionOffer',
        title: 'Holding the balance',
        body: `The numbers are extraordinary: your party holds the balance of power. ${majorName} cannot govern without you, and their negotiators are already on the phone. How hard do you push?`,
        choices,
        payload: {
          majorParty, advance: rng.int(7, 14), canCompete,
          shortfall: ev.payload?.shortfall, partySeats: ev.payload?.partySeats,
          majorSeats: ev.payload?.majorSeats,
        },
      };
    }
    case 'pmHeave': {
      const pmName = state.characters[state.government.pmId]?.name ?? 'the Prime Minister';
      const frontbench = playerTier(state) >= 1;
      return {
        cardId: `forced_pmheave_${state.day}`,
        kind: 'pmHeave',
        title: 'The PM is wounded',
        body: `${pmName} is on the ropes — dire polls, worse headlines, and the corridors thick with plotting. Colleagues are quietly sounding you out. Do you move against your own leader?`,
        choices: frontbench
          ? [{ label: 'Resign and call for the PM to go' }, { label: 'Stay loyal — for now' }]
          : [{ label: 'Submit a letter of no confidence' }, { label: 'Keep your head down' }],
        payload: { advance: rng.int(7, 14) },
      };
    }
    case 'campaign': {
      const step = (ev.payload?.step as number) ?? 1;
      const isLeader = ev.payload?.leader === true;
      if (isLeader) {
        const defending = playerInGovernment(state);
        const stages: { title: string; body: string; choices: string[] }[] = [
          {
            title: 'The campaign grid',
            body: `Parliament is dissolved and this election is yours to win or lose — ${defending ? 'your record, your government, your name on the door' : 'your one shot at the door of Number 10'}. Your strategists want the shape of the whole campaign decided tonight. What is the grid?`,
            choices: ['A relentless message discipline', 'Big rallies and momentum', 'Rapid rebuttal — fight every story'],
          },
          {
            title: 'The manifesto launch',
            body: 'Launch day. The cameras are set and the manifesto goes to the printers tonight. What kind of offer are you putting to the country?',
            choices: ['A bold, transformative offer', 'Safety first — small targets, no hostages', "Steal the other side's best clothes", 'Bet it all on one giant uncosted pledge'],
          },
          {
            title: 'The TV debate',
            body: 'Tonight: the head-to-head debate, live, eight million watching. Your prep team offers three strategies and warns that campaigns have died on this stage.',
            choices: ['Attack from the first answer', 'Statesmanlike — rise above it', 'Land the rehearsed zinger', "Go personal — shred their character"],
          },
          {
            title: 'The wobble',
            body: 'Mid-campaign crisis: a candidate suspended over old posts, a costing that doesn\'t add up, and a poll showing the gap moving the wrong way. The morning press conference is in nine hours. The room looks at you.',
            choices: ['Own it — apologise and act fast', 'Brazen it out, change the subject', 'Counter-attack with opposition research', 'Blame the media and refuse to engage'],
          },
          {
            title: 'The battleground blitz',
            body: 'Ten days left. The bus can only be in one place at a time, and the spreadsheet people are fighting about where. Your call, leader.',
            choices: ['Shore up the heartlands', 'Raid their marginals', 'Gamble on the unlikely new coalition', 'Coast — the lead will hold itself'],
          },
          {
            title: 'The final broadcast',
            body: 'Election eve. One last party broadcast, one last message the country sleeps on before it votes. Everything you have done has led to this single piece of communication.',
            choices: ['Fear — the other lot will ruin everything', 'Hope — paint the better morning', 'Competence — boring, reliable, ready'],
          },
          {
            title: 'Get out the vote',
            body: 'Polling day. The campaign is over; now it is logistics and nerve. Where do you throw the final hours of activist energy?',
            choices: ['Knock every door in the marginals', 'A dawn-to-dusk media blitz', 'Trust the machine and project calm'],
          },
        ];
        const stage = stages[step - 1] ?? stages[0];
        return {
          cardId: `forced_leadercampaign_${step}_${state.day}`,
          kind: 'campaign',
          title: stage.title,
          body: stage.body,
          choices: stage.choices.map((label) => ({ label })),
          payload: { step, leader: true, advance: rng.int(7, 10) },
        };
      }
      const bodies = [
        'Parliament is dissolved and the battle bus is fuelled. Where do you spend the first week of the campaign?',
        'Mid-campaign. The national picture is volatile and your association chair is nervous. What is the focus?',
        'The final week. Everything aches and nobody is sleeping. One last push — where?',
      ];
      return {
        cardId: `forced_campaign_${step}_${state.day}`,
        kind: 'campaign',
        title: `The campaign — week ${step === 1 ? 'one' : step === 2 ? 'three' : 'six'}`,
        body: bodies[step - 1] ?? bodies[0],
        choices: [
          { label: 'Pound the streets at home' },
          { label: 'Tour the airwaves for the party' },
          { label: 'Quietly rest and fundraise' },
        ],
        payload: { step, advance: rng.int(12, 16) },
      };
    }
    case 'budget': {
      const step = (ev.payload?.step as number) ?? 1;
      const chancellor = state.player.officeId === 'sos_treasury' && !playerIsPM(state);
      const stages: { title: string; body: string; choices: string[] }[] = [
        {
          title: 'Budget day — the centrepiece',
          body: `The red box is yours${chancellor ? ', Chancellor' : ''}. There is a little headroom this year, and where you spend it will define the Budget — and you. What is the centrepiece?`,
          choices: ['Into the NHS and schools', 'Tax cuts for working people', 'Infrastructure and green jobs', 'Defence and security'],
        },
        {
          title: 'Paying for it',
          body: 'Every giveaway needs a source, and the watchdog will mark your homework live on the news. How do you fund it?',
          choices: ['Borrow against future growth', 'Tax the wealthy and big business', 'Find the savings elsewhere'],
        },
        {
          title: 'The despatch box',
          body: 'An hour at the despatch box, the House baying, the country half-listening over lunch. How do you deliver it?',
          choices: ['A barnstorming, political statement', 'Sober, total command of the detail'],
        },
      ];
      const stage = stages[step - 1] ?? stages[0];
      return {
        cardId: `forced_budget_${step}_${state.day}`,
        kind: 'budget',
        title: stage.title,
        body: stage.body,
        choices: stage.choices.map((label) => ({ label })),
        payload: { step, advance: rng.int(5, 9) },
      };
    }
    case 'pmqs': {
      const step = (ev.payload?.step as number) ?? 1;
      const oppId = playerInGovernment(state) ? state.government.loId : state.government.pmId;
      const oppName = characterName(state, oppId);
      const oppRole = playerInGovernment(state) ? 'the Leader of the Opposition' : 'the Prime Minister';
      if (step === 1) {
        return {
          cardId: `forced_pmqs1_${state.day}`,
          kind: 'pmqs',
          title: 'Prime Minister\'s Questions',
          body: `Noon on Wednesday. The benches are packed and ${oppName}, ${oppRole}, is on their feet across the despatch box. You have six questions and the whole country clipping the best ten seconds. What is your line of attack?`,
          choices: [
            { label: 'Hammer them on the economy' },
            { label: 'Make it about the NHS' },
            { label: 'Expose their party\'s splits' },
            { label: 'Spring a prepared trap' },
          ],
          payload: { step, advance: rng.int(3, 6) },
        };
      }
      return {
        cardId: `forced_pmqs2_${state.day}`,
        kind: 'pmqs',
        title: 'The comeback',
        body: `${oppName} hits back hard, and the House erupts. The next exchange decides who walks away with the win. How do you respond?`,
        choices: [
          { label: 'Rise above it — statesmanlike' },
          { label: 'Counterpunch, no mercy' },
          { label: 'Defuse it with a joke' },
        ],
        payload: { step, advance: rng.int(3, 6) },
      };
    }
    case 'conference': {
      const step = (ev.payload?.step as number) ?? 1;
      const stages: { title: string; body: string; choices: string[] }[] = [
        {
          title: 'Conference — the leader\'s speech',
          body: 'The hall is full, the autocue loaded, the cameras live. An hour to set the tone for the year. How do you pitch it?',
          choices: ['A unifying, one-nation note', 'A radical, agenda-setting speech', 'A combative attack on your opponents'],
        },
        {
          title: 'The big announcement',
          body: 'Every conference speech needs its headline — the line that leads the bulletins. What is yours?',
          choices: ['A bold new pledge', 'A careful, costed offer', 'A sharp dividing line'],
        },
        {
          title: 'The delivery',
          body: 'The peroration. The hall is on the edge of its seats and the whole speech turns on how you land these final minutes.',
          choices: ['Build to a rousing crescendo', 'Measured and prime-ministerial'],
        },
      ];
      const stage = stages[step - 1] ?? stages[0];
      return {
        cardId: `forced_conference_${step}_${state.day}`,
        kind: 'conference',
        title: stage.title,
        body: stage.body,
        choices: stage.choices.map((label) => ({ label })),
        payload: { step, advance: rng.int(5, 9) },
      };
    }
    case 'wilderness': {
      // a single decision that stands in for the whole spell out of Parliament:
      // jump the clock to the next general-election window (the scheduler queues the
      // campaign before it would draw another wilderness card), so the player isn't
      // re-prompted every few months. continueCore advances polling across the jump.
      const toElection = Math.max(150, (state.nextElectionBy - 60) - state.day + rng.int(1, 20));
      return {
        cardId: `forced_wilderness_${state.day}`,
        kind: 'wilderness',
        title: 'Life outside',
        body: 'Civilian life is quieter. The constituency association keeps you on as their candidate, and you will not see the inside of the Commons again until the country next goes to the polls. How do you spend the wilderness years?',
        choices: [
          { label: 'Keep your profile up locally' },
          { label: 'Earn money and lie low' },
        ],
        payload: { advance: toElection },
      };
    }
    case 'deputyPmOffer': {
      const arena = state.arena ?? 'uk';
      const chamber = chamberOf(arena);
      const pmName = state.characters[state.government.pmId]?.name ?? `the ${chamber.head}`;
      return {
        cardId: `forced_deputypm_${state.day}`,
        kind: 'deputyPmOffer',
        title: `${chamber.headOffice} calls`,
        body: arena === 'uk'
          ? `${pmName} wants to see you alone. The offer, when it comes, is the one every senior minister dreams of: to serve as the government's number two — Deputy Prime Minister and First Secretary, deputising at PMQs, chairing Cabinet in the PM's absence. It is a vote of total confidence. It also makes you the obvious successor, which not everyone will love.`
          : `${pmName} wants to see you alone. The offer, when it comes, is the one every Cabinet Secretary dreams of: to serve as Deputy First Minister — deputising at FMQs, chairing Cabinet in the First Minister's absence. It is a vote of total confidence. It also makes you the obvious successor, which not everyone will love.`,
        choices: [{ label: 'Accept — become the deputy' }, { label: 'Decline, with thanks' }],
        payload: { advance: rng.int(7, 14) },
      };
    }
    case 'deputyRemoval': {
      const pmName = state.characters[state.government.pmId]?.name ?? 'the Prime Minister';
      const dep = deputyPrefix(state.government.deputyTitle, state.arena ?? 'uk');
      const briefTitle = state.player.officeId ? OFFICES[state.player.officeId]?.title : undefined;
      // mostly a demotion to your own department; occasionally a clean-out of the cabinet
      const sacked = rng.chance(0.25);
      return {
        cardId: `forced_deputyremoval_${state.day}`,
        kind: 'deputyRemoval',
        title: 'Number 10 reshuffles its number two',
        body: sacked
          ? `${pmName} has decided to move you on. You are relieved of the post of ${dep} — and of the cabinet altogether. The car will not be coming tomorrow.`
          : `${pmName} has decided to refresh the top team. You lose the post of ${dep}, though you keep${briefTitle ? ` your department as ${briefTitle}` : ' your departmental brief'}. A demotion dressed up as continuity.`,
        choices: [{ label: 'Accept with grace' }, { label: 'Make your displeasure known' }],
        payload: { advance: rng.int(7, 14), sacked },
      };
    }
    case 'speakerContest': {
      const incumbent = !!state.player.flags._isSpeaker;
      // name a rival or two so it reads as a contested field, not a solo coronation.
      const rivalName = characterName(state, getRelationship(state, 'rival')?.characterId);
      const fieldLine = incumbent
        ? (rivalName
          ? `${rivalName} is letting it be known they fancy the Chair themselves, and a sitting Speaker has never been turned out lightly — but it has happened.`
          : 'A sitting Speaker has never been turned out lightly — but a contested re-election is never a formality.')
        : (rivalName
          ? `The field is not empty: ${rivalName} is among those being talked up, and a clutch of grey-haired grandees will weigh every name against the dignity of the office.`
          : 'A clutch of grey-haired grandees will weigh every name against the dignity of the office, and more than one colleague is being talked up for it.');
      return {
        cardId: `forced_speaker_${state.day}`,
        kind: 'speakerContest',
        title: incumbent ? 'Re-electing the Speaker' : 'The election of the Speaker',
        body: incumbent
          ? `A new parliament has assembled, and the House must decide whether to keep you in the Chair. The convention favours a sitting Speaker, but the secret ballot is the secret ballot — every side can settle a score in it. ${fieldLine} Do you put yourself forward again?`
          : `Before any other business, the House must elect its Speaker — the impartial referee of the Commons, who gives up party allegiance for the authority of the Chair. To carry the secret ballot you need what no whip can deliver: the respect of all sides, a record of scrupulous impartiality, the seniority that earns a hearing, and a profile the whole House already knows. ${fieldLine} Do you let your name go forward?`,
        choices: [
          { label: incumbent ? 'Seek re-election to the Chair' : 'Stand for Speaker' },
          { label: 'Stay on the benches' },
        ],
        payload: { advance: rng.int(7, 14) },
      };
    }
    case 'committeeChairContest': {
      const incumbent = ev.payload?.incumbent === true;
      const dept = ev.payload?.dept as DepartmentId;
      const arena = state.arena ?? 'uk';
      const committee = committeeNameFor(dept, arena);
      const chair = committeeChairNoun(arena);
      const chamber = chamberAt(arena, state.day);
      // the Commons elects its chairs by a ballot of the whole House; a devolved
      // chamber shares them out among the parties and the group puts a name forward
      const commons = chamber.committee.houseBallot;
      const body = incumbent
        ? (commons
          ? `A new parliament means a fresh ballot for the chair of the ${committee}. Colleagues across the House have valued your scrutiny — but the post is in the gift of MPs, and you must stand again. Put your name forward?`
          : `A new ${chamber.voice.termNoun} means the committee places are shared out again, and the group has to decide whether the ${committee} stays yours. Your scrutiny was valued; so are the ambitions of the people who want the chair. Do you ask to keep it?`)
        : (commons
          ? `The chair of the ${committee} is vacant, and it is elected by the whole House. It is a prize for a respected backbencher: a platform to scrutinise the government, summon ministers, and build a reputation independent of the front bench. Do you stand?`
          : `The ${chair.toLowerCase()}'s seat on the ${committee} has fallen to your party in the share-out, and the group must put a name forward. It is a prize for a respected ${chamber.member}: a platform to scrutinise the ${chamber.government}, summon ministers, and build a reputation independent of the front bench. Do you put yours?`);
      return {
        cardId: `forced_committee_${state.day}`,
        kind: 'committeeChairContest',
        title: incumbent ? `Re-electing the ${committee} ${chair}` : `The ${committee} ${chair.toLowerCase()}`,
        body,
        choices: [
          { label: incumbent ? `Seek re-election as ${chair}` : `Stand for the ${chair.toLowerCase()}` },
          { label: 'Stay on the benches' },
        ],
        payload: { dept, incumbent, advance: rng.int(7, 14) },
      };
    }
    case 'passedOver': {
      // a reshuffle the player was in the frame for — and missed. No job changes
      // hands; the jeopardy is reputational. A backbencher hoping for a first rung, or
      // a minister who fancied the move up, watches a rival's name read out instead.
      const hoping = state.player.officeId ? 'the promotion you were quietly promised' : 'the call onto the front bench';
      const rivalName = characterName(state, getRelationship(state, 'rival')?.characterId) || 'a younger colleague';
      // any banked favour can flip the snub before the ink dries — one call, and the
      // list is amended in your favour (favours are one currency; kind records who owes you)
      const passedOverFavour = (state.player.favours ?? [])[0];
      const passedOverChoices = [{ label: 'Take it on the chin' }];
      if (passedOverFavour) {
        passedOverChoices.push({
          label: `Call in ${characterName(state, passedOverFavour.characterId)}'s favour — get the job`,
        });
      }
      passedOverChoices.push({ label: 'Let your frustration show' });
      return {
        cardId: `forced_passedover_${state.day}`,
        kind: 'passedOver',
        title: 'Passed over',
        body: `Reshuffle day, and the lobby has the list before you do. ${rivalName} is moving up; you are not. ${hoping[0].toUpperCase()}${hoping.slice(1)} has gone to someone else. The leader's office didn't even call.`,
        choices: passedOverChoices,
        payload: {
          advance: rng.int(7, 14),
          ...(passedOverFavour ? { favourKind: passedOverFavour.kind } : {}),
        },
      };
    }
    case 'exitOffer': {
      // each role gets its own framing, its own trade-off, and its own accept label,
      // from the Commons or from City Hall. Accepting sets flags._pendingExit; the
      // store fires the confirm modal, and only a confirmed exit ends the game.
      // Declining returns to play (no _pendingExit set).
      const e = exitProse(ev.payload?.role as ExitRole, !!state.player.mayor);
      return {
        cardId: `forced_exit_${state.day}`,
        kind: 'exitOffer',
        title: e.title,
        body: e.body,
        choices: [{ label: e.accept }, { label: e.stay }],
        payload: { role: ev.payload?.role, advance: rng.int(7, 14) },
      };
    }
    // ---- recruited by the other chamber ----
    case 'ukRecruit': {
      const party = ev.payload?.party as PartyId;
      const chamber = chamberAt(state.arena, state.day);
      const who = ev.payload?.viaLeader === true
        ? `${partyNameIn(party, 'uk')}’s campaign director`
        : 'The constituency association back home';
      return {
        cardId: `forced_ukrecruit_${state.day}`,
        kind: 'ukRecruit',
        title: 'Westminster is asking',
        body: `${who} has asked to see you, and the ask is direct: stand for the Commons at the next general election. They have a seat in mind and they think you would hold it. You would give up your place in ${chamber.houseThe}, everything you have built here, and start again in a parliamentary party that has never watched you work — for a chance at a stage this one does not have.`,
        choices: [
          { label: 'Take the nomination', sublabel: `resign as ${aOrAn(chamber.member) === 'an' ? 'an' : 'a'} ${chamber.member} and stand for Westminster` },
          { label: 'Your work is here', sublabel: `stay at ${chamber.seat}` },
        ],
        payload: { party, advance: rng.int(10, 20) },
      };
    }

    case 'devolvedDraft': {
      const step = (ev.payload?.step as number) ?? 1;
      const target = ev.payload?.target as DevolvedArenaId;
      const party = ev.payload?.party as PartyId;
      const chamber = chamberAt(target, state.day);
      const name = partyNameIn(party, target);
      const odds = Math.round(((ev.payload?.winChance as number) ?? 0.5) * 100);
      if (step === 1) {
        return {
          cardId: `forced_draft1_${state.day}`,
          kind: 'devolvedDraft',
          title: `${name} wants you to lead`,
          body: `Three of them have come down to Westminster to ask, which tells you how bad it is. ${name} needs a leader at ${chamber.seat}, the field in front of them is thin, and your name keeps coming up in their own polling. You would give up everything you have built here for a group you have never sat with, in a parliament you have never sat in.`,
          choices: [
            { label: 'Hear them out', sublabel: 'no commitment yet' },
            { label: 'Send them home', sublabel: 'your work is at Westminster' },
          ],
          payload: { ...ev.payload, step: 1, advance: rng.int(7, 14) },
        };
      }
      if (step === 2) {
        return {
          cardId: `forced_draft2_${state.day}`,
          kind: 'devolvedDraft',
          title: 'The campaign for the leadership',
          body: `You are standing. Six weeks of hustings in draughty halls across ${chamber.place}, and one question at every stop: what does somebody from Westminster know about ${chamber.houseThe}? The members will decide, and right now they are about ${odds > 55 ? 'warm' : odds > 40 ? 'split' : 'cool'} on you.`,
          choices: [
            { label: 'Run as the outsider who can win', sublabel: 'lean on the Westminster record' },
            { label: 'Run as one of them', sublabel: 'lean on where you are from' },
            { label: 'Spend every favour you have', sublabel: 'costly, and it moves members' },
          ],
          payload: { ...ev.payload, step: 2, advance: rng.int(21, 35) },
        };
      }
      return {
        cardId: `forced_draft3_${state.day}`,
        kind: 'devolvedDraft',
        title: 'The members vote',
        body: `The result comes in a conference hall with bad coffee and a bank of television cameras, in front of a party that has spent six weeks deciding whether it wants you.`,
        choices: [{ label: 'Hear the result' }, { label: 'Wait outside' }],
        payload: { ...ev.payload, step: 3, advance: rng.int(3, 9) },
      };
    }

    case 'executiveCrisis':
    case 'executiveTalks':
      return buildExecutiveCard(state, rng, ev.kind, ev.payload);

    // ---- the metro-mayor interlude ----
    case 'mayorDraft':
      return buildMayorDraftCard(state, rng, ev.payload as MayorDraftPayload);
    case 'mayorElection':
      return buildMayorElectionCard(state, rng, ev.payload as MayorElectionPayload);
    case 'mayorReturnOffer':
      return buildMayorReturnOfferCard(state, rng);
    case 'mayorBystander':
      return buildMayorBystanderCard(state, rng);
    case 'lostMayoralty':
      return buildLostMayoraltyCard(state, rng, ev.payload as LostMayoraltyPayload);

    // ---- leading from outside the chamber ----
    case 'outsideDraft':
      return buildOutsideDraftCard(state, rng, ev.payload);
    case 'standForSeat': {
      // the two seats on offer, previewed: the home pick may draw a jitter (off the
      // Commons path), so both ids are carried and the chosen one marked on the answer
      const regional = pickSeatFor(state, rng, state.player.partyId, null, { region: state.player.region, byPartyStrength: true, candidateOnly: true });
      const national = pickSeatFor(state, rng, state.player.partyId, null, { national: true, safest: true, candidateOnly: true, exclude: regional });
      for (const x of state.seatMap) delete x.isPlayerSeat;
      const offered = (id: string) => ({ id, name: state.seatMap.find((x) => x.id === id)?.name ?? 'a seat' });
      return buildStandForSeatCard(state, rng, { regional: offered(regional), national: offered(national) });
    }

    case 'calendar':
    case 'electionNight':
      // produced/handled by the scheduler, not here
      throw new Error(`${ev.kind} events are not materialised by career.ts`);
  }
}

export function resolveForcedChoice(
  state: GameState,
  rng: Rng,
  card: DrawnCard,
  choiceIndex: number
): { text: string; deltas: StatDelta[] } {
  const deltas: StatDelta[] = [];
  const push = (label: string, delta: number) => deltas.push({ label, delta });
  // apply a stat change through the diminishing-returns curve and report the
  // effective amount (positives shrink near the ceiling; negatives apply in full)
  const gain = (key: keyof GameState['player']['stats'], delta: number, label: string) => {
    const applied = gainStat(state, key, delta);
    if (applied !== 0) push(label, applied);
  };
  // spend one banked favour and return the debtor's name for bespoke outcome text.
  // Prefer the favour of the stamped payload.favourKind (keeps the named debtor
  // consistent with the choice label), but any banked favour counts — favours are one
  // currency — so fall back to the first one rather than let the spend silently fail.
  const spendPayloadFavour = (): string => {
    const kind = card.payload?.favourKind as RelationshipKind | undefined;
    if (!kind) return '';
    const favours = state.player.favours ?? [];
    if (favours.length === 0) return '';
    const byKind = favours.findIndex((f) => f.kind === kind);
    const fi = byKind >= 0 ? byKind : 0;
    const name = characterName(state, favours[fi].characterId);
    favours.splice(fi, 1);
    return name;
  };

  switch (card.kind) {
    case 'reshuffleOffer': {
      const officeId = card.payload?.officeId as OfficeId;
      if (choiceIndex === 0) {
        const promoted = OFFICES[officeId].tier > playerTier(state);
        giveOffice(state, rng, officeId, promoted ? 'promoted' : 'appointed', card.payload?.keepDeputy === true);
        if (card.payload?.equalities === true) takeEqualitiesBrief(state);
        const jobTitle = officeTitleFor(officeId, {
          inGovernment: playerInGovernmentBloc(state),
          minorPartyName: minorPartyNameOf(state),
        });
        if (card.payload?.demotion === true) {
          gain('partyStanding', -4, 'Standing');
          gain('profile', -3, 'Profile');
          adjustRelationship(state, 'leader', 3);
          push('Leader', 3);
          state.history.push({
            kind: 'event', date: state.day,
            headline: `${state.player.name} demoted to ${jobTitle}`,
          });
          return {
            text: `You take it. The car goes, the seat at the table goes, and by evening you are ${jobTitle}. The papers call it a demotion because it is one. The leader's office notes that you did not make a scene.`,
            deltas,
          };
        }
        gain('partyStanding', 6, 'Standing');
        gain('profile', 8, 'Profile');
        const title = holdsEqualitiesBrief(state) ? `${jobTitle} and ${equalitiesTitle(state)}` : jobTitle;
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} appointed ${title}`,
        });
        return {
          text: rng.pick([
            `You say yes before they finish the sentence. By evening your name is on the door: ${title}. The red box (or at least the lanyard) arrives tomorrow.`,
            `You accept with the calm of someone who expected the call, even though you didn't. The civil service welcome pack lands within the hour: you are ${title} now, and the in-tray is already full.`,
            `A handshake, a photographer, and a private office that introduces itself by its first names. ${title} — the title fits, or will once you grow into it.`,
            `You take the job. The previous occupant's chair is still warm; the briefing folder for ${title} is thicker than your first manifesto. Welcome to the department.`,
          ]),
          deltas,
        };
      }
      // favour branch (forced variant only): index 1 when a favourKind was banked —
      // a friend in the leadership makes the move disappear and you keep your brief
      if (card.payload?.forced === true && card.payload?.favourKind && choiceIndex === 1) {
        const debtor = spendPayloadFavour();
        adjustRelationship(state, 'leader', -2);
        push('Leader', -2);
        const debtorLine = debtor
          ? `${debtor} has a quiet word in the right ear, and the plan is dropped as quietly as it arrived.`
          : 'A quiet word in the right ear, and the plan is dropped as quietly as it arrived.';
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} stays put after the reshuffle`,
        });
        return {
          text: `${debtorLine} You keep your post, you keep your standing, and the leader's office pretends the whole thing never happened. Debts like that are spent only once.`,
          deltas,
        };
      }
      if (card.payload?.forced === true) {
        // a forced move refused — you leave your post for the backbenches on your terms
        stripOffice(state, rng, 'resigned');
        adjustRelationship(state, 'leader', -6);
        push('Leader', -6);
        gain('integrity', 5, 'Integrity');
        gain('partyStanding', -4, 'Standing');
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} resigns rather than accept ${card.payload?.demotion === true ? 'a demotion' : 'the move'}`,
        });
        return {
          text: 'You will not be shuffled like a card. You tell them no, and hand back the job rather than take the one you were given. The back benches it is — head high, conscience clear, and the leader\'s office furious.',
          deltas,
        };
      }
      // the victor's unity offer, refused — the beaten finalist becomes the king over the
      // water, a higher profile on the back benches, biding their time (no decliner penalty)
      if (card.payload?.unityOffer === true) {
        gain('profile', 6, 'Profile');
        gain('integrity', 3, 'Integrity');
        state.player.flags._kingOverWater = state.day;
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} declines to serve under the new leader`,
        });
        return {
          text: 'They offer you a great office to bind the party\'s wounds — and you decline it. You will not serve under the person who beat you; better to wait, watch, and keep your hands clean. The back benches suit a king over the water.',
          deltas,
        };
      }
      adjustRelationship(state, 'leader', -8);
      push('Leader', -8);
      gain('integrity', 3, 'Integrity');
      gain('partyStanding', -1, 'Standing');
      // a serial decliner takes himself out of frontline contention. Each refusal of
      // a job hardens the leadership's view that this MP is "not a player"; the count
      // is read in openLeadershipVacancy so a committed backbencher who has never held
      // office can't coast into the party leadership on calendar-card stats alone.
      state.player.flags._declinedOffers = ((state.player.flags._declinedOffers as number) ?? 0) + 1;
      return {
        text: rng.pick([
          'You decline, claiming family reasons. The silence on the line lasts a beat too long. Some colleagues call it principled; the leader\'s office calls it something else.',
          'You say no, politely, and suggest a name that isn\'t yours. The whips note it down. A favour declined is a debt remembered — and not in your favour.',
          'You thank them, and pass. "Not the right fit," you say, which both of you know means "not on those terms." The line clicks dead a fraction too quickly.',
          'You turn it down with the practised regret of someone who has rehearsed turning things down. The leader\'s aide says they "quite understand," which is the building\'s way of saying they don\'t.',
        ]),
        deltas,
      };
    }

    case 'dismissal': {
      // favour branch: index 1 when a favourKind was banked — a stay of execution.
      // The debt is called in before the axe falls, so the office is never stripped.
      if (card.payload?.favourKind && choiceIndex === 1) {
        const debtor = spendPayloadFavour();
        adjustRelationship(state, 'leader', -3);
        push('Leader', -3);
        gain('partyStanding', -2, 'Standing');
        const debtorLine = debtor
          ? `${debtor} calls in the debt you are owed, and your name comes off the list before it reaches the press office.`
          : 'The debt you are owed is called in, and your name comes off the list before it reaches the press office.';
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} survives the reshuffle`,
        });
        return {
          text: `${debtorLine} You keep the post — for now. The leader resents being overruled and will not forget it, and a favour spent is a favour gone. You are living on borrowed time, but you are still living.`,
          deltas,
        };
      }
      stripOffice(state, rng, 'dismissed');
      // a sacking STICKS: the player serves a spell in the cold before the front bench
      // calls again. A graceful exit earns a shorter exile; a public sulk a longer one
      // (the leadership doesn't rush to recall an MP who briefed against them). Read by
      // the offer hazards in scheduler.ts, which suppress new offers until it lapses, so
      // a dismissal isn't quietly reversed at the very next reshuffle.
      const everSacked = ((state.player.flags._timesSacked as number) ?? 0) + 1;
      state.player.flags._timesSacked = everSacked;
      if (choiceIndex === 0) {
        adjustRelationship(state, 'leader', 6);
        push('Leader', 6);
        gain('partyStanding', 3, 'Standing');
        // graceful: ~1–2 years in the cold, longer the more often you've been sacked
        state.player.flags._sackExileUntil = state.day + rng.int(330, 540) + 120 * (everSacked - 1);
        return {
          text: 'You thank them for the opportunity and wish your successor well. The graceful exit is noted in the right places. There is always another reshuffle.',
          deltas,
        };
      }
      adjustRelationship(state, 'leader', -12);
      push('Leader', -12);
      gain('profile', 7, 'Profile');
      gain('partyStanding', -4, 'Standing');
      // briefing against the leadership buys you a longer exile — they are in no hurry
      state.player.flags._sackExileUntil = state.day + rng.int(540, 820) + 120 * (everSacked - 1);
      return {
        text: 'Your "friends" brief every lobby journalist in the building by lunchtime. The story runs for three days. The leadership will remember — but so will the public.',
        deltas,
      };
    }

    case 'passedOver': {
      // favour branch: index 1 when a favourKind was banked — flip the snub. A friend
      // in the leadership has the list amended, and the job you were promised is yours.
      if (card.payload?.favourKind && choiceIndex === 1) {
        const debtor = spendPayloadFavour();
        const target = nextOfficeFor(state, rng);
        const debtorLine = debtor
          ? `${debtor} calls the leader's office before the list is finalised, and the name that goes down is yours.`
          : 'A word to the leader\'s office before the list is finalised, and the name that goes down is yours.';
        if (target) {
          const promoted = OFFICES[target].tier > playerTier(state);
          giveOffice(state, rng, target, promoted ? 'promoted' : 'appointed', false);
          gain('profile', 5, 'Profile');
          const title = officeTitleFor(target, {
            inGovernment: playerInGovernmentBloc(state),
            minorPartyName: minorPartyNameOf(state),
          });
          state.history.push({
            kind: 'event', date: state.day,
            headline: `${state.player.name} appointed ${title}`,
          });
          return {
            text: `${debtorLine} You are ${title} after all — the snub erased before it could sting. A debt like that buys one favour, and you have just spent it well.`,
            deltas,
          };
        }
        // no suitable post going spare — the favour at least erases the standing cost
        gain('partyStanding', 3, 'Standing');
        adjustRelationship(state, 'leader', 4);
        push('Leader', 4);
        return {
          text: `${debtorLine} There is no post going spare today, but the slight is quietly undone: the leader's office makes a point of keeping you close, and your name is first on the next list.`,
          deltas,
        };
      }
      // no office changes hands — being overlooked is a standing/morale hit, and it
      // marks the player so the next offer hazard waits a beat (a short cooldown).
      state.player.flags._passedOverUntil = state.day + rng.int(180, 320);
      if (choiceIndex === 0) {
        gain('partyStanding', 0.5, 'Standing');
        gain('profile', -0.5, 'Profile');
        return {
          text: 'You smile for the cameras, congratulate the lucky ones, and say all the right things about being focused on your constituents. Nobody believes the last part, least of all you.',
          deltas,
        };
      }
      gain('profile', 4, 'Profile');
      gain('partyStanding', -6, 'Standing');
      adjustRelationship(state, 'leader', -9);
      push('Leader', -9);
      return {
        text: 'You let a sympathetic hack know exactly how the talent is being wasted. It makes a paragraph, and an enemy. The leader\'s office now has your name on a different sort of list.',
        deltas,
      };
    }

    case 'ukRecruit': {
      if (choiceIndex !== 0) {
        gain('partyStanding', 4, 'Standing');
        gain('constituencyApproval', 3, 'Approval');
        state.player.flags._lastRecruitDay = state.day;
        return {
          text: 'You tell them what you have told yourself: that the work is here, that a devolved parliament is not a smaller Westminster, and that you did not come into this to be somebody else’s candidate. It is heard, at home, as loyalty.',
          deltas,
        };
      }
      const party = (card.payload?.party as PartyId) ?? 'lab';
      const region = state.player.region;
      const chamberLeft = chamberAt(state.arena, state.day);
      const out = jumpToArena(state, rng, 'uk', party, {
        seatRegion: region, byPartyStrength: true,
      });
      state.player.flags._lastRecruitDay = state.day;
      gain('profile', 5, 'Profile');
      const seat = state.seatMap.find((x) => x.id === state.player.seatId);
      const mine = seat?.shares[party] ?? 0;
      const best = seat
        ? Math.max(0, ...Object.entries(seat.shares).filter(([p]) => p !== party).map(([, v]) => v ?? 0))
        : 0;
      const margin = (mine - best) * 100;
      const safety = margin > 14 ? 'a seat the party has held for a generation'
        : margin > 6 ? 'a seat the party should hold on a normal night'
          : 'a seat the party lost last time and thinks it can take back';
      return {
        text: `You take the nomination. ${out.seatName} — ${safety}. You resign from ${chamberLeft.houseThe} on the Thursday and are a Westminster candidate by the Monday, and everything you built at ${chamberLeft.seat} stays behind you, in a building you no longer sit in.`,
        deltas,
      };
    }

    case 'devolvedDraft': {
      const step = (card.payload?.step as number) ?? 1;
      const target = card.payload?.target as DevolvedArenaId;
      const party = card.payload?.party as PartyId;
      const chamber = chamberAt(target, state.day);
      let winChance = (card.payload?.winChance as number) ?? 0.5;

      if (step === 1) {
        if (choiceIndex !== 0) {
          gain('partyStanding', 5, 'Standing');
          adjustRelationship(state, 'leader', 6); push('Leader', 6);
          state.player.flags._lastDraftDay = state.day;
          return {
            text: `You thank them and send them home. Word gets back to your own leader that ${chamber.place} tried to take you and you said no, which is worth rather more to you than it cost.`,
            deltas,
          };
        }
        gain('profile', 5, 'Profile');
        gain('partyStanding', -8, 'Standing');
        adjustRelationship(state, 'leader', -12); push('Leader', -12);
        state.forcedQueue.unshift({ kind: 'devolvedDraft', payload: { ...card.payload, step: 2 } });
        return {
          text: `You let them make the case, and by the end of the evening you are making it back to them. The declaration goes out on Tuesday. Your own leader hears about it from a journalist, which is not how these things should go.`,
          deltas,
        };
      }

      if (step === 2) {
        if (choiceIndex === 0) {
          winChance += 0.10;
          gain('profile', 4, 'Profile');
        } else if (choiceIndex === 1) {
          winChance += 0.05;
          gain('constituencyApproval', 3, 'Approval');
          gain('integrity', 2, 'Integrity');
        } else {
          winChance += 0.16;
          gain('integrity', -4, 'Integrity');
          state.player.favours = [];
        }
        winChance = clamp(winChance, 0.05, 0.92);
        state.forcedQueue.unshift({
          kind: 'devolvedDraft', payload: { ...card.payload, step: 3, winChance },
        });
        const text = choiceIndex === 0
          ? `You make a virtue of it: that ${chamber.place} has tried the people who came up through ${chamber.houseThe} and look where it is. Half the room bristles. The other half has been waiting for somebody to say it.`
          : choiceIndex === 1
            ? `You talk about the town you grew up in more than the department you ran. It is true and it is calculated, and both of those are visible from the back of the hall.`
            : `You spend everything: every favour, every debt, every person who owes you a phone call. There is nothing left in the account and there are a great many members who have now been called.`;
        return { text, deltas };
      }

      // step 3 — the ballot
      const won = rng.chance(winChance);
      state.player.flags._lastDraftDay = state.day;
      if (!won) {
        gain('profile', 6, 'Profile');
        gain('partyStanding', -12, 'Standing');
        adjustRelationship(state, 'leader', -15); push('Leader', -15);
        return {
          text: `It goes to the ${chamber.member} who has been at ${chamber.seat} for eleven years, and it is not close. You take the train back to a parliamentary party that watched you try to leave, and a leader who now knows exactly how much you wanted to.`,
          deltas,
        };
      }
      jumpToArena(state, rng, target, party, { asDraftedLeader: true });
      endRivalContests(state);
      installPlayerAsLeader(state, rng);
      // arriving to lead the party that is keeping the Executive down: the question follows
      if (blockingParty(state) === party) {
        state.forcedQueue.push({ kind: 'executiveTalks', payload: { context: 'arrival' } });
      }
      const nowFirstMinister = headOfGovernmentId(state) === 'player';
      const seat = state.seatMap.find((x) => x.id === state.player.seatId);
      const how = seat?.kind === 'list'
        ? `a place at the top of the ${seat.name.replace(' (regional list)', '')} list`
        : `the safest seat the party has, ${seat?.name ?? chamber.place}, at a by-election`;
      return {
        text: nowFirstMinister
          ? `You win it, and because ${partyNameIn(party, target)} already runs ${chamber.place}, winning the party is winning the government. The group finds you ${how}, and you are sworn in as First Minister having never sat a day in ${chamber.houseThe}.`
          : `You win it. The group finds you ${how}. You inherit a party out of office, a group that did not choose you until it had to, and the job of making ${chamber.place} look at you twice. The next ${chamber.seat} election is the only thing that counts now.`,
        deltas,
      };
    }

    case 'executiveCrisis':
    case 'executiveTalks': {
      return { text: resolveExecutiveCard(state, rng, card, choiceIndex, gain), deltas };
    }

    // ---- the metro-mayor interlude ----
    case 'mayorBystander': {
      // the general election, watched from City Hall
      if (choiceIndex === 0) {
        gain('partyStanding', 5, 'Standing');
        gain('profile', 2, 'Profile');
        return { text: 'You are on every regional stage the party can book, the mayor as its local face. The candidates are grateful; the ones who lose are grateful too, which is rarer.', deltas };
      }
      if (choiceIndex === 1) {
        gain('constituencyApproval', 4, 'Approval');
        gain('integrity', 1, 'Integrity');
        return { text: 'You open things and shake hands and decline to say who you are voting for, which everybody knows. The city rather likes a mayor who is not on the bus.', deltas };
      }
      gain('profile', 2, 'Profile');
      gain('partyStanding', -2, 'Standing');
      return { text: 'A few lunches, a few names, a sense of which associations might be looking for a candidate next time. Nothing is said. Several people notice that nothing was said.', deltas };
    }

    case 'mayorDraft': {
      const p = card.payload as MayorDraftPayload;
      const step = p.step;
      const m = mayoraltyById(p.mayoralty);
      const name = mayoraltyName(m);
      const city = m?.city ?? 'the region';
      let winChance = p.winChance ?? mayorSelectionOdds(state);
      if (step === 1) {
        if (choiceIndex !== 0) {
          state.player.flags._lastMayorDraftDay = state.day;
          gain('partyStanding', 2, 'Standing');
          return {
            text: `You thank them and say the job you were elected to do is the one you are doing. The regional party finds somebody else, who loses, and several people remember that you could have won.`,
            deltas,
          };
        }
        gain('profile', 3, 'Profile');
        adjustRelationship(state, 'leader', -4); push('Leader', -4);
        state.forcedQueue.unshift({ kind: 'mayorDraft', payload: { ...p, step: 2, winChance } });
        return {
          text: `You tell them yes before you have told your own whips, which is the order these things have to go in. The declaration is in the regional paper by Friday, and the leader’s office learns of it from the regional paper.`,
          deltas,
        };
      }
      if (step === 2) {
        if (choiceIndex === 0) {
          winChance += 0.08;
          gain('profile', 3, 'Profile');
        } else if (choiceIndex === 1) {
          winChance += 0.05;
          gain('constituencyApproval', 3, 'Approval');
        } else if (state.player.favours.length > 0) {
          winChance += 0.15;
          gain('integrity', -3, 'Integrity');
          state.player.favours = [];
        } else {
          winChance += 0.03; // nothing in the account: a few calls, a little goodwill
        }
        winChance = clamp(winChance, 0.05, 0.92);
        state.forcedQueue.unshift({ kind: 'mayorDraft', payload: { ...p, step: 3, winChance } });
        const text = choiceIndex === 0
          ? `You talk about the Treasury and the people in it who take your calls, and the members are torn between finding that useful and finding it a little grand.`
          : choiceIndex === 1
            ? `You talk about ${city} and the bus you used to catch, and mean most of it. The hall likes you more than it trusts you, which is the right way round for a selection.`
            : `You call in everything: every favour, every debt, every person who owes you a phone call. The account is empty and a great many members have been rung.`;
        return { text, deltas };
      }
      // step 3: the members' vote
      state.player.flags._lastMayorDraftDay = state.day;
      if (!m || !rng.chance(winChance)) {
        gain('profile', 2, 'Profile');
        gain('partyStanding', -5, 'Standing');
        return {
          text: `It goes to a council leader who has been going to the members’ meetings for twenty years, and it is not close. You go back to Westminster to a parliamentary party that watched you try to leave.`,
          deltas,
        };
      }
      state.player.mayorCandidacy = { mayoralty: m.id, pollingDay: p.pollingDay };
      gain('profile', 5, 'Profile');
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} selected as ${partyNameWithArticle(state.player.partyId, 'uk')}’s candidate for ${name}`,
      });
      return {
        text: `You win it, and the next morning you are a sitting MP with a second job: candidate for ${name}, with a poll in ${formatMonthYear(p.pollingDay)} and a seat you will have to give up if you win it.`,
        deltas,
      };
    }

    case 'mayorElection': {
      const reElection = (card.payload as MayorElectionPayload).reElection === true;
      const m = playerMayoralty(state);
      if (!m) {
        // a save naming an office the data no longer has: the candidacy lapses
        delete state.player.mayorCandidacy;
        if (state.player.mayor) leaveMayoralty(state, rng, 'lost');
        return { text: 'The count comes and goes without you on the ballot.', deltas };
      }
      if (choiceIndex === 0) gain('constituencyApproval', 1, 'Approval');
      const count = mayoralResult(state, rng, m, { incumbent: reElection, bonus: choiceIndex === 0 ? 0.01 : 0 });
      state.history.push({ kind: 'event', date: state.day, headline: countHeadline(state, m, count) });
      const margin = countMargin(count);
      if (reElection) {
        const mayor = state.player.mayor;
        if (mayor && count.won) {
          mayor.electionsWon += 1;
          mayor.mayoralty = m.id; // the successor office, if the original was abolished mid-term
          mayor.nextElection = nextMayoralElection(m, state.day);
          gain('profile', 4, 'Profile');
          gain('constituencyApproval', 3, 'Approval');
          return {
            text: `Re-elected, ${margin}. Another four years of ${m.city}, and a mandate that is unmistakably yours rather than the party’s. Somebody at Westminster writes that down.`,
            deltas,
          };
        }
        leaveMayoralty(state, rng, 'lost');
        gain('profile', -3, 'Profile');
        state.forcedQueue.unshift({ kind: 'lostMayoralty', payload: { label: m.name } });
        return {
          text: `You lose, ${margin}. The speech is gracious because the alternative is remembered. By morning there is a removal van at City Hall and your name is coming off the website.`,
          deltas,
        };
      }
      const sat = state.player.hasSeat;
      if (count.won) {
        becomeMayor(state, rng, m);
        gain('profile', 8, 'Profile');
        gain('competence', 2, 'Competence');
        return {
          text: sat
            ? `You win, ${margin}. The letter resigning your seat is already drafted and goes in before the champagne. You are ${m.name} now, with a budget, a building and no whip to tell you what you think.`
            : `You win, ${margin}. The wilderness ends in a building with your name over the door: you are ${m.name} now, with a budget, a mandate and no whip to tell you what you think.`,
          deltas,
        };
      }
      delete state.player.mayorCandidacy;
      state.player.flags._lastMayorDraftDay = state.day;
      gain('profile', 2, 'Profile');
      gain('partyStanding', -4, 'Standing');
      return {
        text: sat
          ? `You lose, ${margin}. You are still the MP you were on Thursday morning, which is the consolation and also the problem: the whips know exactly how much you wanted to leave, and so does your association.`
          : `You lose, ${margin}. No seat and no City Hall: the wilderness goes on, with the next general election the only way out of it.`,
        deltas,
      };
    }

    case 'mayorReturnOffer': {
      const mayor = state.player.mayor;
      if (!mayor) return { text: 'The offer lapses.', deltas };
      if (choiceIndex !== 0) {
        gain('constituencyApproval', 3, 'Approval');
        return {
          text: `You say no. The job is not finished and the city would notice if you left it half done. The party selects somebody else and the seat is held, or not, without you.`,
          deltas,
        };
      }
      mayor.standingForSeat = true;
      markSeatCandidacy(state, rng);
      // the campaign is now a real one
      state.forcedQueue = state.forcedQueue.filter((e) => e.kind !== 'mayorBystander');
      state.forcedQueue.unshift(
        { kind: 'campaign', payload: { step: 1 } },
        { kind: 'campaign', payload: { step: 2 } },
        { kind: 'campaign', payload: { step: 3 } },
      );
      const seat = state.seatMap.find((s) => s.id === state.player.seatId);
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} selected to stand for ${seat?.name ?? 'a Commons seat'} at the general election`,
      });
      gain('profile', 3, 'Profile');
      return {
        text: `You say yes, and the selection is arranged with a speed that tells you how long it had been arranged for. ${seat?.name ?? 'The seat'} is yours to fight. Win and you go back; lose and you are still the mayor, with a bruise.`,
        deltas,
      };
    }

    // ---- leading from outside the chamber ----
    case 'outsideDraft': {
      const party = (card.payload?.party as PartyId) ?? state.player.partyId;
      const step = (card.payload?.step as number) ?? 1;
      let winChance = (card.payload?.winChance as number) ?? outsideDraftOdds(state);
      if (step === 1) {
        if (choiceIndex !== 0) {
          // the vacancy is filled from the Commons after all
          openNpcContest(state, rng, party);
          gain('constituencyApproval', 2, 'Approval');
          return {
            text: `You say no, and mean it, and the three of them take the train back to a contest among people who can vote in it. The city keeps its mayor. The party remembers that it asked.`,
            deltas,
          };
        }
        gain('profile', 4, 'Profile');
        state.forcedQueue.unshift({ kind: 'outsideDraft', payload: { ...card.payload, step: 2, winChance } });
        return {
          text: `You say yes before the sentence is finished. By the weekend the papers have a word for it, and the word is a question mark: a candidate for the leadership of ${partyNameWithArticle(party, 'uk')} who could not take a seat in the House if they won.`,
          deltas,
        };
      }
      // step 2: the members' vote
      if (choiceIndex === 0) {
        winChance += 0.08;
        gain('profile', 2, 'Profile');
      } else if (choiceIndex === 1) {
        winChance += 0.05;
        gain('partyStanding', -2, 'Standing');
        gain('integrity', 1, 'Integrity');
      } else if (state.player.favours.length > 0) {
        winChance += 0.15;
        gain('integrity', -3, 'Integrity');
        state.player.favours = [];
      } else {
        winChance += 0.03; // nothing in the account: a few calls, a little goodwill
      }
      winChance = clamp(winChance, 0.03, 0.75);
      if (!rng.chance(winChance)) {
        recordOutsideDefeat(state);
        state.history.push({ kind: 'leadershipContest', date: state.day, won: false, partyId: party });
        openNpcContest(state, rng, party);
        gain('profile', 3, 'Profile');
        gain('partyStanding', -6, 'Standing');
        return {
          text: `It goes to somebody with a seat, which is what the members decided the job needed, and it is not close. You go back to City Hall with a national profile and a parliamentary party that has watched you try to run it from outside.`,
          deltas,
        };
      }
      makeOutsideLeader(state, rng);
      gain('profile', 10, 'Profile');
      return {
        text: `You win it. The leader of ${partyNameWithArticle(party, 'uk')} is a former mayor with no seat, a deputy to take the despatch box, and one general election to put that right. The letter resigning City Hall goes in before the acceptance speech.`,
        deltas,
      };
    }

    case 'standForSeat': {
      const chosen = (choiceIndex === 0 ? card.payload?.regional : card.payload?.national) as string;
      const seat = state.seatMap.find((x) => x.id === chosen)!;
      seat.isPlayerSeat = true;
      state.player.seatId = seat.id;
      if (choiceIndex === 0) gain('constituencyApproval', 3, 'Approval');
      else gain('partyStanding', 2, 'Standing');
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} will stand for ${seat.name} at the general election`,
      });
      return {
        text: choiceIndex === 0
          ? `You stand where you are from. The seat is harder than the safe one and the voters are yours, and the party, which would rather you had taken the parachute, says it respects the choice.`
          : `You take the safe seat, and every profile of you for the next six weeks uses the word parachute. The seat is as safe as the rosette; the question is how safe the rosette is.`,
        deltas,
      };
    }

    case 'lostMayoralty': {
      if (choiceIndex === 0) {
        gain('constituencyApproval', 2, 'Approval');
        return {
          text: `The local party finds you a seat to fight when the country next votes, and the wilderness years begin: a consultancy, a column, a lot of radio about buses.`,
          deltas,
        };
      }
      state.gameOver = { reason: 'lostSeat', legacy: buildLegacy(state) };
      return {
        text: `You thank the city for the years and step away. Politics will carry on without you; it always does.`,
        deltas,
      };
    }

    case 'exitOffer': {
      const role = card.payload?.role as ExitRole;
      if (choiceIndex === 0) {
        // accept: flag the pending exit so the store can fire the confirm modal.
        // The game does NOT end here — only a confirmed exit does (retireToRole).
        // Cancelling the modal deletes _pendingExit and returns to play.
        state.player.flags._pendingExit = role;
        if (role === 'executive') {
          // cashing out carries an integrity cost — banked now so it stands even if
          // the player later hesitates over the confirm (it reads as the decision made)
          gain('integrity', -8, 'Integrity');
        }
        const confirmText: Record<typeof role, string> = {
          peerage: 'You let it be known that you would be honoured to accept. The paperwork for the other place begins; all that remains is to make it final.',
          international: 'You tell them you are interested, and the machinery of an international appointment stirs into motion. All that remains is to make it final.',
          executive: 'You take the meeting, and then the offer. The contract is drawn up in language your former colleagues would recognise as a goodbye. All that remains is to make it final.',
          university: 'You accept the invitation with quiet pleasure. The university begins to prepare your installation. All that remains is to make it final.',
        };
        return { text: confirmText[role], deltas };
      }
      // decline: return to play. No _pendingExit set; the offer may return next parliament.
      return { text: exitProse(role, !!state.player.mayor).decline, deltas };
    }

    case 'resignPrompt': {
      const reason = card.payload?.reason as string;
      if (reason === 'electionDefeat') {
        if (choiceIndex === 0) {
          state.player.officeId = null;
          state.history.push({
            kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: null, how: 'resigned',
          });
          gain('integrity', 5, 'Integrity');
          resolveNpcLeadership(state, rng, state.player.partyId);
          return {
            text: 'You resign at a lectern in the rain, as tradition demands. History will be kinder than this morning\'s front pages.',
            deltas,
          };
        }
        gain('partyStanding', -12, 'Standing');
        adjustRelationship(state, 'rival', -10);
        if (usesLetters(state)) {
          state.forcedQueue.unshift({
            kind: 'partyCoup',
            payload: { defeat: true, seatsGained: card.payload?.seatsGained ?? 0 },
          });
          return {
            text: 'You fight on. Half the party admires the steel. The other half has a pen in its hand, and by the end of the week there are more than enough letters for a vote.',
            deltas,
          };
        }
        return {
          text: 'You fight on. Half the party admires the steel; the other half begins counting letters of no confidence.',
          deltas,
        };
      }
      if (reason === 'pledgeHonoured') {
        if (choiceIndex === 0) {
          // honour the timetable — a dignified, scheduled exit
          const party = state.player.partyId;
          state.player.officeId = null;
          state.player.officeSinceDay = null;
          state.history.push({ kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: null, how: 'resigned' });
          state.history.push({
            kind: 'event', date: state.day,
            headline: `${state.player.name} stands down as promised`,
          });
          gain('integrity', 6, 'Integrity');
          gain('partyStanding', 4, 'Standing');
          resolveNpcLeadership(state, rng, party);
          return {
            text: 'You keep your word and go on schedule, with a valedictory that even your enemies call gracious. Honouring the pledge costs you the job — and buys you a reputation that outlasts it.',
            deltas,
          };
        }
        // renege — break the pledge: stats collapse and a challenge is now certain
        gain('partyStanding', -18, 'Standing');
        gain('integrity', -15, 'Integrity');
        gain('profile', -6, 'Profile');
        applyPollingShock(state, state.player.partyId, -1.5);
        state.forcedQueue.unshift({
          kind: usesLetters(state) ? partyVoteKind(state) : playerIsPM(state) ? 'confidenceVote' : 'partyCoup',
          payload: { broken: true },
        });
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} breaks pledge to stand down`,
        });
        return {
          text: 'You tear up your own timetable and announce you are staying after all. The betrayal is total and the reaction immediate: your party turns on you, and a formal challenge is already being lodged.',
          deltas,
        };
      }
      if (reason === 'scandal') {
        if (choiceIndex === 0) {
          if (playerIsPM(state)) realignAfterDisgrace(state, state.player.partyId);
          stripOffice(state, rng, 'resigned');
          gain('integrity', 4, 'Integrity');
          state.history.push({
            kind: 'event', date: state.day,
            headline: `${state.player.name} resigns over the scandal`,
          });
          return {
            text: 'You take responsibility and lay down your office. Painful — but the story finally has its ending, and your integrity survives the wreckage.',
            deltas,
          };
        }
        // cling on anyway — severe, and now a marked minister living on borrowed time
        gain('partyStanding', -18, 'Standing');
        gain('profile', -12, 'Profile');
        gain('integrity', -10, 'Integrity');
        adjustRelationship(state, 'leader', -16);
        push('Leader', -16);
        applyPollingShock(state, state.player.partyId, -1);
        state.player.flags._scandalExposed = state.day + 365;
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} refuses to resign amid scandal`,
        });
        return {
          text: 'You refuse to go. The leadership says nothing in public and sharpens its knives in private. You are a marked minister now, and everyone in the building knows it.',
          deltas,
        };
      }
      // principle
      if (choiceIndex === 0) {
        stripOffice(state, rng, 'resigned');
        adjustRelationship(state, 'leader', -10);
        push('Leader', -10);
        gain('integrity', 8, 'Integrity');
        gain('profile', 6, 'Profile');
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} resigns on principle`,
        });
        return {
          text: 'Your resignation letter is quoted on every channel by six. The backbenches greet you like a returning soldier. The leader\'s office does not.',
          deltas,
        };
      }
      gain('integrity', -6, 'Integrity');
      adjustRelationship(state, 'leader', 4);
      push('Leader', 4);
      return {
        text: 'You stay. The policy passes. You avoid mirrors for a few days, but the leader notices the loyalty.',
        deltas,
      };
    }

    case 'lostSeat': {
      const neverHeld = card.payload?.neverHeld === true ? neverHeldProse(card.payload?.partyWon === true) : null;
      if (choiceIndex === 0) {
        state.player.hasSeat = false;
        state.player.officeId = null;
        return {
          text: neverHeld?.vow ?? 'You give a gracious speech and promise the count is not the end. The association adopts you again as their candidate. The wilderness years begin.',
          deltas,
        };
      }
      state.gameOver = { reason: 'lostSeat', legacy: buildLegacy(state) };
      return {
        text: neverHeld?.retire ?? 'You thank the constituency for the years and step away. Politics will carry on without you — it always does.',
        deltas,
      };
    }

    case 'leadershipStand': {
      const candidateIds = (card.payload?.candidateIds as string[]) ?? [];
      const shape = ((card.payload?.shape as ContestState['shape']) ?? 'standard');
      const sitOutIndex = card.choices.length - 1;
      if (choiceIndex !== sitOutIndex) {
        // the player's MP support reflects the office they hold (tier, Deputy-PM),
        // captured BEFORE resigning to stand
        let baseTally = Math.round(leadershipBaseSupport(state));
        // cashing in a favour from a senior friend gives a real launch boost
        const usingFavour = choiceIndex === 1 && !!card.payload?.favourKind;
        let favourName = '';
        if (usingFavour) {
          // prefer the stamped kind (keeps the named debtor consistent), but any
          // banked favour pays — the spend must never silently fail while one is held
          const kind = card.payload!.favourKind as RelationshipKind;
          const favours = state.player.favours ?? [];
          let fi = favours.findIndex((f) => f.kind === kind);
          if (fi < 0 && favours.length > 0) fi = 0;
          if (fi >= 0) {
            favourName = characterName(state, favours[fi].characterId);
            favours.splice(fi, 1);
          }
          push('Support', 12);
          baseTally += 12;
        }
        // first the names: short of them, and there is a last push to make (or not)
        const need = nominationsNeeded(state);
        const have = need > 0 ? nominationsGathered(state, rng, baseTally) : 0;
        if (have < need) {
          state.forcedQueue.unshift({
            kind: 'leadershipNomination',
            payload: {
              mode: 'short', candidateIds, shape, have, need, support: baseTally,
              usedFavour: usingFavour, promised: false,
            },
          });
          return {
            text: `${usingFavour && favourName ? `${favourName} makes the calls they promised. ` : ''}You let it be known that you mean to run, and the whips' runners go out for signatures. By nightfall the smiles are warm, the excuses are inventive, and the list is shorter than it ought to be.`,
            deltas,
          };
        }
        // the launch bump lands before the bank is struck, so a strong declaration
        // is worth a little grassroots appeal from the off
        gain('profile', 6, 'Profile');
        launchCandidacy(state, rng, candidateIds, shape, baseTally);
        const arc = contestArc(state);
        const launchText = usingFavour && favourName
          ? `${favourName} makes the calls they promised, and a bloc of waverers swings behind you before you have even declared. You launch from a position of strength.`
          : arc === 'comeback'
            ? 'You declare again — older, harder, and with the scar of the last contest worn openly. "I have learned," you tell the cameras, and the party leans in to see if you have. The longest fortnight in politics begins.'
            : 'You declare outside Parliament with your allies arranged behind you like a protective wall. The longest fortnight in politics begins.';
        return { text: launchText, deltas };
      }
      // not standing — but you won't sit on your hands: get behind a candidate,
      // round by round, and the new leader will remember which side you took
      startBacking(state, rng, state.player.partyId, candidateIds);
      return {
        text: 'You decide not to run. But a leadership contest is a market in loyalty, and you mean to be a buyer — whom do you get behind?',
        deltas,
      };
    }

    case 'leadershipBallot': {
      const contest = contestFrom(state, card.payload);
      const tallies = contest.mpTally;   // contestFrom returns a fresh copy; mutated in place below
      const round = contest.round;
      const finalRound = !!card.payload?.finalRound;
      const fieldSize = contest.fieldSize;
      // text-rotation salt — deterministic, NOT from rng, so outcome odds are untouched
      const salt = contestSalt(state);

      const recordLoss = () => {
        state.history.push({
          kind: 'leadershipContest', date: state.day, won: false, partyId: state.player.partyId,
        });
        state.player.flags._contestLossDay = state.day;
        state.player.flags._contestLosses =
          (((state.player.flags._contestLosses as number) ?? 0) + 1);
        // any "next time it's yours" credit from a prior near-miss is spent by a fresh loss
        delete state.player.flags._nearMiss;
      };

      // ---- the members' ballot: decided on PUBLIC appeal, not MP support ----
      if (finalRound) {
        const finalist = state.characters[card.payload?.finalistId as string];
        let change = 0;
        if (choiceIndex === 0) change = rng.int(-6, 16);        // rally: high variance
        if (choiceIndex === 1) change = rng.int(2, 10);         // steady, statesmanlike
        if (choiceIndex === 2) { change = rng.int(4, 12); gain('integrity', -4, 'Integrity'); }
        // grassroots appeal is now the BANK the player built over the campaign — the
        // opening stats-appeal plus everything courted in the rounds — not a fresh
        // read of the day's stats. Courting the membership through the MP ballots is
        // what puts a candidate in a winning position in the hall.
        const memberAppeal = contest.memberBank;
        // the final week's postal votes lock early: once they're cast, the closing
        // pitch (`change`) and late momentum weigh only half — a strong finish can't
        // rescue a weak campaign
        const postalLock = !!contest.postalLock;
        // B3: the player's RECORD (accumulated standing, peak office reached, years
        // served) weighs a little on the membership's verdict, not just the appeal.
        // A sitting/former Chancellor with deep standing carries some authority into
        // the hall; an untested backbencher who fluked their way here does not.
        const finalist2 = card.payload?.finalistId as string | undefined;
        const recordGap = leadershipRecordScore(state) - (finalist2 ? fieldStrengthScore(state, [finalist2]) : 45);
        // momentum through the MP rounds carries into the hall (halved once postal votes lock)
        const momentumTerm = 0.4 * contest.momentum * (postalLock ? 0.5 : 1);
        const closingPitch = postalLock ? Math.round(change / 2) : change;
        const playerFinal =
          0.7 * memberAppeal + 0.3 * (tallies.player ?? 50) + 0.10 * recordGap
          + momentumTerm + closingPitch - FINAL_HANDICAP + rng.normal(0, 6);
        const finalistComp = finalist ? finalist.competence : 60;
        const finalistAppeal = 0.6 * finalistComp + (finalist ? rivalStrengthOf(finalist, rng) - 0.6 * finalistComp : 0) + 18;
        // a bigger field leaves a more fractured membership and a stronger
        // "anyone-but-the-frontrunner" coalition behind the runner-up
        const finalistFinal =
          0.7 * finalistAppeal + 0.3 * (tallies[finalist?.id ?? ''] ?? 45) + (fieldSize - 3) * 2.5 + rng.normal(0, 7);

        // the arc (maiden bid vs comeback) and the MARGIN colour the outcome text,
        // and B3's record gap decides whether this was a deserved win or an upset
        const arc = contestArc(state);
        const margin = playerFinal - finalistFinal;
        const recordWin = recordGap >= 6;   // the player's record (B3) outranked the finalist

        if (playerFinal >= finalistFinal && playerFinal >= LEADERSHIP_WIN_THRESHOLD) {
          makePlayerLeader(state, rng);
          gain('profile', 15, 'Profile');
          gain('partyStanding', 10, 'Standing');
          if (finalist) {
            const rivalRel = state.relationships.find((r) => r.kind === 'rival');
            if (rivalRel) { rivalRel.characterId = finalist.id; rivalRel.value = -15; }
            // remember who you beat — a unity appointment (or a purge) awaits at the reshuffle
            if (finalist.active) state.player.flags._defeatedFinalistId = finalist.id;
          }
          const leaderRole = playerLeaderRole(state);
          const closer = leaderRole === 'pm'
            ? 'You are the leader of the party — and Prime Minister.'
            : leaderRole === 'lo'
              ? 'You are the leader of the party — and Leader of the Opposition.'
              : `You are the leader of ${partyNameWithArticle(state.player.partyId, state.arena)}.`;
          const finalistFace = finalist ? `${finalist.name}` : 'your opponent';
          // distinct win copy by margin + arc + record — never the same closer twice
          const verdict =
            arc === 'comeback'
              ? `Redemption. After everything, the membership hands it to you, and ${finalistFace} manages a thin, defeated smile.`
              : margin > 14
                ? `It is a landslide. The membership's verdict is not even close — ${finalistFace} concedes before the second box is opened.`
                : recordWin
                  ? `The returning officer reads the result and it goes your way: a record like yours was always going to tell in the country. ${finalistFace} nods, knowing it.`
                  : `The returning officer reads the membership's verdict — and ${finalistFace}'s face tells the room before the words do. You have won, by a whisker, against the odds.`;
          return { text: `${verdict} ${closer}`, deltas };
        }
        recordLoss();
        resolveNpcLeadership(state, rng, state.player.partyId, finalist?.id);
        gain('profile', 8, 'Profile');
        gain('partyStanding', -6, 'Standing');
        const winnerId = getRelationship(state, 'leader')?.characterId;
        const winnerNm = characterName(state, winnerId);
        // a NARROW defeat earns "next time it's yours" credit AND a unity olive branch —
        // the victor offers the runner-up a great office to bind the party's wounds
        if (margin > -5) {
          state.player.flags._nearMiss = state.day;
          if (winnerId && winnerId !== 'player' && canHoldOffice(state)) {
            const unityOffice: OfficeId = rng.chance(0.5) ? 'sos_foreign' : 'sos_home';
            state.forcedQueue.push({
              kind: 'reshuffleOffer',
              payload: { officeId: unityOffice, unityOffer: true, fromCharacterId: winnerId },
            });
          }
        }
        // distinct loss copy: a narrow heartbreaker reads differently from a thumping,
        // and a comeback that falls short stings worse than a maiden run
        const lossText =
          margin > -8
            ? `So close. The members give it to ${winnerNm} on the final ballot, and the margin will haunt you. Your concession speech is, everyone agrees, leadership material — which stings.`
            : arc === 'comeback'
              ? `Twice now. The membership chooses ${winnerNm} and the door to the leadership quietly closes. You smile for the cameras and feel the future narrowing.`
              : `The members were never really yours. ${winnerNm} wins comfortably, and the post-mortem is unsparing: a strong campaign, a weak hand. You take the lesson and the bruise.`;
        return { text: lossText, deltas };
      }

      // ---- an elimination ballot (MPs voting) ----
      // snapshot the player's pre-move tally so the NEXT round can read momentum
      const prevPlayerTally = tallies.player ?? 50;
      const frontNameBefore = characterName(
        state,
        Object.entries(tallies).filter(([id]) => id !== 'player').sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
      );
      // situational tactical plays sit at indices 3+ (after work/court/attack)
      const situational = (card.payload?.situational as string[]) ?? [];
      const sitKey = choiceIndex >= 3 ? situational[choiceIndex - 3] : undefined;

      // withdraw-and-deal — fold a losing hand well: trade the candidacy to the
      // front-runner for a named office, and swing behind them for the rest of the contest
      if (sitKey && sitKey.startsWith('withdraw:')) {
        const frontId = sitKey.slice('withdraw:'.length);
        state.player.flags._withdrewDeal = state.day;
        if (state.characters[frontId]) addPledge(state, frontId, 'sos_home', 'withdrawDeal', 'received');
        gain('profile', 3, 'Profile');
        const survivors = Object.keys(tallies).filter((id) => id !== 'player' && state.characters[id]?.active);
        // pre-credit the front-runner you dealt with, then run the backing flow
        startBacking(state, rng, state.player.partyId, survivors);
        const backCard = state.forcedQueue.find((e) => e.kind === 'leadershipBacking');
        if (backCard && backCard.payload) {
          const b = (backCard.payload.backing as Record<string, number>) ?? {};
          b[frontId] = (b[frontId] ?? 0) + 24;
          backCard.payload.backing = b;
        }
        return {
          text: `You do the arithmetic and don't like it — so you fold, but you fold well. A quiet meeting with ${characterName(state, frontId)}, a handshake, and a promise of a great office in their government. You are out of the race, and closer to the top than ever.`,
          deltas,
        };
      }

      // two currencies: `change` moves MP support (survival), `bankGain` moves the
      // player's banked members'-ballot appeal (decides the final). Every round is an
      // allocation between them — the explicit tension the contest is built around.
      let change = 0; let bankGain = 0; let flavour = '';
      if (sitKey && sitKey.startsWith('lend:')) {
        // vote-lending — prop up a weaker rival to choose your final opponent; if the
        // arithmetic is off it can eliminate the wrong candidate, or even you (Cleverly '24)
        const target = sitKey.slice('lend:'.length);
        const lend = 6 + rng.int(0, 4);
        change = -lend;
        if (state.characters[target]) tallies[target] = (tallies[target] ?? 0) + lend;
        flavour = `You quietly lend ${characterName(state, target)} a bloc of your own MPs, trying to steer the contest toward the final you want. A clever move — if the numbers hold.`;
      } else if (sitKey === 'stopX') {
        // stop-X pact — pull the trailing candidates' support toward you against the leader
        const frontId = Object.entries(tallies).filter(([id]) => id !== 'player')
          .sort((a, b) => b[1] - a[1])[0]?.[0];
        let pulled = 0;
        for (const [id, v] of Object.entries(tallies)) {
          if (id === 'player' || id === frontId) continue;
          const take = v * 0.3;
          tallies[id] = v - take;
          pulled += take;
        }
        change = pulled;
        contest.consolidated = true; // a pact is a one-time move — not re-brokerable every ballot
        if (frontId && rng.chance(0.35)) tallies[frontId] += 6; // a sympathy backlash for the leader
        flavour = `You broker an "anyone but ${characterName(state, frontId ?? '')}" pact, and the trailing camps rally to you as the stop-the-front-runner candidate.`;
      } else if (choiceIndex === 0) {
        // work the tea room: pure MP graft, nothing banked with the members
        change = 3 + rng.int(0, 6);
        flavour = workOutcomeText(round, change >= 6, salt);
      } else if (choiceIndex === 1) {
        // court the membership and the media: appeal banked for the final, but a small
        // MP cost — the parliamentary party distrusts a campaign run over their heads
        change = -rng.int(0, 3);
        bankGain = 4 + rng.int(0, 5);
        flavour = courtOutcomeText(round, bankGain >= 7, salt);
      } else {
        // go after the frontrunner: risky — dent them, or it rebounds on you (and the
        // members recoil from blue-on-blue, costing banked appeal)
        const frontId = Object.entries(tallies).filter(([id]) => id !== 'player')
          .sort((a, b) => b[1] - a[1])[0]?.[0];
        if (rng.chance(0.55)) {
          change = 5 + rng.int(0, 6);
          if (frontId) tallies[frontId] -= 4 + rng.int(0, 5);
          flavour = roundPick([
            `You land clean blows on ${frontNameBefore} at the hustings, and climb at their expense.`,
            `A sharp exchange leaves ${frontNameBefore} flustered; a slice of their support drifts to you.`,
            `You expose the hole in ${frontNameBefore}'s prospectus, and the room marks you up for it.`,
          ], round, salt);
        } else {
          change = -4 - rng.int(0, 5);
          bankGain = -rng.int(2, 5);
          flavour = roundPick([
            `The attack on ${frontNameBefore} looks desperate; it rebounds on you.`,
            `Going negative backfires — colleagues recoil, and ${frontNameBefore} plays the wounded statesman.`,
            `Your jab at ${frontNameBefore} misses, and you spend the day apologising instead of campaigning.`,
          ], round, salt);
        }
      }
      tallies.player = (tallies.player ?? 50) + change;
      contest.memberBank = clamp(contest.memberBank + bankGain, 0, 100);
      if (change !== 0) push('Support', Math.round(change));
      if (bankGain !== 0) push('Members', Math.round(bankGain));
      // a little campaign drift for every rival
      for (const id of Object.keys(tallies)) if (id !== 'player') tallies[id] += rng.normal(0, 4);

      // eliminate the lowest (more at once for a big field); the player is held to a
      // slightly higher bar (PRE_FINAL_HANDICAP) so they fall before the last two more
      // often. B3: that bar now SCALES with the player's record — a heavyweight (deep
      // standing, a great office reached, years served) gets a survival cushion and
      // reaches the final reliably, while an untested backbencher is shed early. The
      // record edge vs the field (~±4 of effective tally at the extremes) is what makes
      // a sitting Chancellor stop going 0-for and a fluke run stop happening.
      const rivalIds = Object.keys(tallies).filter((id) => id !== 'player');
      const recordEdge = clamp(
        (leadershipRecordScore(state) - (rivalIds.length ? Math.max(40, fieldStrengthScore(state, rivalIds)) : 45)) * 0.14,
        -5, 5
      );
      const effTally = (id: string) =>
        (tallies[id] ?? 0) - (id === 'player' ? PRE_FINAL_HANDICAP - recordEdge : 0);
      const order = Object.keys(tallies).sort((a, b) => effTally(a) - effTally(b));
      const drop = Math.min(dropCountFor(order.length), order.length - 2);
      const eliminated = order.slice(0, drop);

      if (eliminated.includes('player')) {
        // knocked out — endorse a survivor for the rest of the contest (kingmaker)
        recordLoss();
        const survivors = Object.keys(tallies)
          .filter((id) => id !== 'player' && !eliminated.includes(id) && state.characters[id]?.active);
        startBacking(state, rng, state.player.partyId, survivors);
        gain('profile', 2, 'Profile');
        const outText = round === 1
          ? `${flavour} But the first ballot is brutal: you never built the base, and your name is off the list before the contest has properly begun. Your endorsement, though, is suddenly worth having. Whom do you get behind?`
          : `${flavour} It is not enough — you are knocked out at the ${ordinal(round)} ballot, your support draining to the stronger names. But the contest goes on, and a kingmaker can shape who wins. Whom do you get behind?`;
        return { text: outText, deltas };
      }

      // the frontrunner (for the "big faller ≥55% of the leader" endorsement test)
      const frontrunnerTally = Object.entries(tallies).filter(([k]) => k !== 'player')
        .sort((a, b) => b[1] - a[1])[0]?.[1] ?? 0;
      // swing each eliminated rival's backers (mostly to the frontrunner, partly to you)
      const justEliminated: { name: string; swungTo: string }[] = [];
      let bigFaller: { id: string; name: string } | null = null;
      for (const id of eliminated) {
        const pot = Math.max(0, tallies[id] ?? 0);
        // a heavyweight who fell carries a bloc of backers worth bidding for
        if (pot >= 0.55 * frontrunnerTally && (!bigFaller || pot > (tallies[bigFaller.id] ?? 0))) {
          bigFaller = { id, name: characterName(state, id) };
        }
        delete tallies[id];
        const frontId = Object.entries(tallies).filter(([k]) => k !== 'player')
          .sort((a, b) => b[1] - a[1])[0]?.[0];
        // their MPs lean a little to whichever of you shares the fallen one's wing
        const pShare = clamp(0.18 + rng.next() * 0.34 + wingLean(state, id, 'player', frontId), 0.1, 0.55);
        tallies.player += pot * pShare;
        if (frontId) tallies[frontId] += pot * (1 - pShare);
        justEliminated.push({
          name: characterName(state, id),
          swungTo: pShare > 0.45 ? 'you' : characterName(state, frontId ?? ''),
        });
      }

      // momentum read for the tail line + the next round's prompt, and the rolling
      // momentum figure (carried on the contest) that weighs on the members' final:
      // a candidate visibly climbing through the MP rounds arrives with the wind behind them
      const climbedThisRound = (tallies.player ?? 0) > prevPlayerTally + 0.5;
      contest.momentum = clamp(0.6 * contest.momentum + 0.4 * ((tallies.player ?? 0) - prevPlayerTally), -10, 10);

      // advance: another elimination ballot, the members' final, or a walkover
      const remaining = Object.keys(tallies);
      if (remaining.length > 2) {
        const next: ContestState = { ...contest, round: round + 1, mpTally: tallies, justEliminated, prevPlayerTally };
        // when a heavyweight falls, their bloc of backers is up for grabs — an
        // endorsement bid fires (once) before the next ballot, where the player can
        // pledge a job to pull them across
        if (bigFaller && !contest.beatsDone.includes('endorsementBid') && state.characters[bigFaller.id]) {
          const carried: ContestState = { ...next, beatsDone: [...next.beatsDone, 'endorsementBid'] };
          state.forcedQueue.unshift({
            kind: 'leadershipEpisode',
            payload: payloadWith(carried, { beat: 'endorsementBid', fallenId: bigFaller.id, fallenName: bigFaller.name }),
          });
          return {
            text: `${flavour} ${bigFaller.name} is out — and their backers are suddenly the most valuable currency in the contest.`,
            deltas,
          };
        }
        queueContestBallot(state, next);
        const narrow = climbedThisRound
          ? roundPick([
              'The field narrows, and you are climbing through it.',
              'Another name falls and your share grows — the momentum is yours.',
              'The pack thins; you move up as the weak are weeded out.',
            ], round, salt)
          : roundPick([
              'The field narrows.',
              'Another contender drops away and the survivors regroup.',
              'The herd thins; the serious candidates square up for the next round.',
            ], round, salt);
        return { text: `${flavour} ${narrow}`, deltas };
      }
      const finalistId = remaining.find((id) => id !== 'player');
      if (finalistId) {
        const next: ContestState = {
          ...contest, round: round + 1, mpTally: tallies, justEliminated, prevPlayerTally, finalistId,
        };
        // the members' stage is its own campaign arc — hustings, head-to-head, final week
        queueMembersFinal(state, next, finalistId);
        const through = roundPick([
          'You are through to the membership ballot.',
          'It is down to the last two — and now the members decide.',
          'The MPs have done their part; you make the final, and the country votes.',
        ], round, salt);
        return { text: `${flavour} ${through}`, deltas };
      }
      // every rival fell — an unopposed coronation
      makePlayerLeader(state, rng);
      gain('profile', 12, 'Profile');
      const coronation = roundPick([
        'Your last rival withdraws — you are elected unopposed.',
        'The final challenger reads the arithmetic and stands aside. You are crowned without a vote.',
        'No one else will run against these numbers. The crown is yours, uncontested.',
      ], round, salt);
      return { text: `${flavour} ${coronation}`, deltas };
    }

    case 'leadershipBacking': {
      const party = card.payload?.party as PartyId;
      const survivors = [...((card.payload?.survivors as string[]) ?? [])];
      const strengths = { ...((card.payload?.strengths as Record<string, number>) ?? {}) };
      const backing = { ...((card.payload?.backing as Record<string, number>) ?? {}) };
      const backable = (card.payload?.candidateIds as string[]) ?? survivors;
      const round = (card.payload?.round as number) ?? 1;
      const chosen = backable[choiceIndex];
      const salt = contestSalt(state);   // deterministic text rotation, no rng draw

      // tally: a buff to the backed candidate, a SMALLER debuff to the rest, so
      // backing is recoverable (switch and the new pick's buffs offset old debuffs)
      const BACK_GAIN = 12, BACK_LOSS = 5;
      if (chosen) {
        backing[chosen] = (backing[chosen] ?? 0) + BACK_GAIN;
        for (const id of survivors) if (id !== chosen) backing[id] = (backing[id] ?? 0) - BACK_LOSS;
      }
      const chosenName = chosen ? characterName(state, chosen) : 'no one';

      // kingmaker: a small, seniority-scaled lift to the player's pick — tilts but
      // never decides the contest
      const king = 2 + (state.player.stats.partyStanding > 60 ? 3 : 0) + (playerTier(state) >= 4 ? 2 : 0);
      const eff = (id: string) => (strengths[id] ?? 0) + (id === chosen ? king : 0);

      // knock out the weakest survivor
      let remaining = [...survivors];
      if (remaining.length > 2) {
        const weakest = remaining.reduce((a, b) => (eff(a) <= eff(b) ? a : b));
        remaining = remaining.filter((id) => id !== weakest);
        // drop the eliminated candidate from the tallies so next round's MP counts
        // re-apportion the party's seats over the SURVIVORS only — their backers
        // redistribute, and the displayed totals still sum to the party's seats
        delete strengths[weakest];
        delete backing[weakest];
        // and lean a little to whoever is left from the fallen candidate's own wing
        const wing = wingOfId(state, weakest);
        const kin = wing ? remaining.filter((id) => wingOfId(state, id) === wing) : [];
        if (kin.length < remaining.length) for (const id of kin) strengths[id] = (strengths[id] ?? 0) + 2;
      }

      if (remaining.length > 2) {
        state.forcedQueue.unshift({
          kind: 'leadershipBacking',
          payload: { party, survivors: remaining, strengths, backing, round: round + 1 },
        });
        // whether the player's pick is the one out in front colours the line, and the
        // round number rotates the phrasing so backing two ballots running differs
        const pickLeading = chosen ? remaining.reduce((a, b) => (eff(a) >= eff(b) ? a : b)) === chosen : false;
        const backText = pickLeading
          ? roundPick([
              `You throw your weight behind ${chosenName}, and the bandwagon grows — your candidate tops the count as the weakest hopeful is eliminated.`,
              `${chosenName} has the momentum, and your backing adds to it. Another name falls and the field narrows in your favour.`,
              `You back ${chosenName}, the front-runner, and the smart money agrees: the laggard drops out and the contest tightens to the serious names.`,
            ], round, salt)
          : roundPick([
              `You get behind ${chosenName}, the underdog. A weaker name falls away, but your pick still has ground to make up.`,
              `You back ${chosenName} against the run of play; one hopeful is eliminated and the contest grinds to the next ballot.`,
              `Backing ${chosenName} is a gamble — they trail the leader — but the field thins as the no-hopers are weeded out.`,
            ], round, salt);
        return { text: backText, deltas };
      }

      // the final two go to the membership (or a single survivor walks it)
      let winnerId: string;
      if (remaining.length === 2) {
        const [a, b] = remaining;
        // the rare Leadsom/May moment mirrors on the NPC side too — occasionally the
        // stronger finalist implodes and withdraws, handing it to the other
        if (rng.chance(0.03)) {
          const strong = eff(a) >= eff(b) ? a : b;
          const other = strong === a ? b : a;
          if (state.characters[strong]) state.characters[strong].active = false;
          winnerId = other;
          state.history.push({
            kind: 'event', date: state.day,
            headline: `${characterName(state, strong)} dramatically withdraws from the leadership race`,
          });
        } else {
          winnerId = eff(a) + rng.normal(0, 7) >= eff(b) + rng.normal(0, 7) ? a : b;
        }
      } else {
        winnerId = remaining[0];
      }

      resolveNpcLeadership(state, rng, party, winnerId);

      if (party === state.player.partyId) {
        // the new leader's warmth reflects how loyally the player backed them
        const rel = getRelationship(state, 'leader');
        if (rel && rel.characterId === winnerId) {
          rel.value = clamp(rel.value + (backing[winnerId] ?? 0), -100, 100);
        }
        // realise the tally against any tracked relationship that was in the field
        for (const kind of ['rival', 'ally', 'mentor'] as RelationshipKind[]) {
          const r = getRelationship(state, kind);
          if (r && r.characterId !== winnerId && backing[r.characterId] !== undefined) {
            adjustRelationship(state, kind, Math.round((backing[r.characterId] as number) * 0.5));
          }
        }
      }

      const winnerName = characterName(state, winnerId);
      const backedWinner = (backing[winnerId] ?? 0) > 0;
      // a strongly-backed winner is warmer than a late convert; a backed loser leaves
      // more to repair than a neutral one — the copy reflects how loyal the player was
      const loyalty = backing[winnerId] ?? 0;
      gain('partyStanding', backedWinner ? 3 : -1, 'Standing');
      const resultText = backedWinner
        ? (loyalty >= BACK_GAIN * 2
            ? `${winnerName} takes the crown — and does not forget that you were there from the first ballot, when it mattered. A debt like that is banked for the next reshuffle.`
            : `${winnerName} takes the crown, and remembers, warmly, that you came across in time. A friend at the top is worth a great deal.`)
        : (loyalty < -BACK_GAIN
            ? `${winnerName} takes the crown — and knows exactly how hard you campaigned for the other side. The new leader's office will be a cold place for you for a while.`
            : `${winnerName} takes the crown. You hedged, and the new leader noticed. Not an enemy, but not yet a friend — there are fences to mend.`);
      return { text: resultText, deltas };
    }

    case 'leadershipEpisode': {
      const contest = contestFrom(state, card.payload);
      const beat = (card.payload?.beat as string) ?? 'launch';
      const salt = contestSalt(state);
      const setBank = (delta: number) => { contest.memberBank = clamp(contest.memberBank + delta, 0, 100); if (delta) push('Members', Math.round(delta)); };
      const setMomentum = (delta: number) => { contest.momentum = clamp(contest.momentum + delta, -10, 10); };
      // queue whatever card was waiting behind this episode: ballot 1 after the launch,
      // otherwise the ballot the sequencer deferred (carrying any members'-final routing)
      const proceed = () => {
        // a two-horse race skips the elimination ballots entirely — after the launch it
        // is straight into the members' campaign arc between the two candidates
        if (contest.shape === 'twoHorse' && contest.finalistId) {
          queueMembersFinal(state, { ...contest, round: 2 }, contest.finalistId);
          return;
        }
        const extra = (card.payload?.pendingBallot as Record<string, unknown>) ?? {};
        state.forcedQueue.unshift({ kind: 'leadershipBallot', payload: payloadWith(contest, extra) });
      };

      if (beat === 'endorsementBid') {
        const fallenId = card.payload?.fallenId as string;
        const fallenName = characterName(state, fallenId);
        const frontEntry = Object.entries(contest.mpTally).filter(([id]) => id !== 'player')
          .sort((a, b) => b[1] - a[1])[0];
        const frontId = frontEntry?.[0];
        let text = '';
        if (choiceIndex === 0 || choiceIndex === 1) {
          const officeId: OfficeId = choiceIndex === 0 ? 'sos_treasury' : 'sos_foreign';
          const officeName = choiceIndex === 0 ? 'the Exchequer' : 'the Foreign Office';
          const swing = (choiceIndex === 0 ? 10 : 6) + rng.int(0, 4);
          // pull the fallen candidate's bloc across from the frontrunner to you
          contest.mpTally.player = (contest.mpTally.player ?? 0) + swing;
          if (frontId) contest.mpTally[frontId] = Math.max(0, (contest.mpTally[frontId] ?? 0) - swing);
          push('Support', swing);
          if (fallenId) addPledge(state, fallenId, officeId, 'endorsement', 'made');
          text = `You get ${fallenName} on the phone and offer them ${officeName}. Within the hour their people are briefing that they are with you — and ${swing} MPs move with them. The promise is made; the bill comes later.`;
        } else {
          if (frontId) contest.mpTally[frontId] = (contest.mpTally[frontId] ?? 0) + 2;
          text = `You keep your hands clean and your promises unmade. ${fallenName}'s people drift to ${characterName(state, frontId ?? '')} — a bloc you could have had, gone. Principled, or naive; the tea room can't decide.`;
        }
        // resume the contest — the next scripted beat (if any) then the next ballot
        queueContestBallot(state, contest);
        return { text, deltas };
      }
      // ---- the members' campaign arc ----
      const finalistName = characterName(state, contest.finalistId ?? '');
      if (beat === 'alsoRans') {
        contest.beatsDone = [...contest.beatsDone, 'alsoRans'];
        let text = '';
        if (choiceIndex === 0) {
          // the grandees: solid bank, MP-friendly, but the base sniffs a stitch-up
          setBank(3 + rng.int(0, 4)); gain('partyStanding', 2, 'Standing');
          text = 'You dine the grandees and win their blessing. Their endorsements land with a thud of gravitas — and a faint whiff of the establishment closing ranks.';
        } else if (choiceIndex === 1) {
          // the grassroots: bank-heavy, amplified for the change candidate
          const laneBoost = contest.lane === 'change' ? 3 : 0;
          setBank(4 + rng.int(0, 4) + laneBoost); gain('profile', 2, 'Profile');
          text = 'You go straight to the activists — the ones who actually knock the doors. They come across loudly, and the momentum in the halls is unmistakable.';
        } else {
          // above it: small, principled
          setBank(rng.int(0, 2)); gain('integrity', 2, 'Integrity');
          text = 'You decline to trade jobs for endorsements, and let the also-rans jump whichever way they like. Dignified — and the blocs mostly drift to your opponent.';
        }
        state.forcedQueue.unshift({ kind: 'leadershipEpisode', payload: payloadWith(contest, { beat: 'hustings' }) });
        return { text, deltas };
      }
      if (beat === 'hustings') {
        contest.beatsDone = [...contest.beatsDone, 'hustings'];
        let text = '';
        if (choiceIndex === 0) {
          // grind: reliable bank, a touch of momentum
          setBank(2 + rng.int(0, 3)); setMomentum(1); gain('constituencyApproval', 2, 'Approval');
          text = 'You do the miles — every draughty hall, every raffle, every selfie. It is exhausting and it works: the members warm to someone who bothered to show up.';
        } else if (choiceIndex === 1) {
          // targeted: efficient bank
          setBank(2 + rng.int(0, 5));
          text = 'You go where the members are, not where the cameras are. A leaner tour, but the numbers where it counts tick your way.';
        } else {
          // protect the lead: small, safe
          setBank(rng.int(0, 3));
          text = 'You keep it tight and make no mistakes, protecting what you have. Safe — though a contest is rarely won by playing not to lose.';
        }
        state.forcedQueue.unshift({
          kind: 'leadershipEpisode',
          payload: payloadWith(contest, { beat: 'moment', moment: state.day % CONTEST_MOMENTS.length }),
        });
        return { text, deltas };
      }
      if (beat === 'moment') {
        contest.beatsDone = [...contest.beatsDone, 'moment'];
        const choice = momentOf(card.payload).choices[choiceIndex];
        const outcome = choice.bad && !rng.chance(choice.chance ?? 1) ? choice.bad : choice.good;
        setBank(rng.int(outcome.members[0], outcome.members[1]));
        if (outcome.stat) gain(outcome.stat[0], outcome.stat[1], STAT_LABELS[outcome.stat[0]] ?? outcome.stat[0]);
        state.forcedQueue.unshift({ kind: 'leadershipEpisode', payload: payloadWith(contest, { beat: 'headToHead' }) });
        return { text: outcome.text.replace(/\{rival\}/g, finalistName), deltas };
      }
      if (beat === 'headToHead') {
        contest.beatsDone = [...contest.beatsDone, 'headToHead'];
        let text = '';
        if (choiceIndex === 0) {
          // attack — a knockout or a backfire
          if (rng.chance(0.5)) {
            setBank(7 + rng.int(0, 6)); setMomentum(2); gain('profile', 3, 'Profile');
            text = `You corner ${finalistName} on the one question they cannot answer, and the hall knows it. The knockout everyone will be talking about.`;
          } else {
            setBank(-(5 + rng.int(0, 5))); setMomentum(-2);
            text = `You come out swinging and miss. ${finalistName} stays calm, you look aggressive, and the room's sympathy drifts to them.`;
          }
        } else if (choiceIndex === 1) {
          setBank(1 + rng.int(0, 4)); gain('competence', 2, 'Competence');
          text = 'You stay measured and prime-ministerial while the format tries to goad you. No knockout, but you leave looking like the grown-up.';
        } else {
          // court the hall directly
          if (rng.chance(0.6)) {
            setBank(5 + rng.int(0, 5)); gain('profile', 2, 'Profile');
            text = 'You ignore the moderator and the opponent and talk straight to the members in the hall. It is a little demagogic, and they love it.';
          } else {
            setBank(-(2 + rng.int(0, 3)));
            text = 'You play to the gallery, but it reads as evasive — the undecideds wanted answers, not applause lines.';
          }
        }
        state.forcedQueue.unshift({ kind: 'leadershipEpisode', payload: payloadWith(contest, { beat: 'finalWeek' }) });
        return { text, deltas };
      }
      if (beat === 'finalWeek') {
        contest.beatsDone = [...contest.beatsDone, 'finalWeek'];
        // the postal votes are in — late swings weigh only half at the verdict
        contest.postalLock = true;
        let text = '';
        if (choiceIndex === 0) {
          setBank(rng.int(-3, 8)); setMomentum(1); gain('profile', 2, 'Profile');
          text = 'You close on a high — a barnstormer of a rally, the base roaring. Whether the late deciders were watching is another matter.';
        } else if (choiceIndex === 1) {
          setBank(rng.int(0, 5)); gain('competence', 2, 'Competence');
          text = 'You close soberly and seriously, a closing argument aimed squarely at the last few waverers. No fireworks — just reassurance.';
        } else {
          setBank(2 + rng.int(0, 3));
          text = 'You put the campaign into the phones and the doorsteps, chasing every last ballot. Unglamorous, and exactly what wins the tight ones.';
        }
        // the rare Leadsom/May moment — the finalist implodes and withdraws, handing it
        // to the player mid-campaign. Very rare (2–4%), a touch likelier vs a weak or
        // maverick opponent.
        const finalist = state.characters[contest.finalistId ?? ''];
        const wp = clamp(
          0.02 + (finalist?.traits.includes('maverick') ? 0.015 : 0) + ((finalist?.competence ?? 60) < 45 ? 0.01 : 0),
          0.02, 0.045
        );
        if (finalist && rng.chance(wp)) {
          state.history.push({ kind: 'leadershipContest', date: state.day, won: true, partyId: state.player.partyId });
          state.history.push({
            kind: 'event', date: state.day,
            headline: `${finalist.name} withdraws from the leadership race; ${state.player.name} wins unopposed`,
          });
          makePlayerLeader(state, rng);
          gain('profile', 12, 'Profile');
          gain('partyStanding', 6, 'Standing');
          finalist.active = false;
          reconcileBenchSeats(state, rng);
          const leaderRole = playerLeaderRole(state);
          const closer = leaderRole === 'pm' ? ' You walk into Number 10 by default.'
            : leaderRole === 'lo' ? ' You lead the opposition, handed the job in the strangest of ways.' : '';
          return {
            text: `${text} And then, extraordinarily, it is over before the votes are counted: ${finalist.name} withdraws, their campaign imploding in the final days. There is no one left to beat.${closer}`,
            deltas,
          };
        }
        // otherwise the members deliver their verdict
        state.forcedQueue.unshift({
          kind: 'leadershipBallot',
          payload: payloadWith(contest, { finalRound: true, finalistId: contest.finalistId }),
        });
        return { text: `${text} The ballots are cast. Now the count.`, deltas };
      }

      if (beat === 'launch') {
        contest.beatsDone = [...contest.beatsDone, 'launch'];
        let text = '';
        if (choiceIndex === 1) {
          contest.lane = 'change';
          setBank(3);
          gain('profile', 3, 'Profile');
          text = 'You pitch yourself as the clean break — the candidate of change. The membership leans in; the establishment reaches for the smelling salts.';
        } else if (choiceIndex === 2) {
          contest.lane = 'unity';
          setBank(1);
          contest.mpTally.player = (contest.mpTally.player ?? 50) + 1;
          gain('partyStanding', 1, 'Standing');
          text = 'You run to heal, not to divide — a big-tent pitch that asks both wings to come inside. Worthy, if a little bloodless.';
        } else {
          contest.lane = 'continuity';
          contest.mpTally.player = (contest.mpTally.player ?? 50) + 2;
          push('Support', 2);
          text = 'You offer a safe pair of hands: steady, experienced, no surprises. The parliamentary party exhales; the activists want more.';
        }
        proceed();
        return { text, deltas };
      }

      if (beat === 'debate') {
        // the change candidate is at home on the debate stage; a bigger swing either way
        const laneBoost = contest.lane === 'change' ? 2 : 0;
        let text = '';
        if (choiceIndex === 0) {
          // attack — a genuine breakout or a blunder
          if (rng.chance(0.5)) {
            const swing = 8 + rng.int(0, 6) + laneBoost;
            setBank(swing); setMomentum(2); gain('profile', 4, 'Profile');
            text = roundPick([
              'You go for the jugular and land it clean. The clip is everywhere by morning — this is your breakout moment.',
              'You take the fight to the front-runner and win the exchange in front of millions. The room, and the country, notices.',
            ], 1, salt);
          } else {
            const swing = -(6 + rng.int(0, 6)) + laneBoost;
            setBank(swing); setMomentum(-2); gain('profile', 2, 'Profile');
            text = roundPick([
              'The attack looks rehearsed and a touch desperate; the moderator lets your opponent bat it away, and the sketch-writers are cruel.',
              'You overreach, and it shows. A promising line collapses into a soundbite that follows you all week — the wrong kind of viral.',
            ], 1, salt);
          }
        } else if (choiceIndex === 1) {
          setBank(rng.int(0, 4) + laneBoost); setMomentum(1);
          gain('competence', 2, 'Competence');
          text = 'You stay above the fray, prime-ministerial and unruffled. No fireworks, but nobody watching doubts you could do the job.';
        } else {
          if (rng.chance(0.6)) {
            setBank(5 + rng.int(0, 5) + laneBoost); setMomentum(1); gain('profile', 3, 'Profile');
            text = 'The line you rehearsed in the mirror lands perfectly. The audience laughs, your opponent flushes, and the highlight reel writes itself.';
          } else {
            setBank(-(3 + rng.int(0, 4))); gain('profile', 1, 'Profile');
            text = 'The zinger dies on delivery — a beat too slow, a touch too pleased with itself. The silence in the studio is its own verdict.';
          }
        }
        proceed();
        return { text, deltas };
      }

      // scrutiny — a members'-appeal hit that scales with how chequered the record is
      const angles = scrutinyAngles(state);
      const damage = 2 + 3 * angles.length;
      let text = '';
      if (choiceIndex === 0) {
        // own it — contrition halves the hit and earns a little integrity
        setBank(-damage * 0.5);
        gain('integrity', 2, 'Integrity');
        text = angles.length
          ? 'You get ahead of it: a frank word to camera, no excuses. The contrition draws the sting, and the story burns out faster than your rivals hoped.'
          : 'You address the manufactured row head-on and briskly. There was never much there, and your calm handling puts it to bed.';
      } else if (choiceIndex === 1) {
        // brazen it out — full hit, but defiance can play with a section of the base
        setBank(-damage);
        if (rng.chance(0.5)) { gain('profile', 3, 'Profile'); }
        text = angles.length
          ? 'You give them nothing — no apology, no retreat. Half the membership admires the steel; the other half files it away, and the papers keep digging.'
          : 'You refuse to dignify it, and mostly that works — though a whiff of arrogance lingers where a straight answer would have done.';
      } else {
        // counter-attack the press — high variance
        if (rng.chance(0.5)) {
          setBank(-damage * 0.4); gain('profile', 4, 'Profile');
          text = 'You turn on your inquisitors and make the story about them. It is bravura stuff; the base roars, and the pack backs off — for now.';
        } else {
          setBank(-damage * 1.3); setMomentum(-2);
          text = 'Picking a fight with the media was a mistake. You look rattled, the row doubles in size, and now you are the story for all the wrong reasons.';
        }
      }
      proceed();
      return { text, deltas };
    }

    case 'leadershipNomination': {
      const mode = (card.payload?.mode as string) ?? 'squeeze';
      const party = state.player.partyId;
      // resign the front bench when entering a real contest (as when standing)
      const resignToRun = () => {
        if (state.player.officeId && !playerIsLeader(state)) {
          stripOffice(state, rng, 'resigned');
          state.history.push({
            kind: 'event', date: state.day,
            headline: `${state.player.name} resigns from the front bench to stand for the leadership`,
          });
        }
      };

      if (mode === 'squeeze') {
        const challengerId = card.payload?.challengerId as string;
        const challenger = characterName(state, challengerId);
        const favourChoice = (state.player.favours ?? []).length > 0;
        const lastIndex = card.choices.length - 1;
        // "let them stand" — a real two-horse contest, with a legitimacy bonus
        if (choiceIndex === lastIndex) {
          const baseTally = Math.round(leadershipBaseSupport(state));
          resignToRun();
          gain('profile', 6, 'Profile');
          gain('integrity', 2, 'Integrity');
          beginPlayerContest(state, rng, party, [challengerId], 'twoHorse', { legitimacy: true, baseTally });
          return {
            text: `You could have strangled it in the cradle, but you don't. "Let the party choose," you say — and mean it. ${challenger} will get their contest, and if you win it, you will win it clean.`,
            deltas,
          };
        }
        // "call in a favour" (only present when a favour is banked) — a clean coronation
        if (favourChoice && choiceIndex === 1) {
          const favours = state.player.favours ?? [];
          const kind = card.payload?.favourKind as RelationshipKind | undefined;
          let fi = kind ? favours.findIndex((f) => f.kind === kind) : 0;
          if (fi < 0 && favours.length > 0) fi = 0;
          const debtor = fi >= 0 ? characterName(state, favours[fi].characterId) : 'an old friend';
          if (fi >= 0) favours.splice(fi, 1);
          makePlayerLeader(state, rng, { softMandate: true });
          gain('profile', 10, 'Profile');
          return {
            text: `A quiet word from ${debtor} in the right ears, and ${challenger}'s support evaporates overnight. By Friday no one else has the numbers to stand. You are leader — unopposed, if not quite untested.`,
            deltas,
          };
        }
        // "move fast" — a lock-up that usually works, but a botched squeeze forces a fight
        if (rng.chance(0.75)) {
          makePlayerLeader(state, rng, { softMandate: true });
          gain('profile', 8, 'Profile');
          gain('partyStanding', 4, 'Standing');
          return {
            text: `You move before anyone else can. By the time nominations close, ${challenger} can't find the signatures, and the returning officer has only one name. A coronation — swift, ruthless, and yours.`,
            deltas,
          };
        }
        const baseTally = Math.round(leadershipBaseSupport(state));
        resignToRun();
        gain('profile', 6, 'Profile');
        beginPlayerContest(state, rng, party, [challengerId], 'twoHorse', { baseTally });
        return {
          text: `The squeeze fails. ${challenger} scrapes the nominations together at the eleventh hour and forces a contest — and now the party mutters that you tried to deny them a say. You will have to win it after all.`,
          deltas,
        };
      }

      if (mode === 'short') {
        const candidateIds = ((card.payload?.candidateIds as string[]) ?? []).filter((id) => state.characters[id]?.active);
        const need = card.payload?.need as number;
        const play = ((card.payload?.plays as string[]) ?? [])[choiceIndex];
        const members = chamberOf(state.arena).members;
        const { favour, broker } = nominationPlays(state, card.payload);
        if (!play || (play === 'favour' && !favour) || (play === 'promise' && !broker)) {
          gain('partyStanding', -3, 'Standing');
          startBacking(state, rng, party, candidateIds);
          return {
            text: `You issue a short statement about unity and the good of the party. Nobody believes it, but nobody has to see the number either. ${candidateIds.length > 1
              ? 'The contest goes on without you, and everyone still in it would like your support.'
              : 'That leaves one name on the ballot, and by teatime it is the name of the leader.'}`,
            deltas,
          };
        }
        const gained = nominationPush(state, rng, play as 'favour' | 'promise');
        let line: string;
        if (play === 'favour') {
          const favours = state.player.favours!;
          favours.splice(favours.indexOf(favour!), 1);
          line = `${characterName(state, favour!.characterId)} remembers what they owe you and spends an evening on the telephone.`;
        } else {
          addPledge(state, broker!.id, broker!.officeId, 'nomination', 'made');
          gain('integrity', -2, 'Integrity');
          line = `${characterName(state, broker!.id)} hears you out, names the job before you can, and goes to find their friends.`;
        }
        const have = (card.payload?.have as number) + gained;
        const next = {
          ...card.payload, have,
          usedFavour: card.payload?.usedFavour === true || play === 'favour',
          promised: card.payload?.promised === true || play === 'promise',
        };
        if (have >= need) {
          gain('profile', 6, 'Profile');
          launchCandidacy(
            state, rng, candidateIds, (card.payload?.shape as ContestState['shape']) ?? 'standard',
            card.payload?.support as number
          );
          return {
            text: `${line} It brings in ${gained} more, and that is enough: ${have} names, ${need} needed, and the papers go in with an hour to spare. You are on the ballot.`,
            deltas,
          };
        }
        const left = nominationPlays(state, next);
        if (left.favour || left.broker) {
          state.forcedQueue.unshift({ kind: 'leadershipNomination', payload: next });
          return { text: `${line} It brings in ${gained} more. You now have ${have}, and you still need ${need}.`, deltas };
        }
        // counted out: no ballot, no defeat on the record, but everyone saw
        gain('partyStanding', -8, 'Standing');
        gain('profile', -2, 'Profile');
        startBacking(state, rng, party, candidateIds);
        return {
          text: `${line} It brings in ${gained} more, and it is not enough. Nominations close with ${have} ${members} on your list and ${need} needed. ${candidateIds.length > 1
            ? 'The chair reads out the names of those who will go forward, and yours is not among them.'
            : 'The chair reads out the only name to go forward, which makes it the name of the new leader.'}`,
          deltas,
        };
      }

      // scramble — an NPC heir is locking up; the player fights, endorses, or stands aside
      const heirId = card.payload?.heirId as string;
      const heir = characterName(state, heirId);
      if (choiceIndex === 0) {
        // fight for a place on the ballot — the underdog's uphill battle
        const { winChance } = leadershipContestScore(state, [heirId]);
        const chance = clamp(winChance, 0.25, 0.75);
        if (rng.chance(chance)) {
          const baseTally = Math.round(leadershipBaseSupport(state));
          resignToRun();
          gain('profile', 5, 'Profile');
          beginPlayerContest(state, rng, party, [heirId], 'twoHorse', { baseTally });
          return {
            text: `You refuse to be shut out. A frantic week of phone calls and favours drags your nomination over the line — and suddenly the coronation is a contest. ${heir} did not see you coming.`,
            deltas,
          };
        }
        // fell short — the heir is crowned; no ballot loss recorded (you never made it)
        resolveNpcLeadership(state, rng, party, heirId);
        gain('profile', 2, 'Profile');
        gain('partyStanding', -2, 'Standing');
        return {
          text: `You throw everything at it and fall just short of the nominations. ${heir} is crowned, and you are left explaining to the cameras why you bothered. Still — the party saw you try.`,
          deltas,
        };
      }
      if (choiceIndex === 1) {
        // endorse early — a friend in the new leader, and a job pledged in return
        resolveNpcLeadership(state, rng, party, heirId);
        adjustRelationship(state, 'leader', 12);
        push('Leader', 12);
        gain('partyStanding', 2, 'Standing');
        const newLeaderId = getRelationship(state, 'leader')?.characterId;
        if (newLeaderId && newLeaderId !== 'player') {
          addPledge(state, newLeaderId, 'sos_home', 'nomination', 'received');
        }
        return {
          text: `You read the arithmetic and get out in front of it: your endorsement, given early and warmly, is worth more than a doomed campaign. ${heir} takes the crown — and, quietly, promises you a place at the top table for your loyalty.`,
          deltas,
        };
      }
      // stand aside and bank a favour from the incoming leader
      resolveNpcLeadership(state, rng, party, heirId);
      const newLeaderId = getRelationship(state, 'leader')?.characterId;
      if (newLeaderId && newLeaderId !== 'player') {
        (state.player.favours ??= []).push({
          kind: 'leader', characterId: newLeaderId,
          note: 'owes you for standing aside in the leadership contest',
        });
      }
      gain('integrity', 3, 'Integrity');
      return {
        text: `You keep your powder dry. No grand gestures, no doomed run — just a private understanding with ${heir} that a debt has been banked. The crown is theirs; the favour is yours, for when it counts.`,
        deltas,
      };
    }

    case 'pmReshuffle': {
      const inGov = playerInGovernment(state);
      const side = inGov ? 'cabinet' : 'shadowCabinet';
      const party = state.player.partyId;
      // seats just filled to honour a contest debt are protected — this reshuffle must
      // not sack the very minister the player was told they had paid
      const honoured = (card.payload?.honouredOffices as OfficeId[] | undefined) ?? [];
      // a coalition partner's ministers are theirs to keep — don't reshuffle them
      const posts = state.government[side].filter((p) =>
        p.characterId !== 'player' && state.characters[p.characterId]?.partyId === party
        && !honoured.includes(p.officeId));
      const titleOf = (officeId: OfficeId) =>
        inGov ? OFFICES[officeId].title : OFFICES[officeId].shadowTitle;
      const headline = (text: string) =>
        state.history.push({ kind: 'event', date: state.day, headline: text });

      // step one of a reshuffle that carries contest debts: settle the IOUs, then queue
      // the ordinary reshuffle card so the player still chooses how to shape the bench
      const pledgeStep = card.payload?.pledgeStep === true;
      if (pledgeStep && (choiceIndex === 0 || choiceIndex === 1)) {
        const madePledges = (state.player.promises ?? []).filter(
          (p) => p.direction === 'made' && state.characters[p.characterId]?.active
        );
        // seats filled to pay a debt are OFF-LIMITS to the reshuffle that follows —
        // otherwise the second card could sack the very minister you just paid
        const honouredOffices: OfficeId[] = [];
        if (choiceIndex === 0) {
          // honour: appoint each pledge-holder to the office you promised them
          const appointed: string[] = [];
          for (const p of madePledges) {
            if (!benchOffices(state).includes(p.officeId)) continue;
            // vacates any seat they already hold, so paying a debt to a sitting
            // minister never leaves them double-booked
            seatCharacter(state, rng, side, party, p.officeId, p.characterId);
            honouredOffices.push(p.officeId);
            appointed.push(`${characterName(state, p.characterId)} to ${titleOf(p.officeId)}`);
          }
          // debts cleared
          state.player.promises = (state.player.promises ?? []).filter((p) => p.direction !== 'made');
          adjustRelationship(state, 'ally', 10);
          push('Ally', 10);
          gain('integrity', 3, 'Integrity');
          state.history.push({
            kind: 'event', date: state.day,
            headline: `${state.player.name} honours the deals struck during the leadership contest`,
          });
          if (inGov) reshuffleNpcDeputyPm(state, rng);
          // step two: the ordinary reshuffle, with the debt-paid seats protected
          state.forcedQueue.push({ kind: 'pmReshuffle', payload: { pledgesSettled: true, honouredOffices } });
          return {
            text: appointed.length
              ? `You pay your debts in full: ${appointed.join('; ')}. It is not the cabinet you would have picked on merit — but a leader who honours their word banks a loyalty that outlasts any single reshuffle.`
              : 'You honour the deals you struck — the offices go where you promised. Not the team of your dreams, but your word is your bond, and the party notes it.',
            deltas,
          };
        }
        // break: tear up the IOUs
        state.player.flags._brokenPromises = (((state.player.flags._brokenPromises as number) ?? 0) + 1);
        const jilted = madePledges
          .map((p) => state.characters[p.characterId])
          .filter((c): c is Character => !!c)
          .sort((a, b) => (b.officeId ? OFFICES[b.officeId].tier : 0) - (a.officeId ? OFFICES[a.officeId].tier : 0))[0];
        if (jilted) {
          const rivalRel = state.relationships.find((r) => r.kind === 'rival');
          if (rivalRel) { rivalRel.characterId = jilted.id; rivalRel.value = -35; }
        }
        state.player.promises = (state.player.promises ?? []).filter((p) => p.direction !== 'made');
        adjustRelationship(state, 'ally', -6);
        push('Ally', -6);
        gain('profile', 2, 'Profile');
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} breaks the promises made to win the leadership`,
        });
        if (inGov) reshuffleNpcDeputyPm(state, rng);
        // step two: the ordinary reshuffle (nothing was promised, so nothing to protect)
        state.forcedQueue.push({ kind: 'pmReshuffle', payload: { pledgesSettled: true } });
        return {
          text: jilted
            ? `You tear up the IOUs. The jobs you promised go to people you actually rate, and ${jilted.name} — passed over, publicly humiliated — becomes exactly the enemy you would expect. "They gave me their word," they tell anyone who will listen. Everyone listens.`
            : 'You break the deals and build the bench you want. Cleaner on paper — but a reputation for breaking your word is a debt of its own, and it always comes due.',
          deltas,
        };
      }
      // the base card carries only the reshuffle tilts now — no honour/break offset
      const baseIndex = choiceIndex;

      const text = (() => {
        if (baseIndex === 3) {
          // unity — bring the beaten finalist into a great office and reset the rivalry
          const defeatedId = state.player.flags._defeatedFinalistId as string | undefined;
          const defeated = defeatedId ? state.characters[defeatedId] : undefined;
          delete state.player.flags._defeatedFinalistId;
          if (defeated?.active) {
            // the Foreign Office is the usual olive branch, but if it was just handed
            // over to pay a contest debt, reach for another great office instead
            const officeId: OfficeId = !honoured.includes('sos_foreign')
              ? 'sos_foreign'
              : (GREAT_OFFICES.find((o) => !honoured.includes(o)) ?? 'sos_foreign');
            // vacates any seat the rival already holds — bringing a sitting minister
            // into the tent must not duplicate them across two posts
            seatCharacter(state, rng, side, party, officeId, defeated.id);
            const rivalRel = state.relationships.find((r) => r.kind === 'rival');
            if (rivalRel && rivalRel.characterId === defeated.id) rivalRel.value = clamp(rivalRel.value + 25, -100, 100);
            adjustRelationship(state, 'ally', 4);
            push('Ally', 4);
            gain('integrity', 3, 'Integrity');
            headline(`${defeated.name}, ${state.player.name}'s defeated leadership rival, brought into the ${inGov ? 'cabinet' : 'shadow cabinet'} as ${titleOf(officeId)}`);
            return `You do the magnanimous thing and hand ${defeated.name} — the rival you just beat — a great office. Keep your friends close, the saying goes. The party, weary of the contest, exhales with relief.`;
          }
          return 'You reach out to bring your defeated rival into the fold, but they have already made other plans — the wound, it seems, is still too raw.';
        }
        if (baseIndex === 0) {
          // loyalists in, competence be damned
          for (const post of rng.shuffle(posts).slice(0, 2)) {
            const old = state.characters[post.characterId];
            if (old) old.officeId = null;
            const fresh = newFrontbencher(state, rng, party, post.officeId);
            fresh.competence = Math.round(clamp(rng.normal(50, 8), 30, 75));
            fresh.traits = ['loyal', rng.chance(0.5) ? 'dull' : 'fixer'];
            post.characterId = fresh.id;
            headline(`${fresh.name}, a close ${state.player.name} ally, appointed ${titleOf(post.officeId)}`);
          }
          adjustRelationship(state, 'ally', 8);
          adjustRelationship(state, 'rival', -6);
          push('Ally', 8);
          push('Rival', -6);
          gain('partyStanding', 3, 'Standing');
          applyPollingShock(state, party, -0.2);
          return 'The team around the table is now unmistakably yours — government by people who answer your texts. The sketch writers reach for "chumocracy"; the excluded factions retreat to the tearoom to begin the long, patient work of resenting you.';
        }
        if (baseIndex === 1) {
          // big tent: bring in talented critics
          const post = rng.shuffle(posts)[0];
          if (post) {
            const old = state.characters[post.characterId];
            if (old) old.officeId = null;
            const critic = newFrontbencher(state, rng, party, post.officeId);
            critic.competence = Math.round(clamp(rng.normal(66, 8), 50, 90));
            critic.traits = ['ambitious', rng.chance(0.5) ? 'maverick' : 'principled'];
            post.characterId = critic.id;
            headline(`${critic.name}, a prominent internal critic, brought into the fold as ${titleOf(post.officeId)}`);
          }
          adjustRelationship(state, 'rival', 8);
          push('Rival', 8);
          gain('integrity', 3, 'Integrity');
          applyPollingShock(state, party, 0.2);
          return 'You hand your critics serious jobs, on the ancient theory about tents and the direction of urination. The commentariat calls it confident; the appointees, disarmed and slightly suspicious, start being useful.';
        }
        // sack the weakest, promote talent
        const weakest = state.characters[card.payload?.weakestId as string];
        const weakPost = weakest ? posts.find((p) => p.characterId === weakest.id) : undefined;
        if (weakest && weakPost) {
          weakest.officeId = null;
          const fresh = newFrontbencher(state, rng, party, weakPost.officeId);
          fresh.competence = Math.round(clamp(rng.normal(68, 7), 55, 92));
          weakPost.characterId = fresh.id;
          headline(`${weakest.name} sacked; rising star ${fresh.name} appointed ${titleOf(weakPost.officeId)}`);
        }
        const backfire = rng.chance(0.3);
        applyPollingShock(state, party, backfire ? -0.2 : 0.35);
        gain('competence', 2, 'Competence');
        if (backfire) {
          adjustRelationship(state, 'rival', -4);
          push('Rival', -4);
          return `${weakest?.name ?? 'The departed minister'} does not go quietly: a wounded interview on the Sunday shows, a pointed resignation letter "released to friends". The refresh was right — the handling, the papers agree, was not.`;
        }
        return 'Ruthless, swift, and — crucially — correct. The commentators call it a government with renewed purpose, and the new appointment is hailed as inspired. Somewhere, your old mentor smiles at the headlines.';
      })();

      // a PM remaking the cabinet may add, drop or move their deputy
      if (inGov) reshuffleNpcDeputyPm(state, rng);
      return { text, deltas };
    }

    case 'playerReshuffle': {
      const inGov = playerInGovernment(state);
      const side = inGov ? 'cabinet' : 'shadowCabinet';
      const party = state.player.partyId;
      const headline = (t: string) => state.history.push({ kind: 'event', date: state.day, headline: t });
      const hasTargetDept = card.payload?.hasTargetDept === true;
      const holdIndex = hasTargetDept ? 4 : 3;
      const targetIndex = hasTargetDept ? 3 : -1;

      // the player never moves themselves, and a coalition partner's ministers are
      // theirs to keep — so only own-party, non-player seats are in play
      const ownPosts = state.government[side].filter((p) =>
        p.characterId !== 'player' && state.characters[p.characterId]?.partyId === party);

      if (choiceIndex === holdIndex) {
        // backing out costs nothing — no cooldown, no churn
        return { text: 'You look at the names, the factions, the debts owed and owing — and decide the moment is not ripe. The knife goes back in the drawer. For now.', deltas };
      }
      // a reshuffle actually happens: hold the periodic ones off for a few months
      noteReshuffle(state, rng);

      // resolve emphasis + churn set
      let tilt: ReshuffleTilt = 'balance';
      let churnPosts: typeof ownPosts;
      if (choiceIndex === targetIndex) {
        tilt = 'talent';
        // the single weakest departmental seat (and, if the bench is deep, one more)
        const deptPosts = ownPosts.filter((p) => OFFICES[p.officeId]?.department);
        churnPosts = [...deptPosts]
          .sort((a, b) => (state.characters[a.characterId]?.competence ?? 100) - (state.characters[b.characterId]?.competence ?? 100))
          .slice(0, deptPosts.length > 6 ? 2 : 1);
      } else {
        tilt = choiceIndex === 0 ? 'loyalty' : choiceIndex === 1 ? 'talent' : 'balance';
        // 40–60% of the bench
        const fraction = 0.4 + rng.next() * 0.2;
        const churnCount = Math.max(1, Math.round(ownPosts.length * fraction));
        // whom to move: the least loyal (loyalty tilt), the least able (talent tilt),
        // or a spread (balance) — with a little noise so it never feels mechanical
        const priority = (p: typeof ownPosts[number]) => {
          const c = state.characters[p.characterId];
          if (!c) return 999;
          if (tilt === 'loyalty') return (c.loyalty ?? 0) + rng.normal(0, 12);
          if (tilt === 'talent') return c.competence + rng.normal(0, 12);
          return rng.normal(0, 100);
        };
        // key each post ONCE (drawing the noise inside the comparator would make the
        // sort inconsistent), then take the lowest-priority churnCount
        churnPosts = ownPosts
          .map((p) => ({ p, k: priority(p) }))
          .sort((a, b) => a.k - b.k)
          .slice(0, churnCount)
          .map((e) => e.p);
      }

      // drop / promote / lateral / backfill — the shared heterogeneous churn engine
      const moves = runBenchChurn(state, rng, { side, party, churnPosts, tilt });

      // capital cost scales with how much of the bench moved
      const scale = churnPosts.length / Math.max(1, ownPosts.length);
      applyPollingShock(state, party, -(0.2 + scale * 0.5));

      const summary = moves.length ? ` ${moves.join('; ')}.` : '';
      if (choiceIndex === targetIndex) {
        gain('competence', 2, 'Competence');
        headline(`${state.player.name} reshuffles to strengthen a struggling department`);
        return { text: `A surgical strike rather than a massacre: you move on the weak link and bring in someone who can actually do the job.${summary} The lobby notes the restraint; the department, quietly, exhales.`, deltas };
      }
      if (tilt === 'loyalty') {
        adjustRelationship(state, 'ally', 9);
        adjustRelationship(state, 'rival', -5);
        push('Ally', 9); push('Rival', -5);
        gain('partyStanding', 3, 'Standing');
        headline(`${state.player.name} reshuffles the ${inGov ? 'cabinet' : 'shadow cabinet'}, rewarding loyalists`);
        return { text: `The new team is unmistakably yours — jobs and promotions for the people who stood by you when it counted.${summary} The excluded factions retreat to the tearoom to begin the long, patient work of resenting you, but around your table, at least, everyone answers your texts.`, deltas };
      }
      if (tilt === 'talent') {
        adjustRelationship(state, 'ally', -3);
        adjustRelationship(state, 'rival', 5);
        push('Ally', -3); push('Rival', 5);
        gain('competence', 4, 'Competence');
        gain('integrity', 2, 'Integrity');
        headline(`${state.player.name} reshuffles the ${inGov ? 'cabinet' : 'shadow cabinet'}, promoting on merit`);
        return { text: `You field the ablest team you can, and hang sentiment — your strongest hands move up into the offices that matter.${summary} A friend or two, passed over for someone simply better, will not forget it — but the commentariat calls it a government (or an opposition) that means business.`, deltas };
      }
      // balance
      adjustRelationship(state, 'ally', 3);
      adjustRelationship(state, 'rival', 3);
      push('Ally', 3); push('Rival', 3);
      gain('partyStanding', 2, 'Standing');
      headline(`${state.player.name} reshuffles the ${inGov ? 'cabinet' : 'shadow cabinet'} to balance the party`);
      return { text: `A reshuffle designed to keep everyone just onside: a nod to every wing, a job for each faction's favourite.${summary} Nobody is thrilled; nobody is mortally offended. In a broad church, that is sometimes the whole art.`, deltas };
    }

    case 'governmentFormation': {
      const fate = (card.payload?.fate as FormationFate) ?? 'retained';
      const targetOffice = card.payload?.officeId as OfficeId | undefined;
      const leaderId = card.payload?.leaderId as string | undefined;
      const leaderName = leaderId ? characterName(state, leaderId) : 'the new leader';
      const inGov = playerInGovernmentBloc(state);

      if (fate === 'sacked') {
        const graceful = choiceIndex === 0;
        const oldTitle = state.player.officeId ? officeTitle(state.player.officeId, inGov) : 'office';
        stripOffice(state, rng, 'dismissed');
        state.player.flags._timesSacked = (((state.player.flags._timesSacked as number) ?? 0) + 1);
        if (graceful) {
          gain('partyStanding', 2, 'Standing');
          adjustRelationship(state, 'leader', 5); push('Leader', 5);
          return { text: `You take it on the chin. A dignified statement, a handshake for the cameras, and out — no bridges burned. ${leaderName} owes you a quiet debt now, and the party notes that you put it above yourself.`, deltas };
        }
        gain('profile', 5, 'Profile');
        adjustRelationship(state, 'leader', -12); push('Leader', -12);
        return { text: `You do not go quietly. A wounded resignation letter "to friends", a pointed round of interviews, and the unmistakable sense of a rival-in-waiting on the back benches. Losing ${oldTitle} this way, ${leaderName} has made an enemy — which was, perhaps, the point.`, deltas };
      }

      if (fate === 'retained') {
        if (choiceIndex === 0) {
          gain('partyStanding', 3, 'Standing');
          adjustRelationship(state, 'leader', 6); push('Leader', 6);
          return { text: `You stay at your post. Continuity, the new ${inGov ? 'PM' : 'leader'} calls it; survival, the sketch-writers call it. Either way you keep the job, and a leader who kept you is a leader you now, cautiously, owe.`, deltas };
        }
        stripOffice(state, rng, 'resigned');
        gain('integrity', 5, 'Integrity'); gain('profile', 4, 'Profile');
        adjustRelationship(state, 'leader', -8); push('Leader', -8);
        return { text: `You could have stayed. Instead you go — a resignation on principle that the papers can't quite decode, and a reputation for putting conviction over office. ${leaderName} did not expect it, and will not forget it.`, deltas };
      }

      if (fate === 'moved' || fate === 'promoted') {
        const promoted = fate === 'promoted';
        if (choiceIndex === 0 && targetOffice) {
          giveOffice(state, rng, targetOffice, promoted ? 'promoted' : 'appointed');
          const title = officeTitle(targetOffice, inGov);
          gain('profile', promoted ? 6 : 3, 'Profile');
          if (promoted) gain('partyStanding', 4, 'Standing');
          adjustRelationship(state, 'leader', 4); push('Leader', 4);
          return { text: promoted
            ? `You take the step up. ${leaderName} wanted a big name in ${title}, and chose you. The brief is heavier, the scrutiny fiercer — but this is how careers are made.`
            : `You accept the move. A new brief, a fresh corner of the operation — ${title} it is, and the machine is already briefing you in.`, deltas };
        }
        stripOffice(state, rng, 'resigned');
        gain('integrity', 3, 'Integrity'); gain('profile', 2, 'Profile');
        adjustRelationship(state, 'leader', -6); push('Leader', -6);
        return { text: `You refuse the ${promoted ? 'job' : 'move'} and take the back benches instead. A gamble: freedom and a free hand, traded for the ministerial car. ${leaderName} shrugs and moves on — but the door does not always open twice.`, deltas };
      }

      // broughtIn
      if (choiceIndex === 0 && targetOffice) {
        giveOffice(state, rng, targetOffice, 'appointed');
        const title = officeTitle(targetOffice, inGov);
        const dest = roleNoun(targetOffice, inGov); // 'the cabinet' | 'a ministerial role' | 'a junior role'
        const isCabinet = (OFFICES[targetOffice]?.tier ?? 0) >= 4;
        gain('profile', 5, 'Profile'); gain('partyStanding', 3, 'Standing');
        adjustRelationship(state, 'leader', 6); push('Leader', 6);
        return { text: `You take the call. From the back benches to ${dest} in a single conversation — ${title}${isCabinet ? ', and a seat at the table you have been watching from the cheap seats' : ''}. ${leaderName}'s gamble on you starts now.`, deltas };
      }
      gain('integrity', 2, 'Integrity');
      return { text: `You thank ${leaderName} and decline. The back benches suit you for now — free of collective responsibility, free to pick your fights. There will, you tell yourself, be other offers.`, deltas };
    }

    case 'pmPressure': {
      if (usesLetters(state)) return resolvePartyVote(state, rng, card, choiceIndex, deltas, gain);
      const severe = card.payload?.severe === true;
      const s = state.player.stats;
      // B3 (polling collapse): a PM's authority is only partly their personal standing —
      // the moment the party is staring at a wipeout in the polls, MPs fearing for their
      // seats turn, however well-regarded the leader. A national share below ~34% eats into
      // survival strength, and the drag accelerates into a true collapse (below ~26) so MPs
      // facing the dole queue will defenestrate even a personally popular PM. This makes a
      // polling collapse genuinely fatal rather than something a strong PM serenely rides
      // out — without it, well-regarded player-PMs survived every revolt and never fell.
      const pollsPct = calibratedPolling(state, state.player.partyId);
      const pollDrag = pollsPct < 34
        ? -((34 - pollsPct) * 1.1 + Math.max(0, 26 - pollsPct) * 1.6)
        : 0;
      let strength = 0.4 * s.partyStanding + 0.3 * s.profile + 0.3 * s.integrity + pollDrag;
      let text = '';
      if (choiceIndex === 0) {
        // face them down — high variance, the brave/foolish move
        strength += rng.chance(0.5) ? 13 : -9;
        gain('profile', 3, 'Profile');
        text = 'You walk into the committee corridor with no notes and dare them to move against you in person.';
      } else if (choiceIndex === 1) {
        // reshuffle to reassert grip — steady
        strength += 6;
        gain('partyStanding', 2, 'Standing');
        text = 'You move the deckchairs with conviction, handing jobs to the wavering and the dangerous alike.';
      } else {
        // concessions — reliable but costly to your standing as a conviction PM
        strength += 10;
        gain('integrity', -4, 'Integrity');
        gain('partyStanding', 3, 'Standing');
        text = 'You give ground: a U-turn here, a select-committee chair there. Unlovely, and effective.';
      }
      const bar = (severe ? 80 : 58) + rng.normal(0, 6);
      if (strength + rng.normal(0, 6) >= bar) {
        applyPollingShock(state, state.player.partyId, severe ? 0.3 : 0.5);
        state.player.rebellionCount = Math.max(0, state.player.rebellionCount - 1);
        // a leader who faces down a heave is no longer untested — the soft mandate hardens
        delete state.player.flags._softMandate;
        state.history.push({
          kind: 'event', date: state.day,
          headline: severe
            ? `${state.player.name} survives a confidence vote`
            : `${state.player.name} faces down a party revolt`,
        });
        return { text: `${text} You survive — bruised and diminished, but still in Number 10.`, deltas };
      }
      // forced out: the party turns and an NPC successor takes over
      const party = state.player.partyId;
      state.player.officeId = null;
      state.history.push({ kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: null, how: 'resigned' });
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} is forced out as Prime Minister`,
      });
      gain('profile', 4, 'Profile');
      resolveNpcLeadership(state, rng, party);
      return {
        text: `${text} It is not enough. The numbers are against you; you resign at the despatch box rather than be dragged out, and watch a colleague take the keys to Number 10.`,
        deltas,
      };
    }

    case 'campaign': {
      if (card.payload?.leader === true) {
        return resolveLeaderCampaignChoice(state, rng, card, choiceIndex, deltas, push);
      }
      // an MP's campaign runs ~5% harder: the gains that protect a seat are
      // shaved a little, so a marginal is marginally harder to hold.
      if (choiceIndex === 0) {
        gain('constituencyApproval', 5 * 0.95, 'Approval');
        return { text: 'Doorstep by doorstep, you shore up the home vote. Your agent stops looking quite so haunted.', deltas };
      }
      if (choiceIndex === 1) {
        gain('profile', 4 * 0.95, 'Profile');
        gain('partyStanding', 3 * 0.95, 'Standing');
        gain('constituencyApproval', -2, 'Approval');
        applyPollingShock(state, state.player.partyId, 0.4 * 0.95);
        return { text: 'You become a fixture of the morning rounds. The party is grateful; your constituency notices your absence.', deltas };
      }
      gain('competence', 2 * 0.95, 'Competence');
      return { text: 'You sleep, you fundraise, you plan. Unfashionable, effective.', deltas };
    }

    case 'budget': {
      const step = (card.payload?.step as number) ?? 1;
      const own = state.player.partyId;
      if (step === 1) {
        if (choiceIndex === 0) {
          gain('profile', 3, 'Profile'); gain('partyStanding', 2, 'Standing');
          applyPollingShock(state, own, 1.2);
          return { text: 'You make public services the story of the Budget. The wards and the staffrooms cheer; the question of who pays waits for the next page.', deltas };
        }
        if (choiceIndex === 1) {
          gain('profile', 4, 'Profile'); gain('competence', -1, 'Competence');
          applyPollingShock(state, own, 1.5);
          return { text: 'You put money back in pay packets, and the headline writes itself. Crowd-pleasing — and a hostage to the deficit you have just deepened.', deltas };
        }
        if (choiceIndex === 2) {
          gain('competence', 3, 'Competence'); gain('profile', 2, 'Profile');
          applyPollingShock(state, own, 0.8);
          return { text: 'You bet on the long game: roads, rail, grids and green jobs. The serious commentators nod; the dividend, like the concrete, takes years to set.', deltas };
        }
        gain('competence', 2, 'Competence'); gain('partyStanding', 2, 'Standing');
        return { text: 'You put defence and security first. Sober, statesmanlike, and a signal to your own benches about what you take seriously.', deltas };
      }
      if (step === 2) {
        if (choiceIndex === 0) {
          gain('competence', -2, 'Competence'); applyPollingShock(state, own, 0.6);
          return { text: 'You borrow against future growth. The giveaways land today; the bond market reserves judgement, and reserves the right to send a bill later.', deltas };
        }
        if (choiceIndex === 1) {
          gain('partyStanding', 3, 'Standing'); gain('competence', -1, 'Competence');
          applyPollingShock(state, own, 0.8);
          return { text: 'You ask the broadest shoulders to carry more. Your side roars approval; a few well-connected phones start ringing in the City.', deltas };
        }
        gain('competence', 4, 'Competence'); gain('constituencyApproval', -2, 'Approval');
        applyPollingShock(state, own, -0.8);
        return { text: 'You find the savings elsewhere — quiet cuts, no fanfare. Fiscally credible, politically thankless, and somebody, somewhere, is now worse off.', deltas };
      }
      // step 3 — the despatch box. Only the Chancellor's name goes on the headline.
      if (state.player.officeId === 'sos_treasury' && playerInGovernment(state)) {
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} delivers the Budget`,
        });
      }
      if (choiceIndex === 0) {
        gain('profile', 4, 'Profile'); applyPollingShock(state, own, 0.6);
        return { text: 'You deliver it as theatre — jokes, traps, the lot. The clips fly and your benches wave their order papers like a cup final.', deltas };
      }
      gain('competence', 4, 'Competence'); gain('partyStanding', 2, 'Standing');
      return { text: 'You deliver it as a master of the detail, every figure at your fingertips. No fireworks — just the unmistakable sound of someone who has done the work.', deltas };
    }

    case 'pmqs': {
      const step = (card.payload?.step as number) ?? 1;
      const own = state.player.partyId;
      if (step === 1) {
        gain('profile', 3, 'Profile');
        applyPollingShock(state, own, 0.4);
        const texts = [
          'You go in hard on the economy, reeling off the numbers that sting. They have an answer, but not a good one, and the benches behind you bay.',
          'You make it about the NHS, and the human story behind the statistic. The chamber quietens; even the other side knows this one lands.',
          'You prise open the splits in their party, and watch them squirm trying not to name names. A direct hit, gleefully received behind you.',
          'You spring the prepared trap, and they walk straight into it. The gasp-then-roar is the sweetest sound in the building.',
        ];
        return { text: texts[choiceIndex] ?? texts[0], deltas };
      }
      // step 2 — the verdict
      if (choiceIndex === 0) {
        gain('partyStanding', 3, 'Standing'); gain('integrity', 1, 'Integrity');
        return { text: 'You refuse to be dragged into the mud and look like the only adult in the room. The sketch-writers, for once, are kind.', deltas };
      }
      if (choiceIndex === 1) {
        gain('profile', 3, 'Profile'); gain('integrity', -1, 'Integrity');
        applyPollingShock(state, own, 0.5);
        return { text: 'You counterpunch without mercy and the clip does numbers all afternoon. Brutal, effective, and not entirely fair — which is rather the point.', deltas };
      }
      gain('profile', 2, 'Profile'); gain('partyStanding', 1, 'Standing');
      return { text: 'You defuse the whole thing with a joke that actually lands. Even the opposition front bench cracks a reluctant smile. You walk out the winner.', deltas };
    }

    case 'conference': {
      const step = (card.payload?.step as number) ?? 1;
      const own = state.player.partyId;
      if (step === 1) {
        if (choiceIndex === 0) {
          gain('partyStanding', 3, 'Standing');
          return { text: 'You strike a unifying, one-nation note, reaching past the hall to the country. The wets love it; the true believers want more red meat.', deltas };
        }
        if (choiceIndex === 1) {
          gain('profile', 4, 'Profile'); applyPollingShock(state, own, 0.5);
          return { text: 'You go radical, setting the agenda rather than chasing it. Bold — and a gift to every interviewer asking how you will pay for it.', deltas };
        }
        gain('profile', 3, 'Profile'); gain('partyStanding', -1, 'Standing');
        return { text: 'You come out swinging at your opponents, and the hall loves a fight. Energising for the faithful, a touch tribal for everyone watching at home.', deltas };
      }
      if (step === 2) {
        if (choiceIndex === 0) {
          gain('profile', 3, 'Profile'); applyPollingShock(state, own, 1.0);
          return { text: 'You make a bold new pledge, and the hall is on its feet. The bulletins lead on it — now you have a year to make it real.', deltas };
        }
        if (choiceIndex === 1) {
          gain('competence', 3, 'Competence'); gain('partyStanding', 2, 'Standing');
          return { text: 'You unveil a careful, costed offer. Less applause in the room, more respect in the morning papers — the trade of the serious politician.', deltas };
        }
        gain('profile', 3, 'Profile'); applyPollingShock(state, own, 0.6);
        return { text: 'You draw a sharp dividing line and dare the other side to cross it. Clarifying and combative — exactly the row you wanted.', deltas };
      }
      // step 3 — the delivery and the verdict
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} addresses the party conference`,
      });
      if (choiceIndex === 0) {
        gain('profile', 4, 'Profile'); gain('partyStanding', 3, 'Standing');
        applyPollingShock(state, own, 0.8);
        state.player.flags._conferenceTriumph = state.day;
        return { text: 'You build to a rousing crescendo and the hall rises as one, the ovation rolling on past the autocue. A speech they will still be quoting at Christmas.', deltas };
      }
      gain('competence', 4, 'Competence'); gain('partyStanding', 2, 'Standing');
      return { text: 'You deliver it measured and prime-ministerial, every beat in its place. No roof lifted — but nobody doubts who is in charge.', deltas };
    }

    case 'wilderness': {
      // a single choice now covers the whole parliament out of office, so the
      // effect is scaled up from the old per-6-month values
      if (choiceIndex === 0) {
        gain('constituencyApproval', 12, 'Approval');
        return { text: 'Years of fetes, food banks, and the local radio breakfast show. People remember who keeps showing up — and the road back runs through them.', deltas };
      }
      gain('profile', -5, 'Profile');
      return { text: 'Consultancy pays better than Parliament ever did. You bank it and bide your time, slipping quietly out of the national picture.', deltas };
    }

    case 'resignPledge': {
      if (choiceIndex === 0) {
        // pledge a departure date — buys breathing room; enforced by the scheduler
        state.player.flags._pledgeResignBy = state.day + rng.int(240, 400);
        easeDiscontent(state, 30);
        gain('integrity', 2, 'Integrity');
        state.player.rebellionCount = Math.max(0, state.player.rebellionCount - 1);
        applyPollingShock(state, state.player.partyId, 0.3);
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} signals they will stand down within the year`,
        });
        return {
          text: 'You give them a date — vague, but a date. The knives go back in the drawer and the noise subsides. You have bought time. The clock, however, is now running.',
          deltas,
        };
      }
      if (choiceIndex === 1) {
        // refuse — escalate to a confidence vote (PM) or a leadership challenge (otherwise)
        gain('partyStanding', -6, 'Standing');
        state.forcedQueue.unshift({
          kind: usesLetters(state) ? partyVoteKind(state) : playerIsPM(state) ? 'confidenceVote' : 'partyCoup',
        });
        return {
          text: 'You tell them where to put their timetable. The room empties in silence, and within hours the briefing war begins. A formal challenge is now only a matter of time — days, not weeks.',
          deltas,
        };
      }
      // resign now, on your own terms
      const party = state.player.partyId;
      state.player.officeId = null;
      state.player.officeSinceDay = null;
      state.history.push({ kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: null, how: 'resigned' });
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} resigns the leadership`,
      });
      gain('integrity', 4, 'Integrity');
      resolveNpcLeadership(state, rng, party);
      return {
        text: 'You go now, at a lectern of your choosing, while you can still write the headline rather than become it. The party murmurs that it was, in the end, rather dignified.',
        deltas,
      };
    }

    case 'confidenceVote': {
      const broken = card.payload?.broken === true;
      const s = state.player.stats;
      // B3 (polling collapse): wavering MPs do the arithmetic of their own majorities. A
      // government sliding toward a wipeout loses the whipped loyalty it needs to hold a
      // confidence motion, so a collapsed share drags survival strength down — a fall is
      // reachable, not just theoretical.
      const pollsPct = calibratedPolling(state, state.player.partyId);
      const pollDrag = pollsPct < 32 ? -Math.min(12, (32 - pollsPct) * 0.7) : 0;
      let strength = 0.4 * s.partyStanding + 0.3 * s.profile + 0.3 * s.competence + pollDrag;
      const arr = state.government.arrangement;
      if (arr === 'coalition') strength += 6;
      else if (arr === 'supplyConfidence') strength += 2;
      else if (arr === 'minority') strength -= 8;
      else strength += 10;
      let text = '';
      if (choiceIndex === 0) {
        strength += rng.chance(0.5) ? 12 : -8;
        gain('profile', 2, 'Profile');
        text = 'You whip the vote as if your life depends on it, because it does.';
      } else if (choiceIndex === 1) {
        strength += 9;
        gain('integrity', -4, 'Integrity');
        gain('partyStanding', 2, 'Standing');
        text = 'Concessions fly out of the door: a review here, a carve-out there, a peerage hinted at.';
      } else {
        strength += rng.chance(0.55) ? 14 : -6;
        text = chamberOf(state.arena).fixedTerm
          ? 'You make it a vote on you — vote me down and you will have to find someone else to do this job in twenty-eight days.'
          : 'You tie the motion to a dissolution — vote me down and we all face the voters.';
      }
      const bar = (broken ? 92 : 74) + rng.normal(0, 6);
      if (strength + rng.normal(0, 6) >= bar) {
        applyPollingShock(state, state.player.partyId, 0.3);
        state.player.rebellionCount = Math.max(0, state.player.rebellionCount - 1);
        state.player.flags._coupCooldownUntil = state.day + rng.int(180, 360);
        if ((arr === 'coalition' || arr === 'supplyConfidence') && rng.chance(0.5)) {
          gain('partyStanding', -3, 'Standing'); // the partner exacts a price for its votes
        }
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name}'s government survives a confidence vote`,
        });
        return { text: `${text} The government survives the division — by a margin that will be argued over for weeks.`, deltas };
      }
      gain('profile', 3, 'Profile');
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name}'s government loses a confidence vote`,
      });
      if (chamberOf(state.arena).fixedTerm) {
        // no dissolution in a fixed-term chamber: the First Minister resigns and
        // the parliament nominates a successor — the party's choice, not yours
        resignOfficeCore(state, rng);
        return {
          text: `${text} It is not enough. The motion carries. There is no election to call: you resign as First Minister the next morning, and the parliament has twenty-eight days to nominate somebody else.`,
          deltas,
        };
      }
      // government falls → the country goes to the polls (player fights it as leader)
      state.nextElectionBy = state.day; // scheduler queues the general election on the next step
      return {
        text: `${text} It is not enough. The motion carries; your government has fallen and Parliament is dissolved. You will fight the election as leader — but the country has the last word now.`,
        deltas,
      };
    }

    case 'partyCoup': {
      if (usesLetters(state)) return resolvePartyVote(state, rng, card, choiceIndex, deltas, gain);
      const broken = card.payload?.broken === true;
      const s = state.player.stats;
      // B3 (polling collapse): a heave gathers force when the polls say the leader is an
      // electoral liability. A collapsed national share drags survival strength down — and
      // the drag accelerates into a true wipeout (below ~26) — so a genuinely failing
      // leader can actually be ousted rather than clinging on regardless of the polls.
      const pollsPct = calibratedPolling(state, state.player.partyId);
      const pollDrag = pollsPct < 34
        ? -((34 - pollsPct) * 1.1 + Math.max(0, 26 - pollsPct) * 1.6)
        : 0;
      let strength = 0.4 * s.partyStanding + 0.3 * s.profile + 0.3 * s.competence + pollDrag;
      let text = '';
      if (choiceIndex === 0) {
        strength += rng.chance(0.5) ? 12 : -8;
        gain('profile', 2, 'Profile');
        text = 'You confront the ringleaders in person and dare them to put up or shut up.';
      } else if (choiceIndex === 1) {
        strength += 7;
        gain('partyStanding', 2, 'Standing');
        text = 'You reshuffle the top team, binding rivals in with jobs and shared blame.';
      } else {
        strength += 9;
        gain('integrity', -3, 'Integrity');
        text = 'You hand the rebels a policy review and a seat at the table. Unlovely, but it splits them.';
      }
      const bar = (broken ? 90 : 66) + rng.normal(0, 6);
      if (strength + rng.normal(0, 6) >= bar) {
        state.player.rebellionCount = Math.max(0, state.player.rebellionCount - 1);
        state.player.flags._coupCooldownUntil = state.day + rng.int(180, 360);
        // seeing off a challenge tests a soft mandate — it hardens
        delete state.player.flags._softMandate;
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} sees off a leadership challenge`,
        });
        return { text: `${text} When the votes are counted you have held on. The plotters melt away — for now.`, deltas };
      }
      const party = state.player.partyId;
      state.player.officeId = null;
      state.player.officeSinceDay = null;
      state.history.push({ kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: null, how: 'resigned' });
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${state.player.name} is ousted as leader`,
      });
      gain('profile', 3, 'Profile');
      resolveNpcLeadership(state, rng, party);
      return {
        text: `${text} It is not enough. The challenge succeeds; you stand aside and watch a rival take the leadership. The backbenches await — and, perhaps, a road back.`,
        deltas,
      };
    }

    case 'coalitionTalks': {
      const partners = (card.payload?.partners as PartyId[] | undefined)
        ?? (card.payload?.partnerId ? [card.payload.partnerId as PartyId] : []);
      // choices: [coalition with each partner...], [C&S with the largest], [minority]
      if (choiceIndex < partners.length) {
        const partnerId = partners[choiceIndex];
        state.government.arrangement = 'coalition';
        state.government.coalitionPartner = partnerId;
        delete state.government.confidencePartner;
        seatCoalitionCabinet(state, rng);
        recomputeOpposition(state, rng); // opposition = largest party outside the new bloc
        gain('partyStanding', -6, 'Standing');
        gain('integrity', -3, 'Integrity');
        state.player.rebellionCount += 1;
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${PARTIES[state.player.partyId].name} forms a coalition with the ${PARTIES[partnerId].shortName}`,
        });
        return {
          text: `You strike the deal: ${PARTIES[partnerId].name} take seats around the cabinet table and a slice of the programme. Your purists are appalled — but the government has a working majority and room to breathe.`,
          deltas,
        };
      }
      if (choiceIndex === partners.length && partners.length > 0) {
        const partnerId = partners[0];
        state.government.arrangement = 'supplyConfidence';
        state.government.confidencePartner = partnerId;
        delete state.government.coalitionPartner;
        gain('partyStanding', -2, 'Standing');
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${PARTIES[state.player.partyId].name} to govern with ${PARTIES[partnerId].shortName} confidence-and-supply`,
        });
        return {
          text: `${PARTIES[partnerId].name} agree to keep you in office vote by vote, in return for a handful of promises. Government on a short leash — but government.`,
          deltas,
        };
      }
      state.government.arrangement = 'minority';
      delete state.government.coalitionPartner;
      delete state.government.confidencePartner;
      gain('profile', 3, 'Profile');
      state.history.push({
        kind: 'event', date: state.day,
        headline: `${PARTIES[state.player.partyId].name} to govern as a minority`,
      });
      return {
        text: 'You decide to govern alone and dare the House to bring you down. The bold choice, and the fragile one: every vote is now a test of survival.',
        deltas,
      };
    }

    case 'coalitionOffer': {
      const majorParty = card.payload?.majorParty as PartyId | undefined;
      const shortfall = (card.payload?.shortfall as number) ?? 10;
      const partySeats = (card.payload?.partySeats as number) ?? 10;
      const s = state.player.stats;
      const leverage = Math.min(1.5, shortfall / Math.max(1, partySeats));
      if (choiceIndex === 0) {
        // demand senior seats — the hard, high-reward path
        const score = 30 * leverage + 0.3 * s.competence + 0.3 * s.profile + rng.normal(0, 10);
        if (score >= 55) {
          state.government.arrangement = 'coalition';
          state.government.coalitionPartner = state.player.partyId;
          delete state.government.confidencePartner;
          seatCoalitionCabinet(state, rng);
          seatPlayerJuniorPartner(state, rng);
          gain('profile', 10, 'Profile');
          gain('partyStanding', -4, 'Standing');
          state.history.push({
            kind: 'event', date: state.day,
            headline: `${PARTIES[state.player.partyId].name} enters coalition; ${state.player.name} takes a senior government role`,
          });
          return {
            text: 'You drive a hard bargain and win it: your party enters government with seats around the cabinet table, and you take a senior post at its heart. From the wilderness to Whitehall in a single afternoon.',
            deltas,
          };
        }
        gain('partyStanding', -4, 'Standing');
        state.history.push({
          kind: 'event', date: state.day,
          headline: `Coalition talks with ${PARTIES[state.player.partyId].name} collapse`,
        });
        return {
          text: `You overplay your hand. ${majorParty ? PARTIES[majorParty].shortName : 'The larger party'} walks away to cut a deal elsewhere — or to dare the House alone. Your activists wanted purity anyway; now they have it.`,
          deltas,
        };
      }
      if (choiceIndex === 1) {
        // junior post + policy win — safer, smaller
        state.government.arrangement = 'coalition';
        state.government.coalitionPartner = state.player.partyId;
        delete state.government.confidencePartner;
        seatCoalitionCabinet(state, rng);
        seatPlayerJuniorPartner(state, rng, true); // junior post → a cabinet brief
        gain('partyStanding', -2, 'Standing');
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${PARTIES[state.player.partyId].name} joins a coalition government`,
        });
        return {
          text: 'You settle for a real win on your signature issue and a foot inside government. Modest, deliverable — and more than your party has had in a generation.',
          deltas,
        };
      }
      if (choiceIndex === 2) {
        state.government.arrangement = 'supplyConfidence';
        state.government.confidencePartner = state.player.partyId;
        delete state.government.coalitionPartner;
        gain('integrity', 3, 'Integrity');
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${PARTIES[state.player.partyId].name} agrees confidence-and-supply`,
        });
        return {
          text: 'You keep your hands clean and your independence intact: support on the big votes in return for concessions, but no ministerial cars. Your members can still look themselves in the mirror.',
          deltas,
        };
      }
      if (choiceIndex === 3) {
        // decline — but the largest party isn't stuck: it turns to another partner,
        // falling back to a minority only if nobody else will deal
        gain('partyStanding', 2, 'Standing');
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${PARTIES[state.player.partyId].name} declines to prop up a government`,
        });
        if (majorParty) {
          const other = pickCoalitionPartner({ seats: state.seats }, rng, majorParty, state.arena, state.player.partyId);
          formNpcGovernment(state, rng, majorParty, other);
        }
        return {
          text: 'You stay out of it entirely. Let the big parties own the mess; you will hold them to account from the cleanliness of opposition.',
          deltas,
        };
      }
      // choiceIndex >= 4: refuse the deal and try to form your OWN government. The
      // largest party normally prevails; a near-tie and real standing give a chance.
      {
        const majorSeats = (card.payload?.majorSeats as number) ?? (partySeats + 40);
        const gap = Math.max(0, majorSeats - partySeats);
        const closeness = clamp(1 - gap / 60, 0, 1);
        const standing = (s.partyStanding + s.profile) / 200;
        const p = clamp(0.05 + 0.08 * closeness + 0.05 * standing, 0.04, 0.25);
        if (rng.chance(p)) {
          playerSeizesGovernment(state, rng);
          gain('profile', 14, 'Profile');
          gain('partyStanding', 8, 'Standing');
          return {
            text: 'Against the odds, you out-manoeuvre them. By nightfall it is your name the Palace calls — a minority government, precarious and yours. The largest party is left fuming on the opposition benches.',
            deltas,
          };
        }
        gain('partyStanding', -3, 'Standing');
        if (majorParty) {
          const other = pickCoalitionPartner({ seats: state.seats }, rng, majorParty, state.arena, state.player.partyId);
          formNpcGovernment(state, rng, majorParty, other);
        }
        return {
          text: `You gamble everything on forming a government of your own — and fall short. ${majorParty ? PARTIES[majorParty].shortName : 'The largest party'} stitches together the numbers first, and you are left to lead the opposition to it.`,
          deltas,
        };
      }
    }

    case 'pmHeave': {
      if (choiceIndex === 0) {
        const res = callForPmResignationCore(state, rng);
        return { text: res.text, deltas };
      }
      adjustRelationship(state, 'leader', 3);
      push('Leader', 3);
      return {
        text: 'You stay your hand and let others wield the knife. Whatever happens to the PM, the leadership notes who held firm.',
        deltas,
      };
    }

    case 'deputyPmOffer': {
      if (choiceIndex === 0) {
        state.player.flags._isDeputyPM = true;
        state.player.flags._everDeputyPM = true;
    state.player.flags._everDeputyArena = state.arena ?? 'uk';
        // becoming deputy displaces any incumbent — there is only ever one
        state.government.deputyPmId = 'player';
        state.government.deputyTitle = rng.chance(0.67) ? 'dpm' : 'firstSec';
        // open the concurrent overlay span on the profile timeline (alongside the brief)
        state.history.push({
          kind: 'deputyOverlay', date: state.day, action: 'start', title: state.government.deputyTitle,
        });
        gain('partyStanding', 8, 'Standing');
        gain('profile', 10, 'Profile');
        adjustRelationship(state, 'leader', 6);
        push('Leader', 6);
        const title = playerOfficeTitle(state);
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} appointed ${title}`,
        });
        return {
          text: `You accept. By the evening bulletin you are the government's number two — ${title}. The red box feels heavier, and the corridor watches you differently now.`,
          deltas,
        };
      }
      adjustRelationship(state, 'leader', -3);
      push('Leader', -3);
      gain('integrity', 2, 'Integrity');
      return {
        text: 'You thank the PM but ask to stay focused on your own brief. Some read it as loyalty without ambition; you call it knowing your own mind.',
        deltas,
      };
    }

    case 'deputyRemoval': {
      const sacked = card.payload?.sacked === true;
      const dep = deputyPrefix(state.government.deputyTitle, state.arena ?? 'uk');
      // sacked → out of the cabinet entirely; otherwise a demotion to the brief alone.
      // (stripOffice and clearPlayerDeputyPM both record the overlay end on the timeline.)
      if (sacked) {
        stripOffice(state, rng, 'dismissed');
      } else {
        clearPlayerDeputyPM(state);
      }
      if (choiceIndex === 1) {
        // make your displeasure known: a higher profile, a colder PM
        gain('profile', 5, 'Profile');
        adjustRelationship(state, 'leader', -8);
        push('Leader', -8);
      } else {
        // accept with grace
        gain('partyStanding', -3, 'Standing');
        gain('integrity', 2, 'Integrity');
      }
      state.history.push({
        kind: 'event', date: state.day,
        headline: sacked
          ? `${state.player.name} sacked as ${dep}`
          : `${state.player.name} removed as ${dep}`,
      });
      return {
        text: choiceIndex === 1
          ? `You let it be known, on and off the record, exactly what you think of the decision. The story has legs; the PM's office has a long memory.`
          : `You thank the PM for the opportunity and leave with your dignity intact. The grace is noted, even if the demotion stings.`,
        deltas,
      };
    }

    case 'speakerContest': {
      const wasSpeaker = !!state.player.flags._isSpeaker;
      if (choiceIndex === 1) {
        // declined — an incumbent who steps aside relinquishes the Chair
        if (wasSpeaker) {
          loseSpeakership(state, rng, 'resigned');
          return {
            text: rng.pick([
              'You let your name fall away and return to the green benches as an ordinary Member. The House thanks you for your service from the Chair — there is a brief, genuine round of "hear, hear".',
              'You decide one Speaker should not outstay the welcome, and stand down before the ballot is even called. The tributes are warm; the relief, on certain benches, is warmer still.',
              'You announce you will not seek the Chair again, and walk out of it with your reputation for fairness intact. Better to leave a step too early than a step too late.',
            ]),
            deltas,
          };
        }
        gain('profile', 2, 'Profile');
        return {
          text: rng.pick([
            'You decide the Chair is not for you, at least not now, and stay among your colleagues on the benches. Giving up the party whip for the gavel is a one-way door, and you are not ready to walk through it.',
            'You let the moment pass. The impartial Chair means surrendering the cut and thrust you came into politics for — and you find, when it comes to it, that you would miss the fight.',
          ]),
          deltas,
        };
      }
      // The Speakership is a secret cross-party ballot, not a whipped party vote.
      // What carries it is what no whip controls: scrupulous impartiality (integrity),
      // a profile the whole House already knows, the competence to run the place, the
      // respect of colleagues on every side (warmth), and the seniority that earns a
      // hearing. A first-term partisan with a thin record genuinely struggles; a
      // respected grandee with cross-party goodwill converts. Incumbency carries the
      // strong convention that a sitting Speaker is re-elected unopposed.
      const s = state.player.stats;
      const years = Math.max(0, (state.day - state.player.enteredParliament) / 365);
      const seniority = Math.min(14, years); // caps the seniority contribution
      const warmth = averageColleagueWarmth(state); // ~ -100..100, cross-party goodwill
      const crossParty = clamp(warmth * 0.18, -12, 16);
      const rebellionDrag = Math.min(12, state.player.rebellionCount * 3); // a serial rebel is no referee
      const score =
        0.34 * s.integrity +       // impartiality is the price of entry
        0.24 * s.profile +         // the House must already know your name
        0.18 * s.competence +      // you have to be able to run the place
        crossParty +               // the respect of all sides
        seniority +                // grandees, not newcomers, take the Chair
        (wasSpeaker ? 18 : 0) +    // the convention strongly favours a sitting Speaker
        - rebellionDrag +
        rng.normal(0, 7);
      // Threshold tuned (sim in scratchpad): a respected senior grandee (high
      // integrity/profile, cross-party warmth, long service) converts ~90%+; a merely
      // strong backbencher wins only ~30% per attempt, so the Chair is fought for over
      // several parliaments, not handed over on a timer; a partisan newcomer essentially
      // never wins. A sitting Speaker (+18) is re-elected almost always — the convention
      // — but not unconditionally.
      if (score >= 74) {
        // vacate any party office and take the Chair
        if (state.player.officeId && state.player.officeId !== 'speaker') {
          removePlayerFromFrontbench(state, rng);
          clearPlayerDeputyPM(state);
        }
        state.player.officeId = 'speaker';
        state.player.officeSinceDay = state.day;
        state.player.flags._isSpeaker = true;
        state.player.flags._wasSpeaker = true;
        state.player.flags._speakerTerms = ((state.player.flags._speakerTerms as number) ?? 0) + 1;
        recordPeakTier(state);
        gain('profile', 6, 'Profile');
        gain('integrity', 4, 'Integrity');
        state.history.push({
          kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: 'speaker', how: wasSpeaker ? 'continued' : 'appointed',
        });
        state.history.push({
          kind: 'event', date: state.day,
          headline: wasSpeaker
            ? `${state.player.name} re-elected Speaker of the House of Commons`
            : `${state.player.name} elected Speaker of the House of Commons`,
        });
        // a near-unanimous result reads differently from a squeaker
        const decisive = score >= 92;
        return {
          text: wasSpeaker
            ? (decisive
              ? '"The Right Honourable Member will now resume the Chair." Not a single voice is raised against you. The convention holds, the goodwill holds, and the gavel is yours for another parliament.'
              : 'It is closer than a sitting Speaker would like — a rival forces a division, and a few old scores are settled in the lobby — but the House carries you again, and the Chair is yours for another parliament.')
            : (decisive
              ? 'It is barely a contest in the end: name after name is read for you, across every bench. You are dragged — by tradition, reluctantly — to the Chair. From this moment you are above party: the Speaker of the House of Commons.'
              : 'The division is close, the field genuine, but when the names are read the result is yours by a working margin. You are dragged — by tradition, reluctantly — to the Chair. From this moment you are above party: the Speaker of the House of Commons.'),
          deltas,
        };
      }
      // lost the contest — distinguish a narrow miss from a candidacy that never caught fire
      const narrow = score >= 70; // within striking distance of the threshold
      if (wasSpeaker) {
        // an incumbent who fails to be re-elected loses the Chair (a rare fate)
        loseSpeakership(state, rng, 'leftOffice');
        return {
          text: narrow
            ? rng.pick([
              'The convention bends but does not hold: a rival peels away just enough of the House, and on a knife-edge division the Chair changes hands. You step down — an unusual fate for a sitting Speaker, and a stinging one.',
              'A coalition of the aggrieved — a few you ruled against, a few who never forgave a ruling — denies you the numbers by a whisker. You vacate the Chair and return to the benches, the rarest of Speakers: one the House turned out.',
            ])
            : rng.pick([
              'The grievances have piled up across too many parliaments, and the secret ballot lets every one of them be paid back at once. The House looks elsewhere; you step down from the Chair and return to the benches.',
              'Impartiality made you enemies on all sides, and on this day all sides remembered. You lose the Chair and take an ordinary seat — a quiet, comprehensive verdict.',
            ]),
          deltas,
        };
      }
      gain('profile', narrow ? 3 : 2, 'Profile');
      return {
        text: narrow
          ? rng.pick([
            'It goes to a division and you are agonisingly close — but a grandee with a deeper well of cross-party goodwill edges it on the final ballot. You return to the benches a serious contender for next time.',
            'You run the Chair right to the wire; in the end a handful of votes on the other benches go elsewhere, and a handful is all it takes. Respectfully heard, narrowly beaten — and noted.',
            'The House weighs you and a rival and, by the narrowest margin, prefers the rival. You shake their hand on the floor and let it be known, quietly, that you will be back.',
          ])
          : rng.pick([
            'You are too partisan a figure, too thin in the seniority, to carry a cross-party ballot — and the House knows it. The Chair goes comfortably to an elder statesman, and you return to the benches none the worse for trying.',
            'A backbencher with your record was never going to win the respect of all sides at once. Your name is read out to polite, scattered support, and the grey-haired grandee everyone expected takes the Chair.',
            'The House wants a referee it already trusts, and that is not yet you. You poll a respectable handful and return to the green benches, the experience banked for a more senior day.',
            'Standing for Speaker on a thin record was always a long shot, and so it proves: the votes simply are not there. The grandees prevail, as the grandees usually do, and you go back to the benches.',
          ]),
        deltas,
      };
    }

    case 'committeeChairContest': {
      const incumbent = card.payload?.incumbent === true;
      const dept = card.payload?.dept as DepartmentId;
      const committee = committeeNameFor(dept, state.arena);
      const chair = committeeChairNoun(state.arena);
      const chamber = chamberAt(state.arena, state.day);
      const house = chamber.houseThe;
      // the Commons votes as a House; a devolved group decides in a room upstairs
      const commons = chamber.committee.houseBallot;
      // guard: only a pure backbencher can chair — if the player has since taken
      // office or the Chair, an incumbent loses the chair and the contest passes
      if (!canChairCommittee(state)) {
        if (incumbent) clearCommitteeChair(state, 'votedOut');
        return { text: 'Events have moved on, and the committee chooses its chair without you.', deltas };
      }
      if (choiceIndex === 1) {
        if (incumbent) {
          clearCommitteeChair(state, 'votedOut');
          state.history.push({
            kind: 'event', date: state.day,
            headline: `${state.player.name} steps down as ${chair} of the ${committee}`,
          });
          return { text: `You let the chairmanship go and return to the ordinary business of the backbenches.`, deltas };
        }
        gain('profile', 2, 'Profile');
        return { text: 'You decide against putting your name forward, at least for now.', deltas };
      }
      const s = state.player.stats;
      const affinity = new Set<DepartmentId>([
        ...causeDepartments(state.player.causes ?? []),
        ...(BACKGROUNDS[state.player.background]?.deptAffinity ?? []),
      ]);
      // a chair is elected by the whole House: competence and profile carry it, party
      // standing helps marshal votes, expertise in the brief (affinity) earns respect,
      // and a few years' seniority makes a more credible candidate than a newcomer.
      const yearsServed = Math.max(0, (state.day - state.player.enteredParliament) / 365);
      const seniority = Math.min(8, yearsServed * 0.6); // modest, caps ~13 years
      const score = 0.35 * s.competence + 0.3 * s.profile + 0.25 * s.partyStanding + 0.1 * s.integrity
        + (incumbent ? 12 : 0) + (affinity.has(dept) ? 6 : 0) + seniority + rng.normal(0, 8);
      // a backbencher's bid is ~10% easier to win (threshold lowered 70 → 63)
      if (score >= 63) {
        const decisive = score >= 78; // a commanding mandate vs a squeaker
        setCommitteeChair(state, dept);
        if (incumbent) {
          // the prestige/expertise reward for another term in the chair
          gain('profile', 2, 'Profile');
          gain('competence', 2, 'Competence');
          state.history.push({
            kind: 'event', date: state.day,
            headline: `${state.player.name} re-elected ${chair} of the ${committee}`,
          });
          return {
            text: decisive
              ? rng.pick(commons ? [
                `The corridor keeps you without a fight: no serious rival even troubles the ballot, and you keep the ${chair.toLowerCase()} of the ${committee} for another term.`,
                `A record of fair, forensic scrutiny pays its dividend — you are returned to the ${chair.toLowerCase()} of the ${committee} comfortably, with members from every side glad to keep you.`,
              ] : [
                `The group keeps you in the ${chair.toLowerCase()} of the ${committee} for another term without a word against: your record on the corridor did the work.`,
                `Nobody in the group wants it enough to say so; the ${committee} stays yours, and the whips are glad of one decision that made itself.`,
              ])
              : rng.pick(commons ? [
                `The committee corridor keeps you, if only just: a challenger runs you closer than last time, but you hold the ${chair.toLowerCase()} of the ${committee}.`,
                `It is a contest this time, not a coronation — but when the ballot closes you have the numbers, and the gavel of the ${committee} stays in your hand.`,
              ] : [
                `A colleague wants it this time, and the group has to choose: a show of hands in a room upstairs, and you keep the ${chair.toLowerCase()} of the ${committee} by a margin nobody writes down.`,
                `It is a contest in the group this time, not a coronation — but you have the numbers in the room, and the gavel of the ${committee} stays in your hand.`,
              ]),
            deltas,
          };
        }
        gain('profile', 5, 'Profile');
        gain('competence', 3, 'Competence');
        gain('partyStanding', 2, 'Standing');
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} elected ${chair} of the ${committee}`,
        });
        return {
          text: decisive
            ? rng.pick(commons ? [
              `It is barely a contest: your name carries ${house} on the first ballot. You are the new ${chair} of the ${committee} — a backbench platform with real teeth.`,
              `Members from all sides line up behind you, and the rival fields melt away. You take the ${chair.toLowerCase()} of the ${committee} with a mandate to match.`,
            ] : [
              `The group puts your name forward and nobody else's: you are the new ${chair} of the ${committee}, a backbench platform with real teeth.`,
              `Your record does the work and the group backs you without a vote worth the name. The ${chair.toLowerCase()} of the ${committee} is yours for the term.`,
            ])
            : rng.pick(commons ? [
              `The ballot goes your way — narrowly, after a real fight. You are the new ${chair} of the ${committee}, a backbench platform with real teeth.`,
              `You edge it on a knife-edge ballot, a better-connected rival pushed aside by a handful of votes. The ${chair.toLowerCase()} of the ${committee} is yours.`,
            ] : [
              `The group splits and a better-connected rival makes it a contest; you have the numbers in the room, narrowly, and the ${chair.toLowerCase()} of the ${committee} is yours.`,
              `A knife-edge show of hands in a committee room upstairs, and the ${committee} is yours — a backbench platform with real teeth.`,
            ]),
          deltas,
        };
      }
      // lost the contest
      if (incumbent) {
        clearCommitteeChair(state, 'votedOut');
        state.history.push({
          kind: 'event', date: state.day,
          headline: `${state.player.name} loses the ${chair.toLowerCase()} of the ${committee}`,
        });
        return {
          text: rng.pick([
            `Your colleagues turn to a fresh face this time. You lose the chair and return to the ordinary backbenches.`,
            `The room decides it has heard enough from you for one parliament. The gavel passes to someone newer, and you take your old seat in the body of the committee.`,
            `Your tenure ends not with a scandal but with a shrug: the House wants a change, and you are the change it makes. Back to the green benches.`,
          ]),
          deltas,
        };
      }
      gain('profile', 2, 'Profile');
      return {
        text: rng.pick([
          `The chairmanship goes to a better-connected colleague. Your candidacy was noted, if not rewarded.`,
          `The gavel goes to someone with more friends in more corridors. You ran a decent campaign; decent, this time, was not enough.`,
          `A rival with a fuller contacts book takes the chair. You shake their hand for the cameras and file the grievance away for next time.`,
          `The whips' preferred name carries the room, and it is not yours. You return to the back benches a fraction more known, and a fraction more determined.`,
        ]),
        deltas,
      };
    }

    default:
      return { text: 'Time passes.', deltas };
  }
}

/** strip the Speakership and return the player to their own party's backbenches,
 *  with the respect an ex-Speaker carries (a one-off profile/standing head-start) */
function loseSpeakership(state: GameState, _rng: Rng, how: 'resigned' | 'leftOffice'): void {
  delete state.player.flags._isSpeaker;
  state.player.officeId = null;
  state.player.officeSinceDay = null;
  state.history.push({ kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: null, how });
  // the comeback edge: a former Speaker is widely respected on return to the fray
  gainStat(state, 'profile', 6);
  gainStat(state, 'partyStanding', 8);
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${state.player.name} returns to the backbenches as ${PARTIES[state.player.partyId].shortName} MP`,
  });
}

// ---------- resign office / sack ministers (player-initiated, from the UI) ----------

/** the player resigns their current office and returns to the backbenches.
 *  As leader/PM this opens a succession (an NPC takes over). */
export function resignOfficeCore(state: GameState, rng: Rng): void {
  if (!state.player.officeId) return;
  if (state.player.officeId === 'speaker') {
    loseSpeakership(state, rng, 'resigned');
    return;
  }
  if (playerIsLeader(state)) {
    const party = state.player.partyId;
    state.player.officeId = null;
    state.history.push({ kind: 'roleChange', arena: state.arena ?? 'uk', date: state.day, officeId: null, how: 'resigned' });
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${state.player.name} resigns as ${partyNameIn(party, state.arena)} leader`,
    });
    gainStat(state, 'integrity', 3);
    resolveNpcLeadership(state, rng, party);
    return;
  }
  stripOffice(state, rng, 'resigned');
  gainStat(state, 'integrity', 3);
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${state.player.name} returns to the backbenches`,
  });
}

/** A government-party MP moves against their own (NPC) Prime Minister. A
 *  frontbencher must resign their post to do so (the high-impact form); a
 *  backbencher submits a letter. Wrecks relations with the leader and whips,
 *  pressures the PM, and sometimes topples them — opening a leadership contest
 *  the player can enter. Impact scales with seniority. Returns narrative text. */
export function callForPmResignationCore(state: GameState, rng: Rng): { text: string } {
  if (
    !playerInGovernment(state) || playerIsLeader(state) || !state.player.hasSeat ||
    state.government.pmId === 'player' || !executiveInBeing(state)
  ) {
    return { text: 'There is no sitting Prime Minister of your party to move against.' };
  }
  const tier = playerTier(state);
  const frontbench = tier >= 1;
  const pmName = state.characters[state.government.pmId]?.name ?? 'the Prime Minister';

  if (frontbench) stripOffice(state, rng, 'resigned');

  adjustRelationship(state, 'leader', -(10 + tier * 5));
  adjustRelationship(state, 'chiefWhip', -(8 + tier * 4));
  gainStat(state, 'partyStanding', -(6 + tier * 2));
  gainStat(state, 'profile', 3 + tier * 2);
  gainStat(state, 'integrity', 2);

  const weight = 4 + tier * 6;
  const prior = state.government.pmHeavePressure ?? 0;
  state.government.pmHeavePressure = prior + weight;

  const pollsPct = calibratedPolling(state, state.player.partyId);
  let pmWeakness = 0;
  if (pollsPct < 30) pmWeakness += (30 - pollsPct) * 0.01;
  pmWeakness += prior / 200;
  const p = clamp(0.05 + weight / 120 + pmWeakness, 0.03, 0.85);

  state.history.push({
    kind: 'event', date: state.day,
    headline: frontbench
      ? `${state.player.name} resigns and calls on ${pmName} to go`
      : `${state.player.name} submits a letter of no confidence in ${pmName}`,
  });

  if (rng.chance(p)) {
    state.government.pmHeavePressure = 0;
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${pmName} resigns as Prime Minister under pressure`,
    });
    openLeadershipVacancy(state, rng, state.government.governingParty);
    return {
      text: `Your move lands. Within days ${pmName} concedes the numbers are hopeless and resigns. The leadership is open — and you are free to stand.`,
    };
  }
  return {
    text: `${pmName} shrugs it off, and the whips mark your card. The wound is real but not yet fatal — and your standing with the leadership is in ruins.`,
  };
}

/** In opposition (or a minor party), the player moves against their own party
 *  leader — the mirror of calling on the PM to resign, for a leader who is not in
 *  No. 10. A frontbencher resigns first; a backbencher submits a letter. */
export function callForLeaderResignationCore(state: GameState, rng: Rng): { text: string } {
  const leaderId = getRelationship(state, 'leader')?.characterId;
  if (
    !state.player.hasSeat || playerIsLeader(state) ||
    playerInGovernment(state) || !leaderId || leaderId === 'player'
  ) {
    return { text: 'There is no leader of your party to move against right now.' };
  }
  const tier = playerTier(state);
  const frontbench = tier >= 1;
  const leaderName = characterName(state, leaderId);

  if (frontbench) stripOffice(state, rng, 'resigned');

  adjustRelationship(state, 'leader', -(10 + tier * 5));
  adjustRelationship(state, 'chiefWhip', -(8 + tier * 4));
  gainStat(state, 'partyStanding', -(6 + tier * 2));
  gainStat(state, 'profile', 3 + tier * 2);
  gainStat(state, 'integrity', 2);

  const weight = 4 + tier * 6;
  const prior = state.government.oppLeaderPressure ?? 0;
  state.government.oppLeaderPressure = prior + weight;

  // a leader who can't lift the party in the polls is more vulnerable to a heave
  const pollsPct = calibratedPolling(state, state.player.partyId);
  let weakness = 0;
  if (pollsPct < 32) weakness += (32 - pollsPct) * 0.01;
  weakness += prior / 200;
  const p = clamp(0.05 + weight / 120 + weakness, 0.03, 0.85);

  state.history.push({
    kind: 'event', date: state.day,
    headline: frontbench
      ? `${state.player.name} resigns from the front bench and calls on ${leaderName} to go`
      : `${state.player.name} submits a letter of no confidence in ${leaderName}`,
  });

  if (rng.chance(p)) {
    state.government.oppLeaderPressure = 0;
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${leaderName} resigns as ${PARTIES[state.player.partyId].name} leader under pressure`,
    });
    openLeadershipVacancy(state, rng, state.player.partyId);
    return {
      text: `Your move lands. Within days ${leaderName} accepts the position is hopeless and resigns. The leadership is open — and you are free to stand.`,
    };
  }
  return {
    text: `${leaderName} faces you down and survives — for now. The whips mark your card, and your standing with the party leadership is in ruins.`,
  };
}

/** the player (as PM or LO) sacks the NPC holding a given cabinet/shadow post.
 *  `replacementId`, when given, names a specific bench-pool MP to promote into the
 *  vacancy (the Cabinet-screen picker); otherwise the ablest available hand steps up. */
export function sackMinisterCore(state: GameState, rng: Rng, officeId: OfficeId, replacementId?: string): void {
  if (!playerIsLeader(state)) return;
  // only the PM controls the government cabinet; only the official Leader of the
  // Opposition controls the shadow cabinet. A minor-party / junior-coalition
  // leader controls neither bench.
  let side: 'cabinet' | 'shadowCabinet';
  let benchParty: PartyId;
  if (playerIsPM(state)) { side = 'cabinet'; benchParty = state.government.governingParty; }
  else if (state.player.partyId === state.government.oppositionParty) { side = 'shadowCabinet'; benchParty = state.government.oppositionParty; }
  else return;
  const post = state.government[side].find((p) => p.officeId === officeId);
  if (!post || post.characterId === 'player') return;
  const old = state.characters[post.characterId];
  // in a joint Executive another party's minister is that party's to move, not yours
  if (state.government.executive && postParty(state, post) !== benchParty) return;
  // the sacked minister goes to the backbenches, resenting you (loyalty craters) —
  // and so joins the pool from which a future reshuffle might one day recall them
  if (old) {
    old.officeId = null;
    old.active = true;
    old.loyalty = Math.round(clamp((old.loyalty ?? 0) - 35, -100, 100));
  }
  // promote the named pick if it's a valid pool member; otherwise the ablest hand
  const pool = benchPoolFor(state, benchParty);
  const named = replacementId ? pool.find((c) => c.id === replacementId) : undefined;
  const fresh = named ?? pickAppointee(state, rng, benchParty, officeId, 'talent', pool);
  if (named) {
    named.loyalty = Math.round(clamp((named.loyalty ?? 0) + 15, -100, 100));
  }
  fresh.officeId = officeId;
  post.characterId = fresh.id;
  const title = side === 'cabinet' ? OFFICES[officeId].title : OFFICES[officeId].shadowTitle;
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${state.player.name} sacks ${old?.name ?? 'a minister'}; ${fresh.name} appointed ${title}`,
  });
  // a sacking spends capital: the sacked camp resents you, a small polling cost
  adjustRelationship(state, 'rival', -3);
  applyPollingShock(state, state.player.partyId, -0.15);
}

// ---------- crossing the floor ----------

function partyLeaderId(state: GameState, rng: Rng, party: PartyId): string {
  if (party === state.government.governingParty) return state.government.pmId;
  if (party === state.government.oppositionParty) return state.government.loId;
  const existing = sittingLeader(state, party);
  if (existing) return existing.id;
  const fresh = generateCharacter(rng, usedNamesOf(state), {
    partyId: party, officeId: 'leader', minAge: 42, maxAge: 64,
    competenceMean: 58, traitBias: ['ambitious'],
  }, npcIdCounter(state));
  state.characters[fresh.id] = fresh;
  return fresh.id;
}

function partyWhipId(state: GameState, rng: Rng, party: PartyId): string {
  // the bench's Chief Whip, where the party has a bench with one on it (a party
  // outside the Executive's share-out, or without an official opposition's
  // bench, gets a whip of its own below)
  const benchWhip = party === state.government.governingParty ? state.government.cabinet
    : party === state.government.oppositionParty ? state.government.shadowCabinet : null;
  const whip = benchWhip?.find((p) => p.officeId === 'chiefWhip');
  if (whip && (!state.government.executive || postParty(state, whip) === party)) return whip.characterId;
  // in a joint Executive a whip minted for a party off the benches is kept, not
  // minted again each call (the Commons path is left exactly as it was)
  if (state.government.executive) {
    const sitting = Object.values(state.characters).find(
      (c) => c.active && c.partyId === party && c.officeId === 'chiefWhip' && c.id !== 'player'
    );
    if (sitting) return sitting.id;
  }
  const fresh = generateCharacter(rng, usedNamesOf(state), {
    partyId: party, officeId: 'chiefWhip', competenceMean: 55,
    traitBias: ['fixer', 'ruthless'],
  }, npcIdCounter(state));
  state.characters[fresh.id] = fresh;
  return fresh.id;
}

// ---------- continue as protégé ----------

/** archive the retiring player as a viewable "mentor" record. Their own career
 *  entries are lifted out of the shared history feed and stored here. */
function snapshotMentor(state: GameState): Mentor {
  const career: HistoryEntry[] = state.history.filter((h) =>
    h.kind === 'roleChange' || h.kind === 'leadershipContest' || h.kind === 'mayoralty' ||
    h.kind === 'enteredParliament' || h.kind === 'election' ||
    // concurrent-overlay roles a backbencher/minister can hold (select-committee
    // chairmanships, Deputy PM / First Secretary) so the mentor timeline is complete
    h.kind === 'committeeTenure' || h.kind === 'deputyOverlay' || h.kind === 'equalitiesBrief' || h.kind === 'caucusTenure');
  const pmTenures: PmTenure[] = (state.pmHistory ?? [])
    .filter((t) => t.characterId === 'player')
    .map((t) => ({ ...t }));
  const p = state.player;
  return {
    id: `mentor_${(state.mentors?.length ?? 0) + 1}`,
    name: p.name, gender: p.gender, age: p.age, partyId: p.partyId,
    background: p.background, avatar: p.avatar, causes: [...p.causes],
    stats: { ...p.stats },
    career, pmTenures,
    retiredDay: state.day,
    legacy: state.gameOver?.legacy ?? buildLegacy(state),
  };
}

/** an active non-player leader for a party, generating one if the seat is empty
 *  (the player held the leadership and is now leaving the stage). */
function npcSuccessorLeader(state: GameState, rng: Rng, party: PartyId): string {
  const existing = sittingLeader(state, party);
  if (existing) return existing.id;
  const fresh = generateCharacter(rng, usedNamesOf(state), {
    partyId: party, officeId: 'leader', minAge: 45, maxAge: 64,
    competenceMean: 60, traitBias: ['ambitious'],
  }, npcIdCounter(state));
  state.characters[fresh.id] = fresh;
  return fresh.id;
}

/** an NPC takes over the governing (largest) party: head of government where
 *  the Executive stands, First Minister-designate with no tenure where it does not */
function npcTakesHeadParty(state: GameState, id: string, name: string): void {
  const g = state.government;
  g.pmId = id;
  g.pmSinceDay = state.day;
  if (executiveInBeing(state)) recordPmChange(state, id);
  state.history.push({
    kind: 'event', date: state.day,
    headline: executiveInBeing(state)
      ? `${name} becomes ${chamberOf(state.arena).head}`
      : `${name} takes over as ${partyNameIn(g.governingParty, state.arena)} leader, with no Executive to head`,
  });
}

/** strip every world reference to the outgoing 'player' so a fresh backbencher can
 *  take their place: hand off the premiership / opposition leadership to NPCs and
 *  refill any front-bench seat the player occupied. */
function vacatePlayerRoles(state: GameState, rng: Rng): void {
  const g = state.government;
  if (g.pmId === 'player') {
    const succ = npcSuccessorLeader(state, rng, g.governingParty);
    const c = state.characters[succ];
    if (c) { c.officeId = 'leader'; c.active = true; }
    npcTakesHeadParty(state, succ, c?.name ?? 'A new leader');
  }
  if (g.loId === 'player') {
    const succ = npcSuccessorLeader(state, rng, g.oppositionParty);
    g.loId = succ;
    recordLoChange(state, succ);
    const c = state.characters[succ];
    if (c) { c.officeId = 'leader'; c.active = true; }
  }
  for (const bench of [g.cabinet, g.shadowCabinet]) {
    for (const post of bench) {
      if (post.characterId === 'player') {
        const party = bench === g.cabinet ? g.governingParty : g.oppositionParty;
        post.characterId = newFrontbencher(state, rng, party, post.officeId).id;
      }
    }
  }
}

/** seat the new protégé and rebuild their personal circle in the existing world. */
function installProtege(state: GameState, rng: Rng, input: CreationInput, oldSeatId: string): Player {
  const party = input.partyId;
  const mods = BACKGROUNDS[input.background].statMods;
  // the by-election is fought in the mentor's vacated seat when possible, else a
  // comfortable seat the party already holds
  let seatId = oldSeatId;
  if (!state.seatMap.some((s) => s.id === seatId)) {
    const held = state.seatMap.filter((s) => s.winner === party);
    seatId = (held[0] ?? state.seatMap[0]).id;
  }
  // a Commons protégé may fight it elsewhere: the party's safest seat in the
  // region they chose, where it holds one
  const moveTo = input.byElectionRegion;
  if (moveTo && (state.arena ?? 'uk') === 'uk') {
    const there = state.seatMap
      .filter((s) => s.region === moveTo && s.winner === party)
      .sort((a, b) => (b.shares[party] ?? 0) - (a.shares[party] ?? 0));
    if (there.length > 0) {
      seatId = there[0].id;
      for (const s of state.seatMap) delete s.isPlayerSeat;
      there[0].isPlayerSeat = true;
    }
  }
  // the protégé's home nation follows the seat they fight (the mentor's, or the
  // one chosen above) — NOT the region picker's default (the protégé flow skips the Party step,
  // leaving region at contestsRegions[0] = 'scotland' for GB-wide parties, which
  // would wrongly make a non-Scottish-seat protégé eligible for Scotland Secretary)
  const seatRegion = state.seatMap.find((s) => s.id === seatId)?.region ?? input.region;

  const player: Player = {
    name: input.name, gender: input.gender, age: input.age, partyId: party,
    background: input.background, region: seatRegion, avatar: input.avatar,
    stats: {
      profile: clamp(20 + (mods.profile ?? 0), 0, 100),
      partyStanding: clamp(40 + (mods.partyStanding ?? 0), 0, 100),
      competence: clamp(42 + (mods.competence ?? 0), 0, 100),
      constituencyApproval: clamp(52 + (mods.constituencyApproval ?? 0), 0, 100),
      integrity: clamp(55 + (mods.integrity ?? 0), 0, 100),
    },
    officeId: null, officeSinceDay: null, rebellionCount: 0, flags: {},
    seatId, hasSeat: true, enteredParliament: state.day,
    causes: (input.causes ?? []).slice(0, 3), favours: [], promises: [],
    ...(input.wing ? { wing: input.wing } : {}),
  };
  state.player = player;

  // a fresh personal circle, reusing the sitting leader / whip of the chosen party
  const rels: Relationship[] = [];
  const leaderId = partyLeaderId(state, rng, party);
  if (leaderId && leaderId !== 'player') {
    rels.push({
      characterId: leaderId, kind: 'leader', value: rng.int(-5, 15) + newLeaderWarmth(state, leaderId),
    });
  }
  const whipId = partyWhipId(state, rng, party);
  if (whipId && whipId !== 'player') rels.push({ characterId: whipId, kind: 'chiefWhip', value: rng.int(-5, 10) });
  const mentorChar = generateCharacter(rng, usedNamesOf(state), {
    partyId: party, minAge: 55, maxAge: 72, competenceMean: 60,
    traitBias: ['principled', 'loyal'], region: input.region,
  }, npcIdCounter(state));
  state.characters[mentorChar.id] = mentorChar;
  rels.push({ characterId: mentorChar.id, kind: 'mentor', value: rng.int(25, 45) });
  const ally = generateCharacter(rng, usedNamesOf(state), {
    partyId: party, minAge: Math.max(28, input.age - 6), maxAge: input.age + 6,
    competenceMean: 52, traitBias: ['charming', 'loyal'],
  }, npcIdCounter(state));
  state.characters[ally.id] = ally;
  rels.push({ characterId: ally.id, kind: 'ally', value: rng.int(30, 50) });
  const rival = generateCharacter(rng, usedNamesOf(state), {
    partyId: party, minAge: Math.max(28, input.age - 6), maxAge: input.age + 8,
    competenceMean: 58, traitBias: ['ambitious', 'ruthless'],
  }, npcIdCounter(state));
  state.characters[rival.id] = rival;
  rels.push({ characterId: rival.id, kind: 'rival', value: rng.int(-30, -10) });
  const journalist = generateCharacter(rng, usedNamesOf(state), {
    partyId: 'ind', minAge: 32, maxAge: 58, competenceMean: 60,
    traitBias: ['ruthless', 'charming'],
  }, npcIdCounter(state));
  state.characters[journalist.id] = journalist;
  rels.push({ characterId: journalist.id, kind: 'journalist', value: rng.int(-10, 10) });
  state.relationships = rels;

  return player;
}

/** Carry on a finished world as the retired player's protégé: a brand-new player
 *  character of the same party enters at a by-election; the old player is archived
 *  as a viewable mentor. Party and era are locked to the mentor's by the UI. */
export function continueAsProtegeCore(state: GameState, rng: Rng, input: CreationInput): void {
  const oldSeatId = state.player.seatId;
  // 1. archive the retiree (reads their career entries before we prune them)
  state.mentors = [...(state.mentors ?? []), snapshotMentor(state)];
  // 1b. re-attribute the retiree's PM/LO tenures from 'player' to the mentor: the world
  // chronicle keeps them (under the mentor's name), and the protégé's end-screen stats no
  // longer agglomerate the mentor's time/spells as PM (buildLegacy filters by 'player')
  const mentorId = state.mentors[state.mentors.length - 1].id;
  for (const t of state.pmHistory ?? []) if (t.characterId === 'player') t.characterId = mentorId;
  for (const t of state.loHistory ?? []) if (t.characterId === 'player') t.characterId = mentorId;
  // 2. keep only the world chronicle; the retiree's personal career lives in the mentor
  state.history = state.history.filter((h) => h.kind === 'event');
  // 3. hand the retiree's offices to NPCs and clear every 'player' reference
  vacatePlayerRoles(state, rng);
  // 4. install the fresh backbencher via a by-election in the mentor's old seat
  installProtege(state, rng, input, oldSeatId);
  state.history.push({
    kind: 'enteredParliament', date: state.day,
    seatName: state.seatMap.find((s) => s.id === state.player.seatId)?.name ?? 'a by-election',
  });
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${input.name} wins a by-election and enters ${chamberAt(state.arena, state.day).houseThe} for ${partyNameWithArticle(input.partyId, state.arena)}`,
  });
  // 5. reset all player-specific transient state and resume play
  state.gameOver = null;
  state.currentCard = null;
  state.forcedQueue = [];
  state.cardHistory = {};
  state.calendarDone = {};
  state.lastCardId = null;
}

/** the player crosses the floor to a new party */
export function changeParty(state: GameState, rng: Rng, newParty: PartyId): void {
  const oldParty = state.player.partyId;
  if (newParty === oldParty || playerIsLeader(state)) return;

  if (state.player.officeId) {
    stripOffice(state, rng, 'leftOffice');
  }
  // the old party's mayoral candidate is the old party's: the selection goes with them
  if (state.player.mayorCandidacy) {
    const name = mayoraltyName(playerMayoralty(state));
    delete state.player.mayorCandidacy;
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${state.player.name} stands down as ${partyNameWithArticle(oldParty, 'uk')}’s candidate for ${name}`,
    });
  }
  state.forcedQueue = state.forcedQueue.filter((e) => e.kind !== 'mayorDraft' && e.kind !== 'mayorElection');
  resetWing(state);
  state.player.partyId = newParty;
  state.player.rebellionCount = 0;

  // a defector starts near the bottom of the new pecking order
  state.player.stats.partyStanding = clamp(30 + rng.int(-4, 4), 0, 100);
  gainStat(state, 'constituencyApproval', -8);
  gainStat(state, 'integrity', -4);

  // old friendships cool; old rivals gloat
  adjustRelationship(state, 'mentor', -15);
  adjustRelationship(state, 'ally', -15);
  adjustRelationship(state, 'rival', -10);

  // new leader and whips, starting lukewarm at best — an Independent has neither
  if (newParty !== 'ind') {
    replaceLeader(state, partyLeaderId(state, rng, newParty), rng.int(-5, 5));
    const whipRel = state.relationships.find((r) => r.kind === 'chiefWhip');
    if (whipRel) {
      whipRel.characterId = partyWhipId(state, rng, newParty);
      whipRel.value = rng.int(-5, 5);
    }
  }

  // part of your personal mandate follows you — weakened
  const seat = state.seatMap.find((s) => s.id === state.player.seatId);
  if (seat) {
    const oldShare = seat.shares[oldParty] ?? 0;
    const moved = oldShare * 0.55;
    seat.shares[oldParty] = oldShare - moved;
    seat.shares[newParty] = (seat.shares[newParty] ?? 0) + moved;
  }
  state.player.flags.defected = 1;

  state.history.push({
    kind: 'event', date: state.day,
    headline: newParty === 'ind'
      ? `${state.player.name} resigns the whip to sit as an Independent`
      : `${state.player.name} crosses the floor to join ${partyNameWithArticle(newParty, state.arena)}`,
  });
}

// ---------- the leader's election campaign ----------

/** five make-or-break stages; choices genuinely move national polling */
function resolveLeaderCampaignChoice(
  state: GameState,
  rng: Rng,
  card: DrawnCard,
  choiceIndex: number,
  deltas: StatDelta[],
  push: (label: string, delta: number) => void
): { text: string; deltas: StatDelta[] } {
  const step = (card.payload?.step as number) ?? 1;
  const party = state.player.partyId;
  // leader campaigns run ~10% harder: good days help a little less, bad days
  // hurt a little more, so a strong campaign can rescue a close race but a
  // careless one is punished.
  const shock = (pts: number) => {
    const adjusted = pts >= 0 ? pts * 0.9 : pts * 1.1;
    applyPollingShock(state, party, adjusted);
    push('National polls', Math.round(adjusted * 10) / 10);
  };
  const stat = (k: keyof GameState['player']['stats'], d: number, label: string) => {
    const applied = gainStat(state, k, d);
    if (applied !== 0) push(label, applied);
  };

  switch (step) {
    case 1: // the grid
      if (choiceIndex === 0) {
        shock(0.6);
        return { text: 'Message discipline it is: three words, repeated until your own team begs for mercy and the public starts finishing your sentences. Dull, proven, effective.', deltas };
      }
      if (choiceIndex === 1) {
        if (rng.chance(0.5)) {
          shock(1.6);
          stat('profile', 3, 'Profile');
          return { text: 'The rallies are enormous from day one. The footage of crowds spilling out of halls reframes the whole contest as a movement. Momentum is a real and dangerous thing, and right now it is yours.', deltas };
        }
        shock(-1.2);
        return { text: 'The rallies look great and move nothing: you are talking to people who already agree with you while the swing voters watch someone else. "Vanity campaign," mutters a strategist, off the record but loudly.', deltas };
      }
      shock(rng.chance(0.55) ? 0.9 : -0.6);
      return { text: 'Rapid rebuttal: a war room that never sleeps and a leader who is always, exhaustingly, on. Some days you set the agenda; some days you only chase it.', deltas };

    case 2: // manifesto
      if (choiceIndex === 0) {
        if (rng.chance(0.5)) {
          shock(1.4);
          return { text: 'The bold offer detonates across the front pages — and, against the strategists\' every instinct, it lands. "Finally, something to vote FOR," says the vox pop that gets replayed all week.', deltas };
        }
        shock(-1.1);
        return { text: 'Bold, yes. Costed? The IFS has questions by lunchtime and your Treasury team has answers by — well, they\'re still working on it. The launch week is spent defending arithmetic.', deltas };
      }
      if (choiceIndex === 1) {
        shock(0.3);
        return { text: 'A manifesto with no hostages to fortune: every promise pre-tested, every number triple-checked. Bulletproof and slightly beige. Nobody is excited; nobody is alarmed. You can work with that.', deltas };
      }
      if (choiceIndex === 2) {
        shock(0.8);
        stat('integrity', -3, 'Integrity');
        return { text: 'You lift the other side\'s most popular policy wholesale and dare them to complain. They do, at length, which means a week of coverage explaining that you now own their best idea.', deltas };
      }
      // choice 3 — the uncosted megabet: occasionally electrifying, usually a trap
      if (rng.chance(0.3)) {
        shock(2.4);
        stat('profile', 2, 'Profile');
        return { text: 'The giant, uncosted pledge is reckless and magnificent and it catches fire. The country, it turns out, was desperate for someone to promise something enormous. The strategists exhale; the bond markets do not.', deltas };
      }
      shock(-2.4);
      stat('integrity', -2, 'Integrity');
      return { text: 'The eye-catching promise unravels on contact with a calculator. "How will you pay for it?" becomes the only question of the week, and you have no answer that survives a follow-up. The number eats the campaign.', deltas };

    case 3: // tv debate
      if (choiceIndex === 0) {
        if (rng.chance(0.45)) {
          shock(1.9);
          stat('profile', 3, 'Profile');
          return { text: 'You go for them from the opening answer and never let go. By the third exchange they are visibly rattled; the snap poll gives the night to you by twenty points. Campaigns turn on nights like this. This one just did.', deltas };
        }
        shock(-1.5);
        return { text: 'The aggression reads as desperation under the studio lights. Their calm, sad shake of the head — rehearsed, obviously, but effective — becomes the clip. The snap poll stings.', deltas };
      }
      if (choiceIndex === 1) {
        shock(0.6);
        return { text: 'You rise above the bait, answer the questions, and talk to the camera like an adult addressing adults. No fireworks, no disasters. The pundits score it a draw; the focus groups quietly score it to you.', deltas };
      }
      if (choiceIndex === 2) {
        if (rng.chance(0.55)) {
          shock(1.7);
          stat('profile', 3, 'Profile');
          return { text: 'The zinger lands so perfectly the studio audience breaks the no-applause rule. It is the headline, the meme, and the moment. Your team watches it seventeen times on the bus home.', deltas };
        }
        shock(-1.3);
        return { text: 'You deploy the rehearsed line a beat too early, into the wrong context, and it dies in the silence. Their counter — clearly also rehearsed — does not. The internet is unkind.', deltas };
      }
      // choice 3 — go personal: a nasty gamble that usually rebounds on you
      if (rng.chance(0.3)) {
        shock(1.8);
        stat('integrity', -3, 'Integrity');
        return { text: 'The character assault is brutal and it works: rattled and wounded, they never recover their footing. You win the night and lose a little of yourself doing it.', deltas };
      }
      shock(-2.2);
      stat('integrity', -4, 'Integrity');
      return { text: 'The personal attack curdles in the room. "That was beneath the office," they say quietly, and eight million people agree. You look like a bully; the sympathy — and the polls — swing to them.', deltas };

    case 4: // the wobble
      if (choiceIndex === 0) {
        shock(0.7);
        stat('integrity', 2, 'Integrity');
        return { text: 'Candidate suspended by 8am, corrected costings by noon, and you take every question until the room runs dry. "Grip" is the word in the write-ups. The wobble becomes a footnote.', deltas };
      }
      if (choiceIndex === 1) {
        if (rng.chance(0.5)) {
          shock(0.4);
          return { text: 'You announce something enormous and shiny at 9am and the press pack, magpies all, chases it. By Thursday nobody remembers the wobble. Cynical, effective, noted.', deltas };
        }
        shock(-1.6);
        return { text: 'The dead cat fails to bounce. Now there are two stories: the wobble, and the transparent attempt to bury it. The campaign loses three days it did not have.', deltas };
      }
      if (choiceIndex === 2) {
        stat('integrity', -3, 'Integrity');
        if (rng.chance(0.5)) {
          shock(1.0);
          return { text: 'Your opposition research lands like a depth charge — suddenly it is their candidates, their costings, their crisis. Brutal stuff. The gap moves your way while everyone\'s hands get dirty.', deltas };
        }
        shock(-1.0);
        return { text: 'The counter-attack misfires: your dossier has a factual error in paragraph two, and the story becomes your campaign\'s methods. The phrase "gutter politics" attaches itself to your lapel.', deltas };
      }
      // choice 3 — blame the media and stonewall: looks evasive, usually backfires
      if (rng.chance(0.25)) {
        shock(0.4);
        return { text: 'You refuse to play, attack the framing, and — just this once — the press tires of the story before you do. A narrow escape that emboldens entirely the wrong instincts.', deltas };
      }
      shock(-1.9);
      stat('integrity', -2, 'Integrity');
      return { text: 'Refusing to engage reads as guilt. The empty podium, the cancelled interviews, the "leader in hiding" chyron — the silence becomes a louder story than the wobble ever was.', deltas };

    case 5: // battleground blitz
      if (choiceIndex === 0) {
        shock(0.5);
        stat('partyStanding', 2, 'Standing');
        return { text: 'You spend the week in the heartlands, shoring up the wall. Less glamorous than raiding enemy territory, but the candidates there will remember who came when it mattered — and their seats hold the line.', deltas };
      }
      if (choiceIndex === 1) {
        if (rng.chance(0.5)) {
          shock(1.3);
          return { text: 'The raid into their marginals is audacious and the local coverage is rapturous — a leader who turns up where they\'re "not supposed to win" makes everyone recalculate the map.', deltas };
        }
        shock(-0.7);
        return { text: 'The marginals raid stretches the machine thin, and the heartland candidates mutter to journalists about being abandoned. The map was a gamble; the gamble was noticed.', deltas };
      }
      if (choiceIndex === 2) {
        if (rng.chance(0.35)) {
          shock(2.0);
          stat('profile', 3, 'Profile');
          return { text: 'The unlikely coalition turns out to exist. The rallies swell, the registration numbers spike, and the pollsters start muttering about turnout models being wrong. Something is happening out there.', deltas };
        }
        shock(-1.0);
        return { text: 'The new coalition fails to materialise where it counts. The rallies were real; the votes, the data people gently explain, were not where the bus went. A week the campaign won\'t get back.', deltas };
      }
      // choice 3 — coast on the lead: complacency the voters tend to punish
      if (rng.chance(0.25)) {
        shock(0.3);
        return { text: 'You ease off, project the serene confidence of a winner, and the lead — miraculously — holds. You will never admit how close you came to throwing it away with a fortnight of nothing.', deltas };
      }
      shock(-1.6);
      stat('partyStanding', -2, 'Standing');
      return { text: 'Coasting was a mistake. The lead was soft, the other side never stopped running, and "complacent" becomes the word that follows you to polling day. Your own MPs watch the tightening polls and remember who eased off.', deltas };

    case 6: // final broadcast
      if (choiceIndex === 0) {
        shock(0.8);
        stat('integrity', -2, 'Integrity');
        return { text: 'Fear works — it always has. The final broadcast paints the other morning in convincing grey, and the late deciders break the way frightened people break. You sleep badly and poll well.', deltas };
      }
      if (choiceIndex === 1) {
        shock(0.6);
        stat('profile', 2, 'Profile');
        return { text: 'You close on hope: the better country, the morning after. Whatever happens tomorrow, it is the broadcast people will quote when they talk about this campaign.', deltas };
      }
      shock(0.5);
      stat('competence', 2, 'Competence');
      return { text: 'Boring, reliable, ready: the closing message is a firm handshake of a broadcast. No poetry, no risk. In nervous times, the dull candidate is the comfort food of democracies.', deltas };

    default: // step 7 — get out the vote
      if (choiceIndex === 0) {
        shock(rng.chance(0.6) ? 1.2 : 0.3);
        stat('partyStanding', 2, 'Standing');
        return { text: 'Every door, every marginal, until your activists\' knuckles ache. Ground game doesn\'t trend on the news, but it turns soft leads into seats. Now there is nothing left to do but count.', deltas };
      }
      if (choiceIndex === 1) {
        shock(rng.chance(0.5) ? 1.0 : -0.4);
        return { text: 'A dawn-to-dusk media marathon: every sofa, every phone-in, every drive-time slot. You are hoarse by lunch and ubiquitous by dusk. High-risk, high-visibility.', deltas };
      }
      shock(0.4);
      return { text: 'You trust the machine, project serene confidence, and let the operation do its work. Calm is contagious. Polls close at ten.', deltas };
  }
}

// ---------- legacy ----------

/** who was governing on a given day (reconstructed from election history) */
export function governingPartyAt(state: GameState, date: number): PartyId {
  let gov = PARLIAMENTS[state.startEra].governingParty;
  for (const e of Object.values(state.elections).sort((a, b) => a.date - b.date)) {
    if (e.date <= date) gov = e.governingParty;
  }
  return gov;
}

// ---------- prime-ministerial succession ----------

function pmNameAndParty(state: GameState, characterId: string): { name: string; partyId: PartyId } {
  if (characterId === 'player') {
    return { name: state.player.name, partyId: state.player.partyId };
  }
  const c = state.characters[characterId];
  return {
    name: c?.name ?? 'the Prime Minister',
    partyId: c?.partyId ?? state.government.governingParty,
  };
}

/** record a change of Prime Minister: close out the outgoing spell and open a new
 *  one. No-op if the same person is already the open incumbent. */

/** record a change of Leader of the Opposition: close out the outgoing spell and
 *  open a new one. No-op if the same person is already the open incumbent, or if
 *  no real LO is named yet (empty id). */

/** rebuild pmHistory for a pre-v6 save from the existing history feed */
export function reconstructPmHistory(state: GameState): PmTenure[] {
  const out: PmTenure[] = [];
  const push = (rec: PmTenure) => {
    const prev = out[out.length - 1];
    if (prev && prev.endDay === null) prev.endDay = rec.startDay;
    out.push(rec);
  };
  const charByName = (name: string) =>
    Object.values(state.characters).find((c) => c.name === name);
  for (const h of state.history) {
    if (h.kind === 'roleChange' && h.how === 'becamePM') {
      push({
        characterId: 'player', name: state.player.name,
        partyId: h.partyId ?? state.player.partyId, startDay: h.date, endDay: null,
      });
    } else if (h.kind === 'event' && / becomes Prime Minister$/.test(h.headline)) {
      const name = h.headline.replace(/ becomes Prime Minister$/, '');
      const c = charByName(name);
      push({
        characterId: c?.id ?? name, name,
        partyId: c?.partyId ?? state.government.governingParty, startDay: h.date, endDay: null,
      });
    }
  }
  const cur = state.government.pmId;
  const last = out[out.length - 1];
  if (!last || last.characterId !== cur) {
    const { name, partyId } = pmNameAndParty(state, cur);
    push({ characterId: cur, name, partyId, startDay: state.government.pmSinceDay, endDay: null });
  }
  if (out.length === 0) {
    const { name, partyId } = pmNameAndParty(state, cur);
    out.push({ characterId: cur, name, partyId, startDay: state.parliamentStart, endDay: null });
  }
  return out;
}

/** one-word rating + a one-line characterisation of the whole career */
/** natural "a champion of …" phrasing per cause — the display labels ("The
 *  Economy") don't read cleanly appended to "a champion of", so we keep a short
 *  lowercase form here. */
const CHAMPION_PHRASE: Record<CauseId, string> = {
  economy: 'the economy',
  inequality: 'the fight against inequality',
  publicServices: 'the public services',
  environment: 'the environment',
  immigration: 'border control',
  defence: 'the national defence',
  foreignAffairs: "Britain's place in the world",
  housing: 'the housebuilders',
  lawAndOrder: 'law and order',
  education: 'education',
};

/** the strongest cause the player consistently championed, if any reached the
 *  aligned-pick threshold. Reads the hidden per-cause tallies (flags._champ_*),
 *  which accrue from the recurring "stood up for your cause" beats (bumpHeldCauses)
 *  plus the once-per-career delivery/collision cards (bumpCause). Ties break by the
 *  CauseId ordering — deterministic, never shown as a number. */
export const CHAMPION_THRESHOLD = 4;
function strongestChampionCause(state: GameState): CauseId | undefined {
  const causeIds: CauseId[] = [
    'economy', 'inequality', 'publicServices', 'environment', 'immigration',
    'defence', 'foreignAffairs', 'housing', 'lawAndOrder', 'education',
  ];
  let best: CauseId | undefined;
  let bestTally = 0;
  for (const cause of causeIds) {
    const tally = (state.player.flags['_champ_' + cause] as number) ?? 0;
    if (tally > bestTally) { bestTally = tally; best = cause; }
  }
  return bestTally >= CHAMPION_THRESHOLD ? best : undefined;
}

/** bespoke tail clause when the career ended via an accepted "chosen exit"
 *  (peerage / international / executive / university). Integrity-tinted for the
 *  executive cash-out. Returns '' when the career did not end via an exit. */
function exitVerdictClause(state: GameState): string {
  const role = state.player.flags._acceptedExit as
    | 'peerage' | 'international' | 'executive' | 'university' | undefined;
  switch (role) {
    case 'peerage':
      return ' who now sits on the red benches';
    case 'international':
      return ' who left for the world stage';
    case 'executive':
      return state.player.stats.integrity <= 45
        ? ' who cashed out'
        : ' who cashed out at the end';
    case 'university':
      return ' who retired to academia';
    default:
      return '';
  }
}

function careerVerdict(
  state: GameState,
  level: number, everSpeaker: boolean, everDeputyPM: boolean,
  everGreatOffice: boolean, everMinister: boolean, everChiefRole: boolean, chiefNoun: string,
  stats: PlayerStats, rebellions: number, years: number, everCommitteeChair = false,
  yearsAsPM = 0,
  /** the chamber the career's highest rung was reached in */
  apexArena: ArenaId = 'uk',
  /** the mayoralty held longest, where there was one: its own rung, below a
   *  cabinet seat and above the chief roles, as on the end-screen title */
  mayorName = ''
): { rating: string; verdict: string } {
  const devolved = apexArena !== 'uk';
  const place = chamberOf(apexArena).place;
  // only an actual Minister of State (tier 3+) earns the "Minister" rating; a
  // PPS / parliamentary aide / Whip falls through to the backbencher ratings
  const realMinister = level === 1 && everMinister;
  let rating: string;
  if (level === 4) {
    rating = devolved
      ? 'First Minister'
      : (stats.integrity >= 68 && years >= 12 && yearsAsPM >= 7 ? 'Colossus' : 'Statesman');
  } else if (everSpeaker) {
    rating = 'Speaker';
  } else if (level === 3) {
    rating = 'Contender';
  } else if (everDeputyPM || level === 2) {
    rating = 'Heavyweight';
  } else if (mayorName) {
    rating = 'Mayor';
  } else if (everChiefRole) {
    // Chief Whip / Chief Secretary: senior, but below the full cabinet
    rating = 'Senior Minister';
  } else if (realMinister) {
    rating = 'Minister';
  } else if (everCommitteeChair) {
    rating = 'Committee Chair';
  } else {
    rating = years >= 15 ? 'Stalwart' : 'Footnote';
  }

  // characterise the style of the career: adjectives modify the office directly,
  // noun-phrases ("a household name") are appended as a clause so the grammar
  // never reads "A a household name …"
  const adjectives: string[] = [];
  const nouns: string[] = [];
  if (stats.integrity >= 70) adjectives.push('principled');
  else if (stats.integrity <= 35) adjectives.push('unscrupulous');
  if (rebellions >= 4) adjectives.push('rebellious');
  if (stats.profile <= 30) adjectives.push('low-profile');
  // a "household name" only for those who reached a top office: a great office of
  // state, a party leader (PM / LO / minor-party), the Deputy PM, or the Speaker
  const topOffice = everGreatOffice || level >= 3 || everDeputyPM || everSpeaker || !!mayorName;
  if (stats.profile >= 75 && topOffice) nouns.push('a household name');
  if (stats.competence >= 75) nouns.push('a safe pair of hands');

  const office =
    level === 4 ? (devolved ? `First Minister of ${place}` : 'Prime Minister')
    : everSpeaker ? (devolved ? chamberOf(apexArena).speakerTitle : 'Speaker of the House')
    : level === 3 ? 'party leader'
    : everDeputyPM ? (devolved ? 'Deputy First Minister' : 'Deputy Prime Minister')
    : level === 2 ? (devolved ? ministerialTitlesAt(apexArena, state.day).senior.replace(/\s+for$/, '') : 'cabinet minister')
    : mayorName ? mayorName
    : everChiefRole ? chiefNoun
    : realMinister ? 'junior minister'
    : everCommitteeChair ? (devolved ? `committee ${committeeChairNoun(apexArena).toLowerCase()}` : 'select committee chair')
    : 'backbencher';
  const adj = adjectives.slice(0, 2).join(', ');
  // article agrees by SOUND with whatever word actually leads the phrase — the
  // first adjective ("an unscrupulous…") or, with no adjective, the office noun.
  const lead = adj || office;
  // a career spent consistently championing one cause appends its own clause —
  // it never changes the rating word, only the flavour of the verdict.
  const champ = strongestChampionCause(state);
  if (champ) nouns.push(`a champion of ${CHAMPION_PHRASE[champ]}`);

  let phrase = adj ? `${aOrAn(lead)} ${adj} ${office}` : `${aOrAn(office)} ${office}`;
  // join the trailing noun-clauses cleanly: "… and a household name", or
  // "… , a household name and a champion of the environment".
  if (nouns.length === 1) phrase += ` and ${nouns[0]}`;
  else if (nouns.length > 1) {
    phrase += `, ${nouns.slice(0, -1).join(', ')} and ${nouns[nouns.length - 1]}`;
  }
  let verdict = titleCase(phrase);
  // a chosen exit adds a trailing relative clause, set off by a comma and kept in
  // its own (non-title) casing so "who now sits on the red benches" reads as prose, not a label.
  const exitClause = exitVerdictClause(state);
  if (exitClause) verdict += `,${exitClause}`;
  return { rating, verdict: `${verdict}.` };
}

// ---------- the metro-mayor interlude ----------

/** the player wins the mayoralty: out of the Commons for the term */
export function becomeMayor(state: GameState, rng: Rng, m: Mayoralty): void {
  if (state.player.officeId) stripOffice(state, rng, 'resigned');
  clearCommitteeChair(state, 'resigned');
  releaseSeatCandidacy(state);
  state.player.hasSeat = false;
  delete state.player.mayorCandidacy;
  // a live scandal belongs to the House you have left
  delete state.player.flags.scandal;
  delete state.player.flags.scandal_stage;
  state.player.mayor = { mayoralty: m.id, since: state.day, nextElection: nextMayoralElection(m, state.day), electionsWon: 1 };
  state.player.flags._lastMayorDraftDay = state.day;
  state.history.push({ kind: 'mayoralty', date: state.day, action: 'start', mayoralty: m.id, label: m.name });
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${state.player.name} resigns from the Commons to take office as ${m.name}`,
  });
}

/** the mayoralty ends: back in the Commons on a won count, or out of office on a
 *  lost one with a candidacy for the next general election so the wilderness has
 *  a way out. Either way the record City Hall gave them comes with them. */
export function leaveMayoralty(state: GameState, rng: Rng, how: 'returned' | 'lost' | 'resigned'): void {
  const mayor = state.player.mayor;
  if (!mayor) return;
  const label = mayoraltyName(playerMayoralty(state));
  const senior = servedFullTerm(state);
  delete state.player.mayor;
  state.history.push({
    kind: 'mayoralty', date: state.day, action: 'end', mayoralty: mayor.mayoralty, label, electionsWon: mayor.electionsWon,
  });
  // not asked to run again for a good while
  state.player.flags._lastMayorDraftDay = state.day;
  // cabinet rank after a full term, a minister's below it: the first offer comes
  // early, the post is not automatic. The bonus fades from today either way.
  const peak = Number(state.player.flags._peakTier ?? 0);
  state.player.flags._incomingTier = Math.max(peak, senior ? 4 : 3);
  state.player.flags._incomingDay = state.day;
  // whichever seat comes next has never seen you
  state.player.flags._seatSinceDay = state.day;
  if (how === 'returned') {
    // the calendar stood still while you were away
    const seat = state.seatMap.find((s) => s.id === state.player.seatId);
    if (seat) state.player.region = seat.region;
    initCalendar(state);
    state.history.push({
      kind: 'event', date: state.day,
      headline: `${state.player.name} returns to the Commons${seat ? ` as MP for ${seat.name}` : ''}; ${label} passes to a successor`,
    });
    return;
  }
  if (how === 'lost') markSeatCandidacy(state, rng);
}

/** a sitting mayor wins the leadership of their party from City Hall: the
 *  mayoralty is resigned, the leadership taken with no seat, the calendar (which
 *  stood still while they were away) restarted. The next general election
 *  decides whether they can sit. */
export function makeOutsideLeader(state: GameState, rng: Rng): void {
  const label = mayoraltyName(playerMayoralty(state));
  const party = state.player.partyId;
  leaveMayoralty(state, rng, 'resigned');
  makePlayerLeader(state, rng);
  initCalendar(state);
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${state.player.name} resigns as ${label} to lead ${partyNameWithArticle(party, 'uk')} from outside the Commons`,
  });
}

/** a selected candidate who has become party leader in the meantime withdraws */
export function withdrawMayorCandidacy(state: GameState): void {
  const name = mayoraltyName(playerMayoralty(state));
  delete state.player.mayorCandidacy;
  state.player.flags._lastMayorDraftDay = state.day;
  state.history.push({
    kind: 'event', date: state.day,
    headline: `${state.player.name} withdraws as a candidate for ${name} to lead the party`,
  });
}

/** adopt the player as a Commons candidate in their region, on a seat the party
 *  holds where it can, without flipping it: the count decides. The scheduler's
 *  wilderness gate calls it for a leadership that ended away from the count,
 *  the one place every seatless, office-less path converges. */
export function markSeatCandidacy(state: GameState, rng: Rng): void {
  state.player.seatId = pickSeatFor(state, rng, state.player.partyId, null, {
    region: state.player.region, byPartyStrength: true, candidateOnly: true,
  });
}

/** a mayor who stood for the Commons and lost gives the candidacy back */
function releaseSeatCandidacy(state: GameState): void {
  for (const s of state.seatMap) delete s.isPlayerSeat;
  state.player.seatId = '';
  if (state.player.mayor) delete state.player.mayor.standingForSeat;
}

export function buildLegacy(state: GameState): LegacySummary {
  // career levels: 0 backbencher, 1 minister, 2 cabinet, 3 party leader, 4 PM
  let level = 0;
  // keep the *best* same-level title, not the last: prefer government framing,
  // then great offices of state over other cabinet seats, then seniority
  let cabinetTitle = '';
  let cabinetScore = -1;
  let ministerTitle = '';
  let ministerScore = -1;
  let everSpeaker = !!state.player.flags._wasSpeaker;
  let everGreatOffice = false; // held a great office of state (Chancellor/Home/Foreign)
  let everMinister = false;    // held an actual Minister-of-State+ post (tier 3+)
  // Chief Whip / Chief Secretary are senior but NOT full cabinet — their own rung,
  // ranked above a minister and below a real cabinet seat
  let everChiefRole = false;
  let chiefTitle = '';   // full side title, e.g. "Chief Secretary to the Treasury"
  let chiefNoun = '';    // short verdict noun, e.g. "chief whip"
  let chiefScore = -1;
  // which chamber(s) the player led the government of — a First Minister is not
  // a Prime Minister, and the end screen must not say otherwise
  const headArenas = new Set<ArenaId>();
  let speakerArena: ArenaId = 'uk';
  const leaderArenas = new Set<ArenaId>();
  let cabinetArena: ArenaId = 'uk';
  let ministerArena: ArenaId = 'uk';
  for (const entry of state.history) {
    if (entry.kind !== 'roleChange') continue;
    const entryArena: ArenaId = entry.arena ?? 'uk';
    if (entry.officeId === 'speaker') { everSpeaker = true; speakerArena = entryArena; }
    if (entry.how === 'becamePM') {
      level = Math.max(level, 4);
      headArenas.add(entryArena);
    } else if (entry.how === 'electedLeader') {
      level = Math.max(level, 3);
      leaderArenas.add(entryArena);
    } else if (entry.officeId && entry.officeId !== 'speaker') {
      const office = OFFICES[entry.officeId];
      if (!office) continue;
      // use the framing recorded at the time; fall back for pre-v5 entries
      const inGov = entry.roleSide
        ? entry.roleSide === 'gov'
        : governingPartyAt(state, entry.date) === state.player.partyId;
      // a minor-party seat (SNP/Green/etc., neither government nor the official
      // opposition) carries the role its party actually has — "… Spokesperson
      // for …", "Leader of the …" — not the generic frontbench title.
      const minorPartyName = entry.roleSide === 'minor'
        ? partyNameIn(entry.partyId ?? state.player.partyId, entry.arena ?? 'uk')
        : undefined;      const sideTitle = entryArena !== 'uk'
        ? officeTitleIn(entry.officeId, inGov, entryArena, entry.date, minorPartyName)
        : officeTitleFor(entry.officeId, { inGovernment: inGov, minorPartyName });
      if (office.tier === 4 && (office.id === 'chief_sec' || office.id === PM_CHIEF_SEC || office.id === 'chiefWhip')) {
        // a senior post, but not a full cabinet seat — its own rung below cabinet
        level = Math.max(level, 1);
        everChiefRole = true;
        const score = (inGov ? 1000 : 0) + (office.id === 'chiefWhip' ? 5 : office.id === PM_CHIEF_SEC ? 3 : 0);
        if (score > chiefScore) {
          chiefScore = score;
          chiefTitle = sideTitle;
          chiefNoun = office.id === 'chiefWhip' ? 'chief whip' : 'chief secretary';
        }
      } else if (office.tier === 4) {
        level = Math.max(level, 2);
        if (isGreatOffice(office.id)) everGreatOffice = true;
        const score = (inGov ? 1000 : 0) + (isGreatOffice(office.id) ? 100 : 50);
        // the Leader of the House carries the formal Lord President title on the
        // end screen (the shadow keeps the short title — there is no shadow LPC)
        const legacyTitle = (office.id === 'leader_house' && inGov)
          ? 'Leader of the House of Commons and Lord President of the Council'
          : sideTitle;
        if (score > cabinetScore) { cabinetScore = score; cabinetTitle = legacyTitle; cabinetArena = entryArena; }
      } else if (office.tier >= 1 && office.tier <= 3) {
        level = Math.max(level, 1);
        if (office.tier >= 3) everMinister = true; // a real ministerial post, not PPS/Whip
        const score = (inGov ? 1000 : 0) + office.tier * 10 + (office.rank ?? 0);
        if (score > ministerScore) { ministerScore = score; ministerTitle = sideTitle; ministerArena = entryArena; }
      }
    }
  }
  // a spell as a directly elected mayor: its own rung, below a cabinet seat,
  // named for the office held longest
  const spells = mayorSpans(state.history).map((s) => ({ ...s, days: (s.end ?? state.day) - s.start }));
  const everMayor = spells.length > 0;
  const mayorLabel = spells.length > 0 ? spells.reduce((a, b) => (b.days > a.days ? b : a)).label : '';
  const mayorDays = spells.reduce((a, s) => a + s.days, 0);
  // leading the United Kingdom outranks leading a nation, so Westminster wins when both happened
  const headArena: ArenaId = headArenas.has('uk') ? 'uk' : ([...headArenas][0] ?? 'uk');
  const leaderArena: ArenaId = leaderArenas.has('uk') ? 'uk' : ([...leaderArenas][0] ?? 'uk');
  const everDeputyPM = !!state.player.flags._everDeputyPM;
  const deputyArena = (state.player.flags._everDeputyArena as ArenaId | undefined) ?? 'uk';
  const everCommitteeChair = !!state.player.flags._wasCommitteeChair;
  const caucuses = pairSpans(state.history, 'caucusTenure', (e) => ({ name: e.name }))
    .map((s) => ({ name: s.name, days: (s.end ?? state.day) - s.start }));
  // the chamber of the last committee chaired, for the title's noun (only the
  // span's start entry carries the arena)
  const committeeSpans = pairSpans(state.history, 'committeeTenure', (e) => ({ arena: e.arena ?? 'uk' }));
  const committeeArena: ArenaId = committeeSpans[committeeSpans.length - 1]?.arena ?? 'uk';
  // the Speaker's Chair is a distinct top-tier honour; Deputy PM ranks just below
  // a party leader. Both outrank a plain cabinet seat. A select-committee chair is
  // a notable backbench honour — above a plain MP, below any ministerial office.
  // the chamber the career's HIGHEST rung was reached in — what the end-screen
  // tag and the verdict noun should both be named for
  const apexArena: ArenaId =
    level === 4 ? headArena
    : everSpeaker ? speakerArena
    : level === 3 ? leaderArena
    : level === 2 ? cabinetArena
    : level === 1 ? ministerArena
    : everCommitteeChair ? committeeArena
    : (state.arena ?? 'uk');
  const bestTitle =
    level === 4 ? (headArena === 'uk'
      ? 'Prime Minister'
      : `First Minister of ${chamberOf(headArena).place}`)
    : everSpeaker ? (speakerArena === 'uk' ? 'Speaker of the House of Commons' : chamberOf(speakerArena).speakerTitle)
    : level === 3 ? (leaderArena === 'uk' ? 'Party Leader' : `Party Leader (${chamberOf(leaderArena).place})`)
    : everDeputyPM ? (deputyArena === 'uk' ? 'Deputy Prime Minister' : `Deputy First Minister of ${chamberOf(deputyArena).place}`)
    : level === 2 ? `Cabinet — ${cabinetTitle}${cabinetArena === 'uk' ? '' : ` (${chamberOf(cabinetArena).place})`}`
    : everMayor ? mayorLabel
    : everChiefRole ? chiefTitle
    : level === 1 ? `${ministerTitle}${ministerArena === 'uk' ? '' : ` (${chamberOf(ministerArena).place})`}`
    : everCommitteeChair ? (apexArena === 'uk' ? 'Select Committee Chair' : `Committee ${committeeChairNoun(apexArena)}`)
    : `Backbench ${chamberOf(state.arena).member}`;
  // count only THIS character's own elections — a protégé must not inherit the
  // mentor's wins (state.elections spans the whole dynasty/world)
  const elections = Object.values(state.elections)
    .filter((e) => e.date >= state.player.enteredParliament);
  const electionsWon = elections.filter((e) => e.playerHeldSeat).length;
  const electionsContested = elections.filter((e) => e.playerResult !== null).length;
  const headlines = state.history
    .filter((h) => h.kind === 'event')
    .slice(-10)
    .map((h) => (h as { headline: string }).headline);
  const yearsServed = Math.max(1, Math.round((state.day - state.player.enteredParliament) / 365));
  const playerPmSpells = (state.pmHistory ?? []).filter((t) => t.characterId === 'player');
  const pmStints = playerPmSpells.length;
  const yearsAsPM = Math.floor(
    playerPmSpells.reduce((a, t) => a + ((t.endDay ?? state.day) - t.startDay), 0) / 365
  );
  const leadershipContestsFought = state.history.filter((h) => h.kind === 'leadershipContest').length;
  const leadershipContestsWon = state.history.filter((h) => h.kind === 'leadershipContest' && h.won).length;
  const electionsWonAsLeader = (state.player.flags._electionsWonAsLeader as number) ?? 0;
  const { rating, verdict } = careerVerdict(
    state,
    level, everSpeaker, everDeputyPM, everGreatOffice, everMinister, everChiefRole, chiefNoun,
    state.player.stats, state.player.rebellionCount, yearsServed, everCommitteeChair, yearsAsPM,
    apexArena, mayorLabel
  );
  return {
    yearsServed,
    highestOfficeTitle: bestTitle,
    electionsWon,
    headlines,
    electionsContested,
    rebellions: state.player.rebellionCount,
    becamePM: level === 4,
    becameLeader: level >= 3,
    wasSpeaker: everSpeaker,
    wasDeputyPM: everDeputyPM,
    pmStints,
    yearsAsPM,
    electionsWonAsLeader,
    leadershipContestsWon,
    leadershipContestsFought,
    finalStats: { ...state.player.stats },
    causes: [...(state.player.causes ?? [])],
    rating,
    verdict,
    // a First Minister's spells are spells as First Minister, on the stat rows and
    // in the shared rundown alike
    headOfGovernmentTitle: headArena === 'uk' ? 'Prime Minister' : 'First Minister',
    ...firstMinisterRecord(state),
    ...(caucuses.length > 0 ? { caucusChaired: caucuses.reduce((a, b) => (b.days > a.days ? b : a)).name } : {}),
    ...(everMayor ? {
      wasMayor: true,
      yearsAsMayor: Math.floor(mayorDays / 365),
      // a closed spell carries its count; the open one is the mayor's own
      mayoralElectionsWon: spells.reduce((n, sp) => n + (sp.electionsWon ?? state.player.mayor?.electionsWon ?? 0), 0),
    } : {}),
  };
}

/** Leading a nation is a real apex office and the end screen has to say so.
 *  Read from the role ledger, which keeps every chamber's entries. */
function firstMinisterRecord(state: GameState): Pick<LegacySummary, 'wasFirstMinister' | 'yearsAsFirstMinister' | 'arenasServed'> {
  const arenas: ArenaId[] = [];
  let days = 0;
  let openedAt: number | null = null;
  let was = false;
  for (const entry of state.history) {
    if (entry.kind === 'enteredParliament' || entry.kind === 'arenaChange') {
      const a: ArenaId = entry.kind === 'arenaChange' ? entry.to : (entry.arena ?? 'uk');
      if (!arenas.includes(a)) arenas.push(a);
    }
    if (entry.kind !== 'roleChange') continue;
    const arena: ArenaId = entry.arena ?? 'uk';
    const leading = arena !== 'uk' && entry.officeId === 'leader'
      && (entry.how === 'becamePM' || entry.roleSide === 'gov');
    if (leading && openedAt === null) { openedAt = entry.date; was = true; }
    if (!leading && openedAt !== null) { days += entry.date - openedAt; openedAt = null; }
  }
  if (openedAt !== null) days += state.day - openedAt;
  if (arenas.length === 0) arenas.push('uk');
  return { wasFirstMinister: was, yearsAsFirstMinister: Math.floor(days / 365), arenasServed: arenas };
}
