import { describe, expect, it } from 'vitest';
import { newTestGame } from '../../test/play';
import { materializeForced, resolveForcedChoice } from '../career';
import { nominationsGathered, nominationsNeeded } from '../nominations';
import { Rng } from '../rng';
import { DrawnCard, GameState } from '../../types/game';

/** a Conservative of 2019 facing three front-benchers for the leadership */
function field(g: GameState): string[] {
  return Object.values(g.characters)
    .filter((c) => c.active && c.partyId === g.player.partyId && c.officeId?.startsWith('sos_')).slice(0, 3).map((c) => c.id);
}

/** press Stand, and return the card that comes back */
function stand(g: GameState, rng: Rng, ids = field(g)): DrawnCard {
  const card = materializeForced(g, rng, { kind: 'leadershipStand', payload: { candidateIds: ids, shape: 'standard' } });
  resolveForcedChoice(g, rng, card, 0);
  return materializeForced(g, rng, g.forcedQueue.shift()!);
}

function weak(seed: number): GameState {
  const g = newTestGame({ seed, era: '2019', partyId: 'con' });
  g.player.stats = { ...g.player.stats, partyStanding: 40, profile: 35, competence: 45 };
  return g;
}

/** the first weak candidate whose card is the short-of-names one */
function short(seed = 1): { g: GameState; rng: Rng; card: DrawnCard } {
  for (let s = seed; s < seed + 50; s++) {
    const g = weak(s);
    const rng = new Rng(s);
    const card = stand(g, rng);
    if (card.title === 'Short of names') return { g, rng, card };
  }
  throw new Error('nobody fell short');
}

describe('leadership nominations', () => {
  it('asks for 15% of a big party, a tenth of a small one, and nothing of a handful', () => {
    const g = newTestGame({ seed: 1, era: '2019', partyId: 'con' });
    const at = (n: number) => { g.seats.con = n; return nominationsNeeded(g); };
    expect(at(360)).toBe(54);
    expect(at(57)).toBe(6);
    expect(at(12)).toBe(2);
    expect(at(8)).toBe(0);
    g.arena = 'ni';
    expect(at(27)).toBe(0);
  });

  it('lets a strong candidate through and stops most backbenchers with no following', () => {
    const g = newTestGame({ seed: 1, era: '2019', partyId: 'con' });
    const rng = new Rng(4);
    const through = (support: number) => {
      let n = 0;
      for (let i = 0; i < 500; i++) if (nominationsGathered(g, rng, support) >= nominationsNeeded(g)) n++;
      return n / 500;
    };
    expect(through(65)).toBeGreaterThan(0.98);
    expect(through(50)).toBeGreaterThan(0.45);
    expect(through(50)).toBeLessThan(0.75);
    expect(through(35)).toBeLessThan(0.05);
  });

  it('withdrawing costs a little, being counted out costs more, and neither is a contest lost', () => {
    const a = short();
    const before = a.g.player.stats.partyStanding;
    resolveForcedChoice(a.g, a.rng, a.card, a.card.choices.length - 1);
    expect(a.g.player.stats.partyStanding).toBeLessThan(before);
    expect(before - a.g.player.stats.partyStanding).toBeLessThanOrEqual(3);
    expect(a.g.forcedQueue[0].kind).toBe('leadershipBacking');

    const b = short();
    b.g.player.stats.partyStanding = 40;
    b.card.payload!.have = 1;   // hopeless: no promise will close this gap
    resolveForcedChoice(b.g, b.rng, b.card, 0);
    expect(b.g.player.stats.partyStanding).toBeLessThan(35);
    expect(b.g.forcedQueue[0].kind).toBe('leadershipBacking');
    expect(b.g.history.some((h) => h.kind === 'leadershipContest')).toBe(false);
    expect(b.g.player.flags._contestLosses).toBeUndefined();
  });

  it('a promise that closes the gap puts you on the ballot, in debt', () => {
    const { g, rng, card } = short();
    g.player.officeId = 'sos_defence';
    card.payload!.have = (card.payload!.need as number) - 2;
    resolveForcedChoice(g, rng, card, 0);
    expect(g.player.promises).toHaveLength(1);
    expect(g.player.promises![0]).toMatchObject({ direction: 'made', context: 'nomination' });
    expect(g.player.officeId).toBeNull();
    expect(g.forcedQueue[0]).toMatchObject({ kind: 'leadershipEpisode', payload: { beat: 'launch' } });
  });

  it('a favour is spent once, and the promise is still there if it was not enough', () => {
    const { g, rng, card: first } = short();
    const ally = Object.values(g.characters).find((c) => c.partyId === 'con' && c.active)!;
    g.player.favours = [{ kind: 'ally', characterId: ally.id, note: '' }, { kind: 'ally', characterId: ally.id, note: '' }];
    const card = materializeForced(g, rng, { kind: 'leadershipNomination', payload: { ...first.payload, have: 1 } });
    expect(card.choices).toHaveLength(3);
    resolveForcedChoice(g, rng, card, 0);
    expect(g.player.favours).toHaveLength(1);
    const again = materializeForced(g, rng, g.forcedQueue.shift()!);
    expect(again.title).toBe('Short of names');
    expect(again.choices.map((c) => c.label).join()).not.toContain('favour');
    expect(again.choices).toHaveLength(2);
    expect(again.payload!.have as number).toBeGreaterThan(1);
  });
});

describe('withdrawing from the race', () => {
  it('against one rival hands them the job, and says so', () => {
    for (const count of [1, 3]) {
      const g = newTestGame({ seed: 3, era: '2019', partyId: 'con' });
      const ids = field(g).slice(0, count);
      const rng = new Rng(2);
      const card = materializeForced(g, rng, {
        kind: 'leadershipNomination',
        payload: { mode: 'short', candidateIds: ids, shape: 'standard', have: 5, need: 50, support: 30 },
      });
      const out = resolveForcedChoice(g, rng, card, card.choices.length - 1);
      if (count === 1) {
        expect(out.text).toContain('one name on the ballot');
        expect(g.characters[ids[0]].officeId).toBe('leader');
      } else {
        expect(out.text).toContain('goes on without you');
        expect(g.forcedQueue[0].kind).toBe('leadershipBacking');
      }
    }
  });
});
