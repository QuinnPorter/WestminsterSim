import { describe, expect, it } from 'vitest';
import { newTestGame } from '../../test/play';
import { LEADERSHIP_LIFE_CARDS } from '../../content/cards/leadershipLife';
import { CONTEST_MOMENTS } from '../../content/contestMoments';
import { ALL_CARDS, fallbackPoolFor } from '../../content/cards';
import { cardEligible, drawCard, makeDrawnCard, resolveTokens } from '../cardEngine';
import { applyEffects } from '../effects';
import { makePlayerLeader, materializeForced, payloadWith, resolveForcedChoice, openNpcContest } from '../career';
import { stepDiscontent, surviveVote } from '../letters';
import { Rng } from '../rng';
import { ContestState, GameState } from '../../types/game';

const group = (prefix: string) => LEADERSHIP_LIFE_CARDS.filter((c) => c.id.startsWith(prefix));
const open = (g: GameState) => LEADERSHIP_LIFE_CARDS.filter((c) => cardEligible(g, c)).map((c) => c.id);

function leader(): GameState {
  const g = newTestGame({ seed: 3, era: '2019', partyId: 'lab' });
  makePlayerLeader(g, new Rng(3));
  g.forcedQueue = [];
  g.nextElectionBy = g.day + 4000;
  stepDiscontent(g, 0);
  return g;
}
const mood = (g: GameState, discontent: number) => { g.player.leaderPressure!.discontent = discontent; };

describe('the leadership cards', () => {
  it('trouble brews only for a leader whose MPs have started writing', () => {
    expect(open(newTestGame({ seed: 3, era: '2019' }))).toEqual([]);
    const g = leader();
    expect(open(g)).toEqual([]);
    mood(g, 20);
    expect(open(g)).toEqual(['lt_dinner', 'lt_honest_letter']);
    mood(g, 35);
    expect(open(g)).toEqual(group('lt_').map((c) => c.id));
  });

  it('a narrow win has a year of its own', () => {
    const g = leader();
    surviveVote(g, 54);
    expect(open(g)).toEqual(expect.arrayContaining(group('lw_').map((c) => c.id)));
    g.day += 400;
    expect(open(g).filter((id) => id.startsWith('lw_'))).toEqual([]);
    surviveVote(g, 80);
    expect(open(g).filter((id) => id.startsWith('lw_'))).toEqual([]);
  });

  it('another party\'s contest is watched by its real names, and only while it runs', () => {
    const g = newTestGame({ seed: 5, era: '2019', partyId: 'lab' });
    openNpcContest(g, new Rng(1), 'con');
    expect(open(g)).toEqual(group('lc_').map((c) => c.id));
    const [front, other] = g.pendingContests![0].contenders.map((id) => g.characters[id].name);
    const body = resolveTokens(g, '{contestparty}: {contestfront}, {contestother}');
    expect(body).toContain(front);
    expect(body).toContain(other);
    // the player's own party's contest is theirs to vote in, not to watch
    g.pendingContests![0].party = 'lab';
    expect(open(g)).toEqual([]);
  });

  it('turn up when they apply', () => {
    const share = (g: GameState, prefix: string) => {
      const rng = new Rng(2);
      let n = 0;
      for (let i = 0; i < 1000; i++) if (drawCard(g, rng, ALL_CARDS, fallbackPoolFor('uk')).id.startsWith(prefix)) n++;
      return n / 1000;
    };
    const g = leader();
    mood(g, 35);
    expect(share(g, 'lt_')).toBeGreaterThan(0.15);
    expect(share(g, 'lt_')).toBeLessThan(0.7);
    const watching = newTestGame({ seed: 5, era: '2019', partyId: 'lab' });
    openNpcContest(watching, new Rng(1), 'con');
    expect(share(watching, 'lc_')).toBeGreaterThan(0.08);
    expect(share(watching, 'lc_')).toBeLessThan(0.5);
  });

  it('move the letters without saying so, and do nothing for anyone who is not a leader', () => {
    const g = leader();
    mood(g, 20);
    expect(applyEffects(g, { discontent: 6 })).toEqual([]);
    expect(g.player.leaderPressure!.discontent).toBeCloseTo(26);
    applyEffects(g, { discontent: -10 });
    expect(g.player.leaderPressure!.discontent).toBeCloseTo(16);
    const mp = newTestGame({ seed: 3, era: '2019' });
    applyEffects(mp, { discontent: 6 });
    expect(mp.player.leaderPressure).toBeUndefined();
  });

  it('leave no token unread', () => {
    const g = leader();
    openNpcContest(g, new Rng(1), 'con');
    for (const card of LEADERSHIP_LIFE_CARDS) {
      const drawn = makeDrawnCard(g, new Rng(1), card);
      const outcomes = card.choices.flatMap((c) => (typeof c.outcomeText === 'string' ? [c.outcomeText] : c.outcomeText.map((o) => o.text)));
      for (const text of [drawn.title, drawn.body, ...drawn.choices.map((c) => c.label), ...outcomes.map((o) => resolveTokens(g, o))]) {
        expect(text, card.id).not.toMatch(/[{}]|undefined|someone's/);
      }
    }
  });
});

describe('who the leadership cards are for', () => {
  it('a party with a handful of seats is not asked about fourteen of its MPs', () => {
    const g = leader();
    mood(g, 35);
    g.seats = { ...g.seats, lab: 20 };
    expect(open(g)).toEqual(['lt_honest_letter', 'lt_rule_yourself_out']);
    g.seats = { ...g.seats, lab: 2 };
    expect(open(g)).toEqual([]);
  });

  it('and its members do the voting, not its MPs', () => {
    const g = leader();
    g.seats = { ...g.seats, lab: 1 };
    for (const payload of [{}, { broken: true }, { defeat: true, seatsGained: 0 }]) {
      for (const choice of [0, 1, 2]) {
        for (let seed = 0; seed < 6; seed++) {
          const copy = structuredClone(g);
          const rng = new Rng(seed);
          const card = materializeForced(copy, rng, { kind: 'partyCoup', payload });
          const out = resolveForcedChoice(copy, rng, card, choice);
          const told = [card.body, ...card.choices.map((c) => c.label), out.text, copy.history[copy.history.length - 1].kind === 'event'
            ? (copy.history[copy.history.length - 1] as { headline: string }).headline : ''].join(' ');
          expect(told).not.toMatch(/\bMPs?\b|parliamentary party|drumming of desks/);
        }
      }
    }
  });

  it('name the whip who has the job now, and nobody who has left', () => {
    const g = leader();
    mood(g, 35);
    const known = g.relationships.find((r) => r.kind === 'chiefWhip')!;
    const now = Object.values(g.characters).find((c) => c.active && c.partyId === 'lab' && c.id !== known.characterId && !c.officeId)
      ?? Object.values(g.characters).find((c) => c.active && c.partyId === 'lab' && c.id !== known.characterId)!;
    for (const c of Object.values(g.characters)) if (c.partyId === 'lab' && c.officeId === 'chiefWhip') c.officeId = null;
    g.characters[known.characterId].active = false;
    expect(open(g)).not.toContain('lt_whips_list');
    now.officeId = 'chiefWhip';
    expect(open(g)).toContain('lt_whips_list');
    const drawn = makeDrawnCard(g, new Rng(1), LEADERSHIP_LIFE_CARDS.find((c) => c.id === 'lt_whips_list')!);
    expect(drawn.body).toContain(now.name);
    expect(drawn.speakerId).toBe(now.id);

    g.characters[g.relationships.find((r) => r.kind === 'rival')!.characterId].active = false;
    expect(open(g)).not.toContain('lt_rule_yourself_out');
    expect(open(g)).not.toContain('lt_dinner');
  });

  it('never say that the coming winner is losing', () => {
    const g = newTestGame({ seed: 5, era: '2019', partyId: 'lab' });
    openNpcContest(g, new Rng(1), 'con');
    const contest = g.pendingContests![0];
    for (const id of contest.contenders) {
      contest.winnerId = id;
      const loser = resolveTokens(g, '{contestother}');
      expect(loser).not.toBe(g.characters[id].name);
      expect(loser).not.toBe(resolveTokens(g, '{contestfront}'));
    }
  });

  it('leave the Speaker out of it', () => {
    const g = newTestGame({ seed: 5, era: '2019', partyId: 'lab' });
    openNpcContest(g, new Rng(1), 'con');
    g.player.officeId = 'speaker';
    expect(open(g)).toEqual([]);
  });
});

describe('a moment in the campaign', () => {
  it('comes between the hustings and the head-to-head, and is worth a few points either way', () => {
    const g = newTestGame({ seed: 7, era: '2019', partyId: 'con' });
    const rivalId = g.government.cabinet[0].characterId;
    const contest: ContestState = {
      party: 'con', shape: 'standard', round: 4, fieldSize: 4, mpTally: { player: 60, [rivalId]: 60 },
      memberBank: 50, momentum: 0, beatsDone: [], justEliminated: [], finalistId: rivalId,
    };
    CONTEST_MOMENTS.forEach((moment, i) => {
      g.day = 4000 - (4000 % CONTEST_MOMENTS.length) + i;
      moment.choices.forEach((_, choice) => {
        for (let seed = 0; seed < 8; seed++) {
          const rng = new Rng(seed);
          g.forcedQueue = [];
          resolveForcedChoice(g, rng, materializeForced(g, rng, { kind: 'leadershipEpisode', payload: payloadWith(contest, { beat: 'hustings' }) }), 2);
          const ev = g.forcedQueue.shift()!;
          expect(ev.payload!.beat).toBe('moment');
          const before = (ev.payload!.contest as ContestState).memberBank;
          const card = materializeForced(g, rng, ev);
          expect(card.title).toBe(moment.title);
          expect(card.body).toContain(g.characters[rivalId].name);
          const out = resolveForcedChoice(g, rng, card, choice);
          expect(out.text).not.toMatch(/[{}]/);
          expect(g.forcedQueue[0].payload!.beat).toBe('headToHead');
          const after = (g.forcedQueue[0].payload!.contest as ContestState).memberBank;
          expect(Math.abs(after - before)).toBeLessThanOrEqual(10);
        }
      });
    });
  });

  it('no answer is much the best on average', () => {
    for (const m of CONTEST_MOMENTS) {
      const worth = m.choices.map((c) => {
        const mid = (o: { members: [number, number] }) => (o.members[0] + o.members[1]) / 2;
        return c.bad ? (c.chance ?? 1) * mid(c.good) + (1 - (c.chance ?? 1)) * mid(c.bad) : mid(c.good);
      });
      expect(Math.max(...worth) - Math.min(...worth), m.title).toBeLessThan(5);
    }
  });
});
