import { easeDiscontent } from './letters';
import { GameState, PartyId, StatDelta } from '../types/game';
import { EffectSpec } from '../types/content';
import { arenaPolledParties, ballotParties } from './polling';
import { normalisedShares } from '../generation/constituency';
import { adjustRelationship, getRelationship, KIND_LABELS } from './relationships';
import { clamp } from './rng';
import { shiftVote } from './voteFlow';

export const STAT_LABELS: Record<string, string> = {
  profile: 'Profile',
  partyStanding: 'Standing',
  competence: 'Competence',
  constituencyApproval: 'Approval',
  integrity: 'Integrity',
};

function resolveParty(state: GameState, ref: 'own' | 'gov' | PartyId): PartyId {
  if (ref === 'own') return state.player.partyId;
  if (ref === 'gov') return state.government.governingParty;
  return ref;
}

type StatKey = keyof GameState['player']['stats'];

/** Apply a stat change with diminishing returns on gains: the closer a stat is
 *  to 100, the less a positive delta moves it (high-80s is hard, 100 effectively
 *  unreachable through routine play). Negative deltas apply in full. Returns the
 *  *effective* change actually applied, so the UI stays honest. */
export function gainStat(state: GameState, key: StatKey, delta: number): number {
  const current = state.player.stats[key];
  let effective = delta;
  if (delta > 0) {
    const headroom = Math.max(0, 1 - current / 100);
    effective = delta * Math.pow(headroom, 1.5);
    // round to 1dp so small gains near the ceiling don't vanish entirely
    effective = Math.round(effective * 10) / 10;
  }
  const next = clamp(current + effective, 0, 100);
  state.player.stats[key] = next;
  return Math.round((next - current) * 10) / 10;
}

/** Move a party's polling by `deltaPts` points and renormalise within the
 *  ballot that party belongs to: a Northern Ireland party moves the NI ballot
 *  and leaves the GB poll untouched; everyone else moves the chamber's own
 *  ballot. A party on neither is ignored. At Westminster the other side of the
 *  move is felt mostly by the party's neighbours. */
export function applyPollingShock(
  state: GameState,
  party: PartyId,
  deltaPts: number
): void {
  const ni = state.polling.ni;
  if (ni && ni.anchor[party] !== undefined) {
    shockBallot(ni.shares, ballotParties(ni), party, deltaPts);
    return;
  }
  const shares = state.polling.shares;
  if (shares[party] === undefined) return;
  if ((state.arena ?? 'uk') === 'uk') {
    shiftVote(shares, arenaPolledParties(state), party, deltaPts / 100);
  } else {
    shockBallot(shares, arenaPolledParties(state), party, deltaPts);
  }
}

function shockBallot(
  shares: Partial<Record<PartyId, number>>, parties: PartyId[], party: PartyId, deltaPts: number
): void {
  shares[party] = Math.max(0.005, (shares[party] ?? 0) + deltaPts / 100);
  Object.assign(shares, normalisedShares(shares, parties));
}

/** Apply an effect spec to the state. Returns user-facing stat deltas. */
export function applyEffects(state: GameState, spec: EffectSpec): StatDelta[] {
  const deltas: StatDelta[] = [];

  if (spec.stats) {
    for (const [key, delta] of Object.entries(spec.stats)) {
      if (!delta) continue;
      const k = key as StatKey;
      const applied = gainStat(state, k, delta);
      if (applied !== 0) deltas.push({ label: STAT_LABELS[k] ?? k, delta: applied });
    }
  }

  if (spec.relationships) {
    for (const { kind, delta } of spec.relationships) {
      if (!delta) continue;
      adjustRelationship(state, kind, delta);
      deltas.push({ label: KIND_LABELS[kind], delta });
    }
  }

  if (spec.pollingShock) {
    applyPollingShock(
      state,
      resolveParty(state, spec.pollingShock.party),
      spec.pollingShock.delta
    );
  }

  if (spec.discontent) easeDiscontent(state, -spec.discontent);

  if (spec.setFlags) {
    for (const [flag, value] of Object.entries(spec.setFlags)) {
      state.player.flags[flag] = value;
    }
  }

  if (spec.addHeadline) {
    state.history.push({ kind: 'event', date: state.day, headline: spec.addHeadline });
  }

  if (spec.grantFavour) {
    const rel = getRelationship(state, spec.grantFavour.kind);
    if (rel) {
      (state.player.favours ??= []).push({
        kind: spec.grantFavour.kind,
        characterId: rel.characterId,
        note: spec.grantFavour.note ?? '',
      });
    }
  }

  if (spec.spendFavour) {
    // any banked favour counts — favours are one currency; kind records who owes you.
    // Consume the first one; safe no-op when none are banked.
    const favours = state.player.favours;
    if (favours && favours.length > 0) favours.splice(0, 1);
  }

  if (spec.bumpCause) {
    const key = '_champ_' + spec.bumpCause;
    state.player.flags[key] = ((state.player.flags[key] as number) || 0) + 1;
  }

  // a recurring "stood up for your cause" beat bumps the hidden champion tally for
  // every cause the player actually holds (a no-op for a player with no causes), so
  // the "champion of X" verdict accrues through repeated aligned choices over a
  // career rather than only the once-per-career delivery/collision cards
  if (spec.bumpHeldCauses) {
    for (const cause of state.player.causes ?? []) {
      const key = '_champ_' + cause;
      state.player.flags[key] = ((state.player.flags[key] as number) || 0) + 1;
    }
  }

  if (spec.trigger === 'rebel') {
    state.player.rebellionCount += 1;
  }
  // 'resignOffice' and 'leadershipChallenge' triggers are handled by the
  // scheduler/career layer after effects are applied (they queue forced events)

  return deltas;
}
