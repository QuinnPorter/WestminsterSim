import {
  ArenaId, BackgroundId, CauseId, DepartmentId, Era, OfficeId, OfficeTier, PartyId,
  PlayerStats, RegionId, RelationshipKind, Arrangement
} from './game';

export type CardTag =
  | 'westminster' | 'constituency' | 'media' | 'personal' | 'party'
  | 'policy' | 'scandal' | 'crisis' | 'campaign' | 'funny' | 'serious';

export interface Requirement {
  /** the chambers this card can fire in. A card that does not say is for the
   *  COMMONS ONLY — the existing corpus was written for Westminster and every
   *  line of it says so, so silence must not mean "anywhere". */
  arena?: ArenaId[];
  minTier?: OfficeTier;
  maxTier?: OfficeTier;
  /** only fire when the player has held at least this rank at some point */
  minPeakTier?: OfficeTier;
  inGovernment?: boolean;
  department?: DepartmentId[];
  /** only fire when the player holds one of these specific offices (e.g. a
   *  non-departmental cabinet role like Leader of the House) */
  office?: OfficeId[];
  era?: Era[];
  stats?: Partial<Record<keyof PlayerStats, { min?: number; max?: number }>>;
  /** flag -> required value; `false` means "must be unset or false" */
  flags?: Record<string, boolean | number>;
  partyIn?: PartyId[];
  /** only fire when the player-leader is in this role (pm/lo/minorLeader) */
  leaderRole?: ('pm' | 'lo' | 'minorLeader')[];
  /** true → only minor/third-party MPs; false → only frontbench-track (gov or
   *  official opposition). Distinguishes third-party scrutiny from shadow cards. */
  minorParty?: boolean;
  /** only fire under these government arrangements (coalition-life cards) */
  arrangementIn?: Arrangement[];
  /** a joint Executive: only fire while it stands, or only while it is collapsed.
   *  A chamber without one counts as formed. */
  executiveStatus?: ('formed' | 'collapsed')[];
  /** true → only before the first general election (the game's ORIGINAL government,
   *  e.g. the 2010 coalition before it ever faces the country) */
  firstParliament?: boolean;
  /** only fire when the player champions at least one of these causes */
  causeIn?: CauseId[];
  /** only fire when the player holds at least one banked favour (favours are one
   *  currency; kind only records who owes you) */
  hasFavour?: boolean;
  /** only fire when the player's seat is in one of these regions */
  region?: RegionId[];
  /** true → only while the player is a sitting metro mayor (out of the
   *  chamber); a card that does not say is for a sitting member */
  mayor?: boolean;
  /** true → only while the player leads their party from outside the chamber
   *  (no seat); a card that does not say is for a sitting member */
  outsideLeader?: boolean;
  /** only fire when the player is at least this old (years) */
  minAge?: number;
  /** only fire when the player has one of these career backgrounds */
  background?: BackgroundId[];
  /** only fire when the player champions ALL of these causes (for collisions) */
  causesAll?: CauseId[];
  /** 'leading' → only while the player chairs a party caucus; 'invitable' →
   *  only while they could be asked to chair their wing's established one */
  caucus?: 'leading' | 'invitable';
  /** only while the player leads a party whose own MPs have begun to turn: 'murmurs'
   *  → from the first grumbling on, 'plot' → once it is organised, 'wounded' → in the
   *  year after only just surviving a vote */
  letters?: 'murmurs' | 'plot' | 'wounded';
  /** the fewest seats the player's party can hold for the card to make sense: one that
   *  counts heads needs heads to count */
  minSeats?: number;
  /** people the card is about, who must still be in the player's party and in politics */
  cast?: RelationshipKind[];
  /** true → only while another big party is choosing a leader (never put to a Speaker) */
  contestElsewhere?: boolean;
}

export type CardTrigger =
  | 'resignOffice' | 'leadershipChallenge' | 'rebel'
  /** accept a scandal and face the resign-or-cling-on reckoning */
  | 'resignScandal'
  /** the coalition partner walks — break the coalition into a minority */
  | 'coalitionBreak'
  /** take the chair of the wing's established caucus */
  | 'takeCaucus';

export interface EffectSpec {
  stats?: Partial<Record<keyof PlayerStats, number>>;
  relationships?: { kind: RelationshipKind; delta: number }[];
  /** percentage points, applied to GB polling then renormalised */
  pollingShock?: { party: 'own' | 'gov' | PartyId; delta: number };
  setFlags?: Record<string, boolean | number>;
  addHeadline?: string;
  trigger?: CardTrigger;
  /** letters of no confidence against a player who leads a party: up is worse. Never
   *  shown to the player, and nothing for anybody else */
  discontent?: number;
  /** bank a favour owed by the current holder of this relationship */
  grantFavour?: { kind: RelationshipKind; note?: string };
  /** spend (consume) one banked favour — any kind qualifies (favours are one currency) */
  spendFavour?: boolean;
  /** bump the hidden "champion of X" tally for this cause */
  bumpCause?: CauseId;
  /** bump the hidden "champion of X" tally for EVERY cause the player holds — for
   *  recurring "stood up for your cause" beats (no-op if the player has no causes) */
  bumpHeldCauses?: boolean;
}

export interface WeightedOutcome {
  weight: number;
  text: string;
  extra?: EffectSpec;
}

export interface CardChoice {
  label: string;
  effects: EffectSpec;
  outcomeText: string | WeightedOutcome[];
}

export interface DecisionCard {
  id: string;
  title: string;
  /** supports {leader} {pm} {whip} {rival} {ally} {mentor} {journalist}
   *  {constituency} {department} {party} {govparty} tokens */
  body: string;
  /** render this relationship's NPC on the card */
  speaker?: RelationshipKind;
  tags: CardTag[];
  requires?: Requirement;
  weight: number;
  cooldownDays: number;
  oncePerCareer?: boolean;
  /** a dilemma over the party line: drawn a little more often while the player
   *  and their leader are on opposite wings */
  wingTension?: boolean;
  /** [min, max] days the clock advances after this card; default [21, 42] */
  advanceDays?: [number, number];
  choices: CardChoice[];
}
