// ---- core ids ----

/** The UK parties are the SAME organisations in every chamber: Scottish Labour is
 *  Labour, the SNP at Holyrood is the SNP at Westminster. Only two parties exist
 *  in a devolved chamber and nowhere else — the Scottish Greens (a separate party
 *  from the Green Party of England and Wales) and Alba. `spk` and `ind` are shared. */
export type PartyId =
  | 'con' | 'lab' | 'ld' | 'snp' | 'green' | 'reform' | 'pc' | 'ukip' | 'brexit'
  | 'dup' | 'sf' | 'sdlp' | 'alliance' | 'uup' | 'tuv' | 'gpni' | 'pbp' | 'spk' | 'ind'
  | 'sgp' | 'alba';

/** which community a Northern Ireland party's members designate as in the
 *  Assembly. Decides the First and deputy First Minister posts and the
 *  cross-community votes; GB parties have no designation. */
export type Designation = 'unionist' | 'nationalist' | 'other';

export type RegionId =
  | 'scotland' | 'wales' | 'ni' | 'london' | 'southEast' | 'southWest'
  | 'east' | 'eastMidlands' | 'westMidlands' | 'northWest' | 'northEast'
  | 'yorkshire';

/** The nations with a devolved legislature a career can be lived in. Northern
 *  Ireland's Assembly is the odd one out: multi-member constituencies rather
 *  than a list, and an Executive every large party sits in by right, with a
 *  First and deputy First Minister from the two communities. What differs is
 *  carried by `ChamberProfile` (`jointExecutive`, `ladder`) and
 *  `GovernmentState.executive`, not by branches in the career engine. */
export type DevolvedArenaId = 'scotland' | 'wales' | 'ni';

/** a chamber a career can be lived in: the Commons, Holyrood, the Senedd or Stormont */
export type ArenaId = 'uk' | DevolvedArenaId;

/** the Whitehall departments. Kept as its own union because `DEPARTMENTS` is
 *  iterated to pick a random portfolio in several places in career.ts — a
 *  widened record there would offer a Westminster minister a devolved brief. */
export type UkDepartmentId =
  | 'treasury' | 'home' | 'foreign' | 'health' | 'education' | 'defence'
  | 'justice' | 'transport' | 'environment' | 'business' | 'dwp' | 'culture'
  | 'housing' | 'energy' | 'scienceTech';

/** briefs that exist only in a devolved cabinet. The shared ones (health,
 *  education, justice, transport, environment, business, culture, housing,
 *  energy) are reused from the Whitehall list rather than duplicated. */
export type DevolvedDepartmentId =
  | 'finance' | 'rural' | 'socialJustice' | 'constitution'
  // the Northern Ireland Executive's departments
  | 'economy' | 'infrastructure' | 'communities' | 'agriculture';

export type DepartmentId = UkDepartmentId | DevolvedDepartmentId;

/** Days since 2019-01-01 (UTC). clock.ts converts to dates. */
export type GameDay = number;

export type Era = '2010' | '2015' | '2017' | '2019' | '2024';

/** broad political causes the player champions — see data/causes.ts */
export type CauseId =
  | 'economy' | 'inequality' | 'publicServices' | 'environment'
  | 'immigration' | 'defence' | 'foreignAffairs' | 'housing'
  | 'lawAndOrder' | 'education';

// ---- parties / parliament ----

export interface Party {
  id: PartyId;
  name: string;
  shortName: string;
  colour: string;
  /** colour readable as text on white, where the main colour is too pale */
  textColour?: string;
  /** -100 left .. +100 right */
  ideology: number;
  contestsRegions: RegionId[];
  /** Sinn Féin: its MPs do not take their seats, so it is excluded from the
   *  Commons majority maths, cannot govern or lead the opposition there, and
   *  is not a player party at Westminster. Read through `abstainsIn`, which is
   *  false in a devolved chamber. */
  abstentionist?: boolean;
  /** can this party plausibly govern / lead the opposition */
  major?: boolean;
  /** the party exists only in this devolved chamber (Scottish Greens, Alba, the
   *  TUV, Green NI, People Before Profit) and never stands for Westminster,
   *  whatever its `contestsRegions` says */
  devolvedOnly?: DevolvedArenaId;
  /** Northern Ireland parties only: the community their members designate as */
  designation?: Designation;
}

export interface SyntheticSeat {
  id: string;
  name: string;
  region: RegionId;
  /** the latest election's vote shares (for display/UI), sum ≈ 1 */
  shares: Partial<Record<PartyId, number>>;
  /** the IMMUTABLE build-time baseline shares — every election swings from this,
   *  so the map never compounds/drifts on its own amplified results */
  base?: Partial<Record<PartyId, number>>;
  winner: PartyId;
  isPlayerSeat?: boolean;
  /** 'list' for an additional-member or closed-list seat, allocated by d'Hondt
   *  after the constituency count; absent = a first-past-the-post constituency */
  kind?: 'constituency' | 'list';
  /** the list region (Holyrood: Glasgow, Lothian…) or multi-member constituency
   *  (Senedd 2026) this seat belongs to. Set on every seat in a devolved chamber. */
  listRegion?: string;
  /** a list seat's place in its region's allocation order (1 = first allocated) */
  listRank?: number;
}

// ---- offices ----

/** 0 backbench, 1 PPS, 2 whip, 3 junior minister, 4 secretary of state, 5 leader/PM */
export type OfficeTier = 0 | 1 | 2 | 3 | 4 | 5;

export type OfficeId = string; // e.g. 'pps', 'whip', 'min_health', 'sos_treasury', 'leader'

export interface Office {
  id: OfficeId;
  /** in-government title */
  title: string;
  /** in-opposition title */
  shadowTitle: string;
  tier: OfficeTier;
  department?: DepartmentId;
  /** within-tier seniority (higher = more senior); used for the Treasury
   *  sub-ladder and end-screen highest-office ordering. Default 0. */
  rank?: number;
  /** territorial offices (Scotland/Wales/NI Secretary) only offered to a player
   *  whose seat is in this region */
  region?: RegionId;
  /** the chamber this office belongs to; defaults to 'uk'. Devolved office ids
   *  are namespaced (`scotland_cabsec_health`) and live in the same flat OFFICES
   *  registry, so every existing `OFFICES[id]` lookup still works. */
  arena?: ArenaId;
}

// ---- people ----

export interface AvatarConfig {
  skin: number;
  hairStyle: number;
  hairColour: number;
  eyes: number;
  brows: number;
  outfit: number;
  outfitColour: number;
  accessory: number;
  bg: number;
}

export type TraitId =
  | 'ambitious' | 'loyal' | 'ruthless' | 'principled'
  | 'charming' | 'dull' | 'maverick' | 'fixer';

export type Gender = 'm' | 'f' | 'nb';

/** where a politician stands within their own party */
export type Wing = 'left' | 'centre' | 'right';

export interface Character {
  id: string;
  name: string;
  gender: Gender;
  age: number;
  partyId: PartyId;
  officeId: OfficeId | null;
  traits: TraitId[];
  /** 0-100 */
  competence: number;
  avatar: AvatarConfig;
  /** false → retired/left politics, kept for history */
  active: boolean;
  /** standing with the sitting player-leader (-100..100). Undefined ≈ neutral (0).
   *  Rises when the player appoints/keeps them, falls when sacked or passed over.
   *  Drives loyalty-vs-talent trade-offs in cabinet-building and coup pressure. */
  loyalty?: number;
  /** set where a leader's choice coloured it; otherwise read off the id and
   *  name. Always through `wingOf` (engine/wings.ts). */
  wing?: Wing;
}

export type RelationshipKind =
  | 'leader' | 'chiefWhip' | 'mentor' | 'rival' | 'ally' | 'journalist' | 'colleague';

export interface Relationship {
  characterId: string;
  kind: RelationshipKind;
  /** -100..100 */
  value: number;
}

/** a banked debt the player can call in at a high-stakes moment */
export interface Favour {
  kind: RelationshipKind;
  characterId: string;
  /** short description of why they owe you, shown when spending it */
  note: string;
}

/** a job promised during a leadership contest — a debt the winner is expected to honour.
 *  `direction: 'made'` is owed BY the player (to be honoured or broken at their first
 *  reshuffle); `direction: 'received'` is owed TO the player by the incoming leader. */
export interface Pledge {
  characterId: string;
  officeId: OfficeId;
  madeDay: GameDay;
  context: 'endorsement' | 'withdrawDeal' | 'finalRally' | 'nomination' | 'unity';
  direction: 'made' | 'received';
}

// ---- player ----

export type BackgroundId =
  | 'advisor' | 'lawyer' | 'business' | 'foreignService' | 'manualLabour'
  | 'teacher' | 'doctor' | 'journalist' | 'military' | 'councillor' | 'mayor'
  | 'tradeUnionist' | 'academic' | 'police';

export interface PlayerStats {
  /** public/media profile */
  profile: number;
  /** standing with the parliamentary party */
  partyStanding: number;
  /** how good you actually are at the job */
  competence: number;
  /** approval back home in the seat */
  constituencyApproval: number;
  /** personal integrity / principle record */
  integrity: number;
}

export interface Player {
  name: string;
  gender: Gender;
  age: number;
  partyId: PartyId;
  background: BackgroundId;
  region: RegionId;
  avatar: AvatarConfig;
  stats: PlayerStats;
  officeId: OfficeId | null;
  /** day the player took their current office (null while a backbencher) */
  officeSinceDay: GameDay | null;
  /** department of the committee the player chairs (a backbench role held
   *  alongside being a member: a Commons select committee, a Holyrood or Senedd
   *  committee, an Assembly statutory committee); null/undefined when none */
  committeeChair?: DepartmentId | null;
  /** Minister for Women and Equalities, held on top of a departmental job. It
   *  goes with that job, on that side of the House, and ends when either does. */
  equalitiesBrief?: { officeId: OfficeId; inGov: boolean };
  /** rebellions in the current parliament */
  rebellionCount: number;
  /** story flags set by cards. String values are used by a few flags that stash a
   *  chosen identity (e.g. the accepted "chosen exit" role) rather than a count/toggle. */
  flags: Record<string, boolean | number | string>;
  seatId: string;
  /** false → lost seat, in the wilderness (or at City Hall: see `mayor`) */
  hasSeat: boolean;
  /** a sitting metro mayor: out of the Commons for the term, with a way back */
  mayor?: MayorState;
  /** a sitting MP selected to run for a mayoralty, between selection and the poll */
  mayorCandidacy?: MayorCandidacy;
  /** day the player first entered parliament */
  enteredParliament: GameDay;
  /** broad causes chosen at career start (0–3) — mostly aesthetic + light weighting */
  causes: CauseId[];
  /** the wing of their party they have picked; absent = never picked, which
   *  reads as the centre. Always through `playerWing` (engine/wings.ts). */
  wing?: Wing;
  /** the party caucus they chair, below cabinet rank in the Commons */
  caucus?: CaucusRole;
  /** how their own MPs feel about them as leader; absent until they lead a party.
   *  Always through engine/letters.ts, and never shown as a number. */
  leaderPressure?: LeaderPressure;
  /** banked favours the player can spend at key moments */
  favours: Favour[];
  /** job promises made or received during leadership contests — the debt ledger */
  promises: Pledge[];
}

/** the letters of no confidence against a player who leads a party */
export interface LeaderPressure {
  /** the day this leadership began: another one starts the count again */
  since: GameDay;
  /** 0-100 */
  discontent: number;
  /** when the count was last brought up to date */
  lastDay: GameDay;
  /** the loudest warning already given: 0 none, 1 murmurs, 2 a plot */
  hint: number;
  /** the day they only just survived a vote */
  woundedDay?: GameDay;
}

/** a caucus the player chairs: a wing of the party, organised */
export interface CaucusRole {
  name: string;
  wing: Wing;
  partyId: PartyId;
  since: GameDay;
  /** the player started it, so it grows from small; otherwise it was already there */
  founded: boolean;
}

/** the player as a directly elected mayor (`data/mayoralties.ts`) */
export interface MayorState {
  mayoralty: string;
  /** the day they took office */
  since: GameDay;
  /** the next mayoral polling day */
  nextElection: GameDay;
  /** mayoral elections won in this spell, the first included */
  electionsWon: number;
  /** standing for a Commons seat at the general election now being fought */
  standingForSeat?: boolean;
}

export interface MayorCandidacy {
  mayoralty: string;
  pollingDay: GameDay;
}

// ---- politics state ----

/** A ballot polled on its own, inside a chamber whose headline poll does not
 *  cover it: Northern Ireland's at Westminster. Its shares are normalised over
 *  `parties` alone, it swings its own seats from its own `anchor`, and it
 *  walks on its own random stream so the GB stream is untouched by it. */
export interface RegionalBallot {
  shares: Partial<Record<PartyId, number>>;
  /** the structural shares the seats' baselines correspond to; its keys are
   *  the parties the ballot polls, in polling order */
  anchor: Partial<Record<PartyId, number>>;
  /** the ballot's own PRNG state */
  rngState: number;
  /** the ballot's shares at its last election, which its polling reverts toward */
  lastResult?: Partial<Record<PartyId, number>>;
}

/** what each party can count on at Westminster, under the weekly polls. It drifts
 *  over the years on a stream of its own (engine/support.ts). */
export interface PublicSupport {
  shares: Partial<Record<PartyId, number>>;
  /** the last quarter it was stepped to */
  lastStep: GameDay;
  rngState: number;
  /** a realignment under way: one party losing ground to another, by quarters */
  realignment?: { from: PartyId; to: PartyId; step: number; left: number };
  /** when the last one began; they are years apart */
  lastRealignment?: GameDay;
}

export interface PollingState {
  /** GB-wide shares, 0..1, sum ≈ 1 (NI parties excluded) */
  shares: Partial<Record<PartyId, number>>;
  lastUpdated: GameDay;
  /** the Northern Ireland ballot, present in the Commons */
  ni?: RegionalBallot;
  /** the slow tide under the GB poll, present in the Commons */
  support?: PublicSupport;
}

export interface PollSnapshot {
  day: GameDay;
  shares: Partial<Record<PartyId, number>>;
  /** the Northern Ireland ballot's shares on that day */
  ni?: Partial<Record<PartyId, number>>;
}

export interface CabinetPost {
  officeId: OfficeId;
  characterId: string; // 'player' refers to the player
}

export type Arrangement = 'majority' | 'minority' | 'supplyConfidence' | 'coalition' | 'executive';

export interface GovernmentState {
  governingParty: PartyId;
  oppositionParty: PartyId;
  /** 'player' if the player is PM */
  pmId: string;
  loId: string;
  cabinet: CabinetPost[];
  shadowCabinet: CabinetPost[];
  /** working majority (excl. SF + Speaker) */
  majority: number;
  /** day the current PM took office (for longevity resignations) */
  pmSinceDay: GameDay;
  /** how the current government holds power */
  /** `'executive'` is Northern Ireland's: the parties sit in government by right */
  arrangement: Arrangement;
  /** formal junior coalition partner — sits in government */
  coalitionPartner?: PartyId;
  /** party propping up a minority on supply & confidence — NOT in government */
  confidencePartner?: PartyId;
  /** consecutive election terms the governing party has held power (incumbent fatigue) */
  termsInPower: number;
  /** accumulated backbench/frontbench pressure on a sitting (NPC) PM to go */
  pmHeavePressure?: number;
  /** accumulated pressure on the player's (NPC) opposition/minor-party leader to go */
  oppLeaderPressure?: number;
  /** the opposition party's polling share (pts) at the moment the current NPC Leader
   *  of the Opposition took over — the baseline a mid-term coup measures the slide from
   *  (the NPC mirror of the player's flags._leaderTookOverPolls) */
  loInheritedPolls?: number;
  /** the cabinet minister (or 'player') currently doubling as Deputy PM / First Secretary */
  deputyPmId?: string;
  /** which deputy title the current deputy holds: Deputy Prime Minister, First
   *  Secretary of State, or Northern Ireland's deputy First Minister */
  deputyTitle?: 'dpm' | 'firstSec' | 'dfm';
  /** the Prime Minister for whom it has been decided whether there is a Chief
   *  Secretary to the Prime Minister: the post is personal to each of them */
  pmChiefSecDecidedFor?: string;
  /** Northern Ireland only: the Executive the Assembly's parties sit in by
   *  right. `governingParty` is the First Minister's party and
   *  `coalitionPartner` the deputy First Minister's; the other ministries are
   *  held by `parties`. */
  executive?: ExecutiveState;
}

/** the Northern Ireland Executive as it stands */
export type ExecutiveCollapseCause = 'dfmWalkout' | 'fmWalkout' | 'noNomination' | 'scandal';

export interface ExecutiveState {
  status: 'formed' | 'collapsed';
  /** every party holding a ministry, the First and deputy First Ministers' first;
   *  kept through a collapse as the membership the designates would re-form */
  parties: PartyId[];
  /** who holds Justice, elected by cross-community vote rather than d'Hondt */
  justiceParty?: PartyId;
  /** the last formation */
  formedDay: GameDay;
  /** set while collapsed: the day the heads ceased to hold office */
  collapsedDay?: GameDay;
  cause?: ExecutiveCollapseCause;
  /** the party refusing to nominate its head */
  blocker?: PartyId;
  /** the end of the current statutory period for filling the offices */
  deadline?: GameDay;
  /** extensions the Secretary of State has granted past the statutory period */
  extensions?: number;
  /** the other ministers stay in post as caretakers until this day; absent means
   *  the cabinet is already empty */
  caretakerUntil?: GameDay;
  /** 0..100: how close the Executive is to a walkout; decays while formed */
  strain?: number;
  /** the player blocker has already been given the last word at the cap */
  capAsked?: boolean;
}

// ---- elections & history ----

export interface CandidateResult {
  name: string;
  partyId: PartyId;
  share: number;
  votes: number;
}

export interface ConstituencyResult {
  seatId: string;
  seatName: string;
  candidates: CandidateResult[];
  winnerPartyId: PartyId;
  playerStood: boolean;
  /** percentage-point swing to/from the player's party */
  swing: number;
  turnout: number;
  majorityVotes: number;
  /** AMS: the player lost the constituency but was returned from the regional
   *  list, as Anas Sarwar and Douglas Ross were in 2021 */
  savedByList?: boolean;
  /** list PR (Senedd 2026): the player's rank on the party list and how many
   *  seats the party took in the constituency, which together decide the result */
  listRank?: number;
  partyListSeats?: number;
}

export type ElectionOutcome = 'majority' | 'minority' | 'hung';

export interface ElectionResult {
  id: string;
  date: GameDay;
  /** the chamber this election was fought in; absent on pre-v10 = the Commons */
  arena?: ArenaId;
  seats: Partial<Record<PartyId, number>>;
  /** AMS: how many of each party's seats came from the regional lists */
  listSeats?: Partial<Record<PartyId, number>>;
  /** the chamber's headline vote: GB-wide at Westminster, with the Northern
   *  Ireland parties kept out so this stays the swing anchor for the GB poll */
  voteShares: Partial<Record<PartyId, number>>;
  /** a separately polled ballot's result, by region: Northern Ireland's vote at
   *  a Westminster election, normalised over the parties its ballot polls */
  regionalShares?: Partial<Record<RegionId, Partial<Record<PartyId, number>>>>;
  playerResult: ConstituencyResult | null;
  outcome: ElectionOutcome;
  governingParty: PartyId;
  playerHeldSeat: boolean;
  /** a joint Executive: whether the heads were nominated after this election */
  formation?: 'formed' | 'none';
}

/** one person's continuous spell as Prime Minister */
export interface PmTenure {
  characterId: string;
  name: string;
  partyId: PartyId;
  startDay: GameDay;
  /** null while still serving */
  endDay: GameDay | null;
}

/** one person's continuous spell as Leader of the Opposition (same shape as PmTenure) */
export interface LoTenure {
  characterId: string;
  name: string;
  partyId: PartyId;
  startDay: GameDay;
  /** null while still serving */
  endDay: GameDay | null;
}

/** a retired player whose world was carried on by a protégé — an archived career
 *  record, viewable from the Profile, not an active NPC in the world */
export interface Mentor {
  id: string;
  name: string;
  gender: Gender;
  age: number;
  partyId: PartyId;
  background: BackgroundId;
  avatar: AvatarConfig;
  causes: CauseId[];
  /** career-end stats snapshot */
  stats: PlayerStats;
  /** the retiree's own career entries (roleChange / leadershipContest / enteredParliament / election) */
  career: HistoryEntry[];
  /** their spells as Prime Minister (slice of pmHistory with characterId 'player') */
  pmTenures: PmTenure[];
  retiredDay: GameDay;
  legacy: LegacySummary;
}

export type HistoryEntry =
  | { kind: 'roleChange'; date: GameDay; officeId: OfficeId | null;
      /** the chamber the role was held in; absent on pre-v10 entries, which are
       *  all Westminster. Kept per-entry so the timeline stays correct after a jump. */
      arena?: ArenaId;
      how: 'appointed' | 'promoted' | 'reshuffled' | 'dismissed' | 'resigned' | 'electedLeader' | 'becamePM' | 'leftOffice' | 'continued';
      /** the gov/opposition/minor framing and party AT THE TIME the role was held,
       *  so the career timeline stays correct after the player crosses the floor */
      roleSide?: 'gov' | 'opp' | 'minor'; partyId?: PartyId;
      /** an explicit timeline label, for composite roles the office id can't express
       *  on its own (e.g. a junior-coalition-partner "Deputy Prime Minister and X") */
      label?: string }
  | { kind: 'election'; date: GameDay; resultId: string; heldSeat: boolean;
      /** the player was a sitting mayor and did not stand */
      bystander?: boolean }
  | { kind: 'event'; date: GameDay; headline: string }
  /** the Deputy-PM / First-Secretary overlay held ON TOP of a brief — a separate,
   *  concurrent timeline track (paired start→end), so it shows alongside the office */
  | { kind: 'deputyOverlay'; date: GameDay; action: 'start' | 'end'; title?: 'dpm' | 'firstSec' | 'dfm'; label?: string;
      /** a Deputy PM who also runs a department: the brief, shown as its own row */
      brief?: string }
  | { kind: 'committeeTenure'; date: GameDay; action: 'start' | 'end'; dept: DepartmentId;
      /** the chamber the committee sits in; absent on older entries, which are all Westminster */
      arena?: ArenaId }
  /** the Women and Equalities brief held on top of a job: its own timeline track */
  | { kind: 'equalitiesBrief'; date: GameDay; action: 'start' | 'end'; label?: string }
  /** a spell chairing a party caucus: its own timeline track */
  | { kind: 'caucusTenure'; date: GameDay; action: 'start' | 'end'; name: string }
  /** a spell as a directly elected mayor: its own timeline track. The end entry
   *  carries the mayoral elections won in the spell. */
  | { kind: 'mayoralty'; date: GameDay; action: 'start' | 'end'; mayoralty: string; label: string; electionsWon?: number }
  | { kind: 'leadershipContest'; date: GameDay; won: boolean; partyId: PartyId }
  /** the player left one chamber for another — the timeline's chamber divider */
  | { kind: 'arenaChange'; date: GameDay; from: ArenaId; to: ArenaId; partyId: PartyId }
  | { kind: 'enteredParliament'; date: GameDay; seatName: string; arena?: ArenaId };

// ---- leadership contest state ----

/** the shape a contest takes, decided at the nomination stage */
export type ContestShape = 'standard' | 'twoHorse' | 'coronation';
/** the campaign lane a standing player picks at launch — colours later beats */
export type ContestLane = 'continuity' | 'change' | 'unity';

/** the single evolving object threaded through every card of ONE leadership
 *  contest, carried in `ForcedEvent.payload.contest`. Reads always go through the
 *  `contestFrom` adapter in career.ts so an older save's flat payload (tallies/round/
 *  fieldSize) degrades gracefully. Two currencies: `mpTally` decides the elimination
 *  ballots, `memberBank` the members' final. */
export interface ContestState {
  party: PartyId;
  shape: ContestShape;
  /** the next numbered ballot to run */
  round: number;
  /** the original field size (feeds the fractured-field term at the final) */
  fieldSize: number;
  /** MP support per candidate id (includes 'player') — the elimination currency */
  mpTally: Record<string, number>;
  /** the player's banked members'-ballot appeal (0–100) — the final currency */
  memberBank: number;
  /** rolling MP-tally momentum, -10..+10 */
  momentum: number;
  /** the launch lane a standing player chose */
  lane?: ContestLane;
  /** episode beats already fired this contest (launch/debate/scrutiny/…) */
  beatsDone: string[];
  justEliminated: { name: string; swungTo: string }[];
  finalistId?: string;
  prevPlayerTally?: number;
  /** the heir let the challenger stand (a legitimacy-earning two-horse race) */
  legitimacy?: boolean;
  /** crowned without a real contest — a never-tested, soft mandate */
  softMandate?: boolean;
  /** a stop-X consolidation has already been applied against the player */
  consolidated?: boolean;
  /** the final week's postal votes are locked in — late swings weigh less */
  postalLock?: boolean;
}

/** a non-player party's leadership contest playing out over several weeks. Unlike
 *  the player's card-based contest, this is a passive interim state that surfaces as
 *  news headlines (open → hustings → result) and resolves itself on `resolveDay`,
 *  installing the pre-picked `winnerId`. Lives in `GameState.pendingContests`. */
export interface NpcContest {
  party: PartyId;
  /** the declared field, named in the opening headline */
  contenders: string[];
  /** pre-selected at open time so the announced field and the eventual winner stay
   *  consistent and the rng draws stay local to the opening tick */
  winnerId: string;
  openDay: GameDay;
  resolveDay: GameDay;
  /** interim news beats already emitted (e.g. 'hustings') */
  beatsDone: string[];
}

// ---- the running card ----

export interface StatDelta {
  label: string;
  delta: number;
}

export type ForcedKind =
  | 'reshuffleOffer' | 'dismissal' | 'resignPrompt'
  | 'campaign' | 'electionNight' | 'lostSeat' | 'wilderness'
  | 'leadershipStand' | 'leadershipBallot' | 'leadershipBacking' | 'leadershipEpisode'
  | 'leadershipNomination' | 'pmReshuffle' | 'playerReshuffle' | 'governmentFormation' | 'pmPressure'
  | 'resignPledge' | 'confidenceVote' | 'partyCoup'
  | 'coalitionTalks' | 'coalitionOffer' | 'pmHeave'
  | 'deputyPmOffer' | 'deputyRemoval' | 'speakerContest'
  | 'committeeChairContest' | 'passedOver'
  | 'exitOffer'
  | 'budget' | 'pmqs' | 'conference'
  /** recruited by the other chamber: Westminster asking a devolved member to stand,
   *  or a devolved party asking a Westminster figure to come and lead it */
  | 'ukRecruit' | 'devolvedDraft'
  /** the metro-mayor interlude: the party asking an MP to run, the mayoral
   *  count, the party offering a sitting mayor a seat back, a lost mayoralty */
  | 'mayorDraft' | 'mayorElection' | 'mayorReturnOffer' | 'lostMayoralty'
  /** a general election watched from City Hall */
  | 'mayorBystander'
  /** leading from outside the chamber: a mayor's party asking them to lead it
   *  without a seat, and the seat they then stand for at the general election */
  | 'outsideDraft' | 'standForSeat'
  /** a joint Executive: a head party's leader deciding whether to walk out, and
   *  the blocker's leader deciding whether to re-form it */
  | 'executiveCrisis' | 'executiveTalks'
  | 'calendar';

export interface DrawnCard {
  /** source card id, or synthetic id for forced/calendar cards */
  cardId: string;
  kind: 'normal' | ForcedKind;
  title: string;
  body: string;
  /** character id rendered on the card */
  speakerId?: string;
  /** `sublabel` is an optional muted second line (e.g. a candidate's current office) */
  choices: { label: string; sublabel?: string }[];
  /** forced-event payload (e.g. offered officeId) */
  payload?: Record<string, unknown>;
  /** set once a choice is made; the card then shows the outcome + Continue */
  outcome?: { text: string; deltas: StatDelta[] };
}

export interface ForcedEvent {
  kind: ForcedKind;
  payload?: Record<string, unknown>;
}

export interface LegacySummary {
  yearsServed: number;
  highestOfficeTitle: string;
  electionsWon: number;
  headlines: string[];
  /** richer scoring — all optional so pre-v6 saved legacies still render */
  electionsContested?: number;
  rebellions?: number;
  becamePM?: boolean;
  becameLeader?: boolean;
  wasSpeaker?: boolean;
  wasDeputyPM?: boolean;
  pmStints?: number;
  /** whole years the player spent as Prime Minister (summed across spells) */
  yearsAsPM?: number;
  /** general elections the player led their party to government */
  electionsWonAsLeader?: number;
  /** leadership contests won / fought (shown as "won of fought") */
  leadershipContestsWon?: number;
  leadershipContestsFought?: number;
  finalStats?: PlayerStats;
  causes?: CauseId[];
  /** one-line characterisation of the career, e.g. "Principled premier" */
  verdict?: string;
  /** single-word rating, e.g. "Footnote" → "Colossus" */
  rating?: string;
  /** "Prime Minister" or "First Minister" — what the head-of-government rows mean */
  headOfGovernmentTitle?: string;
  /** led a devolved government at some point */
  wasFirstMinister?: boolean;
  yearsAsFirstMinister?: number;
  /** every chamber the career sat in, in order */
  arenasServed?: ArenaId[];
  /** held a directly elected mayoralty */
  wasMayor?: boolean;
  yearsAsMayor?: number;
  mayoralElectionsWon?: number;
  /** the party caucus they chaired longest */
  caucusChaired?: string;
}

// ---- arenas ----

/** A chamber the player is not currently in, frozen behind them. The
 *  chamber-shaped fields of GameState stay at the top level while a chamber is
 *  live (so career.ts and scheduler.ts need no changes) and are lifted into one
 *  of these on a move. freezeArena/thawArena in engine/arena.ts move them. */
export interface ArenaSnapshot {
  arena: ArenaId;
  /** the day the chamber was frozen; catchUpArena runs it forward from here */
  frozenDay: GameDay;
  seats: Partial<Record<PartyId, number>>;
  seatMap: SyntheticSeat[];
  government: GovernmentState;
  polling: PollingState;
  pollHistory: PollSnapshot[];
  parliamentStart: GameDay;
  nextElectionBy: GameDay;
  calendarDone: Record<string, number>;
  pendingContests: NpcContest[];
  /** the chamber's own cast — MPs do not sit at Holyrood */
  characters: Record<string, Character>;
  /** the chamber's own succession chronicles, so First Ministers never appear in
   *  the list of Prime Ministers */
  pmHistory: PmTenure[];
  loHistory: LoTenure[];
  /** the immutable swing anchor for this chamber's election model */
  anchorShares: Partial<Record<PartyId, number>>;
  /** the parties on this chamber's ballot */
  polledParties: PartyId[];
  /** the player's seat here, kept so a return lands them back home */
  playerSeatId: string | null;
}

// ---- top level ----

export interface GameState {
  version: number;
  rngState: number;
  day: GameDay;
  startEra: Era;
  startDay: GameDay;

  player: Player;
  characters: Record<string, Character>;
  relationships: Relationship[];

  /** current seat counts */
  seats: Partial<Record<PartyId, number>>;
  seatMap: SyntheticSeat[];
  government: GovernmentState;
  polling: PollingState;
  /** polling snapshots since the last election, for the tracker graph */
  pollHistory: PollSnapshot[];

  history: HistoryEntry[];
  elections: Record<string, ElectionResult>;
  /** succession of Prime Ministers (player and NPC), oldest first */
  pmHistory: PmTenure[];
  /** succession of Leaders of the Opposition (player and NPC), oldest first */
  loHistory?: LoTenure[];
  /** retired player characters whose worlds were carried on as a protégé, oldest first */
  mentors?: Mentor[];

  currentCard: DrawnCard | null;
  /** election result waiting to be shown on the election-night screen */
  pendingElectionId: string | null;
  forcedQueue: ForcedEvent[];
  /** non-player party leadership contests currently under way (resolve over weeks) */
  pendingContests?: NpcContest[];
  /** cardId -> day last played */
  cardHistory: Record<string, GameDay>;
  /** calendar event key -> year last fired */
  calendarDone: Record<string, number>;
  /** id of the last drawn normal card (anti-repetition) */
  lastCardId: string | null;

  parliamentStart: GameDay;
  nextElectionBy: GameDay;

  /** the chamber the player currently sits in. The chamber-shaped fields above
   *  (seats, government, polling, characters…) describe THIS chamber. */
  arena: ArenaId;
  /** chambers the player has left, frozen until they return */
  dormant: Partial<Record<ArenaId, ArenaSnapshot>>;
  /** the live chamber's structural swing anchor (the Commons falls back to the
   *  era's baseline shares when absent) */
  anchorShares?: Partial<Record<PartyId, number>>;
  /** the parties on the live chamber's ballot */
  polledParties?: PartyId[];

  gameOver: null | { reason: 'retired' | 'lostSeat' | 'resigned'; legacy: LegacySummary };
}
