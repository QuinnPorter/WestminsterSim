import { describe, expect, it } from 'vitest';
import { newTestGame } from '../../test/play';
import { applyElectionAftermath, makePlayerLeader, materializeForced, resolveForcedChoice } from '../career';
import { jumpToArena } from '../arena';
import { nextStep } from '../scheduler';
import { acknowledgeElectionCore, continueCore, resolveChoiceCore } from '../turn';
import {
  VOTE_COOLDOWN_DAYS, confidenceShare, discontentStage, isWounded, stepDiscontent, surviveVote, usesLetters,
} from '../letters';
import { Rng } from '../rng';
import { ElectionResult, GameState, PartyId } from '../../types/game';

/** Labour's leader of the opposition in 2019 */
function leader(seed: number, standing = 60, partyId: PartyId = 'lab'): GameState {
  const g = newTestGame({ seed, era: '2019', partyId });
  makePlayerLeader(g, new Rng(seed));
  g.forcedQueue = [];
  g.nextElectionBy = g.day + 5000;
  g.player.stats = { ...g.player.stats, partyStanding: standing, profile: standing, competence: standing };
  return g;
}

const setPolls = (g: GameState, share: number) => { g.polling.shares[g.player.partyId] = share; };
const headlines = (g: GameState) => g.history.flatMap((h) => (h.kind === 'event' ? [h.headline] : []));

/** months until the letters force a vote, or null inside `years` */
function monthsToVote(g: GameState, years = 12): number | null {
  for (let m = 0; m < years * 12; m++) {
    if (stepDiscontent(g, 0)) return m;
    g.day += 30;
  }
  return null;
}

describe('letters of no confidence', () => {
  it('good polls hold them off, and bad ones bring a vote within about two years', () => {
    const good = leader(1, 70);
    good.player.flags._leaderTookOverPolls = 32;
    setPolls(good, 0.36);
    const bad = leader(1, 45);
    bad.player.flags._leaderTookOverPolls = 32;
    setPolls(bad, 0.24);
    const slow = monthsToVote(good), quick = monthsToVote(bad);
    expect(quick).not.toBeNull();
    expect(quick!).toBeGreaterThanOrEqual(8);
    expect(quick!).toBeLessThan(26);
    expect(slow ?? 999).toBeGreaterThan(54);
  });

  it('warns the player in words, never in numbers', () => {
    const g = leader(2, 45);
    setPolls(g, 0.22);
    g.player.flags._leaderTookOverPolls = 32;
    const before = headlines(g).length;
    expect(monthsToVote(g)).not.toBeNull();
    const said = headlines(g).slice(before);
    expect(said).toHaveLength(2);
    for (const line of said) {
      expect(line).toContain(g.player.name);
      expect(line).not.toMatch(/\d/);
    }
    expect(discontentStage(g)).toBe(2);
  });

  it('a leader who has named the day is left alone until it comes', () => {
    const g = leader(3, 30);
    setPolls(g, 0.15);
    g.player.flags._pledgeResignBy = g.day + 9999;
    expect(monthsToVote(g, 3)).toBeNull();
  });

  it('starts clean for a new leadership, and for one from an older save', () => {
    const g = leader(4, 45);
    setPolls(g, 0.2);
    monthsToVote(g);
    expect(discontentStage(g)).toBe(2);
    g.player.officeSinceDay = g.day;
    expect(stepDiscontent(g, 0)).toBe(false);
    expect(discontentStage(g)).toBe(0);

    const old = leader(5);
    delete old.player.leaderPressure;
    old.player.officeSinceDay = old.day - 2500;
    expect(stepDiscontent(old, 0)).toBe(false);
    expect(old.player.leaderPressure!.discontent).toBe(0);
  });
});

describe('the vote', () => {
  const survival = (g: GameState, extra: Partial<Parameters<typeof confidenceShare>[2]> = {}) => {
    const rng = new Rng(7);
    let n = 0;
    for (let i = 0; i < 400; i++) if (confidenceShare(g, rng, { campaign: 4, ...extra }) >= 50) n++;
    return n / 400;
  };

  it('turns on standing and the polls, and a lost election or a broken word costs votes', () => {
    const strong = leader(6, 80);
    setPolls(strong, 0.36);
    expect(survival(strong)).toBeGreaterThan(0.85);
    const weak = leader(6, 45);
    expect(survival(weak)).toBeLessThan(0.35);

    const g = leader(6, 72);
    g.player.flags._leaderTookOverPolls = 32;
    setPolls(g, 0.32);
    const base = survival(g);
    expect(survival(g, { broken: true })).toBeLessThan(base - 0.2);
    expect(survival(g, { seatsGained: 0 })).toBeLessThan(base - 0.2);
    // losing well is better than losing badly
    expect(survival(g, { seatsGained: 80 })).toBeGreaterThan(survival(g, { seatsGained: -60 }));
    setPolls(g, 0.2);
    expect(survival(g)).toBeLessThan(base - 0.3);
  });

  it('a clear win buys a year; a narrow one buys a year and leaves a wound', () => {
    const g = leader(7);
    surviveVote(g, 72);
    expect(isWounded(g)).toBe(false);
    surviveVote(g, 54);
    expect(isWounded(g)).toBe(true);
    // the letters can be as many as they like: not for a year
    setPolls(g, 0.1);
    const start = g.day;
    const months = monthsToVote(g)!;
    expect(g.day - start).toBeGreaterThanOrEqual(VOTE_COOLDOWN_DAYS);
    expect(months).toBeLessThan(16);
    expect(isWounded(g)).toBe(false);
  });

  it('the count agrees with the outcome, whoever is voting', () => {
    let out = 0, held = 0;
    for (let i = 0; i < 60; i++) {
      const g = leader(100 + i, 64, i % 3 ? 'lab' : 'ld');
      const seats = g.seats[g.player.partyId]!;
      const rng = new Rng(i);
      const card = materializeForced(g, rng, { kind: 'partyCoup' });
      expect(card.title).toBe('A vote of no confidence');
      const { text } = resolveForcedChoice(g, rng, card, i % 3);
      const m = text.match(/(\d+) for you, (\d+) against/);
      expect(!!m).toBe(seats >= 10);
      if (g.player.officeId === 'leader') held++; else out++;
      if (!m) continue;
      expect(Number(m[1]) + Number(m[2])).toBe(seats);
      expect(Number(m[1]) > Number(m[2])).toBe(g.player.officeId === 'leader');
    }
    expect(out).toBeGreaterThan(5);
    expect(held).toBeGreaterThan(5);
  });

  it('a broken pledge and a refused deal both go to the party, not to the House', () => {
    const g = leader(8, 60, 'con');
    const rng = new Rng(1);
    resolveForcedChoice(g, rng, materializeForced(g, rng, { kind: 'resignPrompt', payload: { reason: 'pledgeHonoured' } }), 1);
    expect(g.forcedQueue[0]).toMatchObject({ kind: 'pmPressure', payload: { broken: true } });
    expect(materializeForced(g, rng, g.forcedQueue.shift()!).body).toContain('named a day');
    resolveForcedChoice(g, rng, materializeForced(g, rng, { kind: 'resignPledge' }), 1);
    expect(g.forcedQueue[0].kind).toBe('pmPressure');
  });
});

describe('losing an election as leader', () => {
  function election(g: GameState, governingParty: PartyId, seats: Partial<Record<PartyId, number>>): void {
    const r: ElectionResult = {
      id: 'ge', date: g.day, seats: seats as ElectionResult['seats'], voteShares: { lab: 0.3, con: 0.4 },
      playerResult: null, outcome: 'majority', governingParty, playerHeldSeat: true,
    };
    applyElectionAftermath(g, new Rng(3), r, true, { ...g.seats });
  }
  const prompt = (g: GameState) => g.forcedQueue.find((e) => e.kind === 'resignPrompt');

  it('asks a beaten Leader of the Opposition too, and fighting on means a vote', () => {
    const g = leader(9, 60);
    const before = g.seats.lab!;
    election(g, 'con', { con: 360, lab: before + 20, snp: 45 });
    const ev = prompt(g)!;
    expect(ev.payload).toMatchObject({ reason: 'electionDefeat', refused: true, seatsGained: 20 });
    const rng = new Rng(4);
    const card = materializeForced(g, rng, ev);
    expect(card.body).toContain('more of you than there were');
    g.forcedQueue = [];
    resolveForcedChoice(g, rng, card, 1);
    expect(g.forcedQueue[0]).toMatchObject({ kind: 'partyCoup', payload: { defeat: true, seatsGained: 20 } });
    const vote = materializeForced(g, rng, g.forcedQueue[0]);
    expect(vote.body).toContain('lost the election');
    expect(vote.payload).toMatchObject({ defeat: true, seatsGained: 20 });
  });

  it('leaves a winner alone, with the air cleared', () => {
    const g = leader(10, 50);
    setPolls(g, 0.2);
    monthsToVote(g);
    expect(discontentStage(g)).toBe(2);
    election(g, 'lab', { lab: 340, con: 220, snp: 45 });
    expect(prompt(g)).toBeUndefined();
    expect(discontentStage(g)).toBe(0);
  });
});

describe('the other chambers', () => {
  it('Holyrood\'s leaders answer to their MSPs, and Stormont keeps its own rules', () => {
    const g = newTestGame({ seed: 12, era: '2019', partyId: 'lab', region: 'scotland' });
    const rng = new Rng(12);
    jumpToArena(g, rng, 'scotland', 'lab');
    makePlayerLeader(g, rng);
    expect(usesLetters(g)).toBe(true);
    expect(materializeForced(g, rng, { kind: 'partyCoup' }).body).toContain('MSPs');
    g.arena = 'ni';
    expect(usesLetters(g)).toBe(false);
    expect(materializeForced(g, rng, { kind: 'partyCoup' }).title).toBe('The heave');
  });
});

describe('leading a party is hard but fair', () => {
  it('a strong player wins about two contests in five and leads for around six years', () => {
    // stats never below 75, thirty years, a sensible but not a perfect player.
    // Measured over 240 careers: 39% of contests won, spells of 6.5 years (median),
    // the middle half between 4.8 and 8.5; with no floor, 13% and 4.9 years.
    let won = 0, fought = 0;
    const spells: number[] = [];
    for (let i = 0; i < 56; i++) {
      const era = (['2010', '2015', '2017', '2019', '2024'] as const)[i % 5];
      const g = newTestGame({ seed: 7000 + i, era, partyId: i % 2 ? 'con' : 'lab', age: 38 });
      const rng = new Rng(g.rngState);
      let since = -1;
      for (let turn = 0; turn < 1500 && !g.gameOver && g.day < g.startDay + 30 * 365; turn++) {
        const s = g.player.stats;
        for (const k of Object.keys(s) as (keyof typeof s)[]) s[k] = Math.max(75, s[k]);
        if (g.pendingElectionId) acknowledgeElectionCore(g, rng);
        else if (!g.currentCard) nextStep(g, rng);
        else {
          const { kind, choices } = g.currentCard;
          const pick = kind === 'pmPressure' || kind === 'partyCoup' ? rng.int(1, 2)
            : kind === 'resignPledge' || kind === 'resignPrompt' ? 1
              : kind === 'leadershipStand' || kind === 'leadershipNomination' ? 0
                : rng.chance(0.75) ? 0 : rng.int(0, choices.length - 1);
          resolveChoiceCore(g, rng, pick);
          continueCore(g, rng);
        }
        const leads = g.player.officeId === 'leader';
        if (leads && since < 0) since = g.day;
        if (!leads && since >= 0) { spells.push((g.day - since) / 365); since = -1; }
      }
      if (since >= 0) spells.push((g.day - since) / 365);
      const contests = g.history.filter((h) => h.kind === 'leadershipContest') as { won: boolean }[];
      fought += contests.length;
      won += contests.filter((c) => c.won).length;
    }
    spells.sort((a, b) => a - b);
    const median = spells[spells.length >> 1];
    const measured = `${won} of ${fought} won, median ${median.toFixed(1)} years over ${spells.length} spells`;
    expect(fought, measured).toBeGreaterThan(60);
    expect(won / fought, measured).toBeGreaterThan(0.26);
    expect(won / fought, measured).toBeLessThan(0.52);
    expect(median, measured).toBeGreaterThan(4.5);
    expect(median, measured).toBeLessThan(8.5);
  }, 120_000);
});
