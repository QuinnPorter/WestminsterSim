import { describe, expect, it } from 'vitest';
import { newTestGame } from '../../test/play';
import { materializeForced, openLeadershipVacancy, resolveForcedChoice, startBacking } from '../career';
import { Rng } from '../rng';
import { GameState, PartyId, Wing } from '../../types/game';
import { WING_LABEL, wingLean, wingOfId, withWing } from '../wings';

const KINDS = ['leadershipStand', 'leadershipNomination', 'leadershipBallot', 'leadershipBacking'];

/** play a contest through, handing each card to `see` */
function play(g: GameState, party: PartyId, stand: boolean, see: (title: string, text: string, ids: string[]) => void) {
  const rng = new Rng(g.day + 3);
  openLeadershipVacancy(g, rng, party);
  for (let i = 0; i < 30 && g.forcedQueue.length > 0; i++) {
    const ev = g.forcedQueue.shift()!;
    const card = materializeForced(g, rng, ev);
    if (KINDS.includes(card.kind)) {
      const p = card.payload ?? {};
      const ids = card.kind === 'leadershipBallot'
        ? (p.finalRound ? [p.finalistId as string] : Object.keys(p.tallies as object).filter((id) => id !== 'player'))
        : (p.candidateIds as string[]);
      see(card.title, [card.body, ...card.choices.map((c) => c.sublabel ?? '')].join(' '), ids);
    }
    resolveForcedChoice(g, rng, card, card.kind === 'leadershipStand' && !stand ? card.choices.length - 1 : 0);
  }
}

describe('wings in a leadership contest', () => {
  it('names every candidate\'s wing, whether you stand or back somebody', () => {
    for (const stand of [true, false]) {
      let seen = 0;
      for (let i = 0; i < 12; i++) {
        const g = newTestGame({ seed: 40 + i, era: '2019', partyId: i % 2 ? 'con' : 'lab' });
        g.player.officeId = 'sos_home';
        g.player.stats = { ...g.player.stats, partyStanding: 85, profile: 85, competence: 80 };
        play(g, g.player.partyId, stand, (title, text, ids) => {
          // an heir apparent's card names the one rival, not the whole field
          if (title === 'The heir apparent' || title === 'Locked out?') {
            expect(text).toMatch(/\((Left|Centre|Right)\)/);
            return;
          }
          for (const id of ids) { expect(text, title).toContain(withWing(g, id)); seen++; }
        });
      }
      expect(seen).toBeGreaterThan(20);
    }
  });

  it('says nothing of wings in a party that has none', () => {
    const g = newTestGame({ seed: 3, era: '2019', partyId: 'con' });
    const id = Object.values(g.characters).find((c) => c.partyId === 'con')!.id;
    g.characters[id].partyId = 'dup';
    expect(withWing(g, id)).toBe(g.characters[id].name);
    expect(wingLean(g, id, 'player', undefined)).toBe(0);
  });

  it('a fallen candidate\'s MPs lean a little to their own wing', () => {
    const g = newTestGame({ seed: 8, era: '2019', partyId: 'con' });
    const [a, b, c] = Object.values(g.characters).filter((x) => x.partyId === 'con').map((x) => x.id);
    const set = (id: string, w: Wing) => { g.characters[id].wing = w; };
    set(a, 'left'); set(b, 'left'); set(c, 'right');
    expect(wingLean(g, a, b, c)).toBeGreaterThan(0);
    expect(wingLean(g, a, b, c)).toBeLessThanOrEqual(0.1);
    expect(wingLean(g, a, c, b)).toBeLessThan(0);
    set(c, 'left');
    expect(wingLean(g, a, b, c)).toBe(0);
    expect(WING_LABEL[wingOfId(g, a)!]).toBe('Left');

    // and in a contest the player only watches, the lean is a nudge, not a landslide
    const [d] = Object.values(g.characters).filter((x) => x.partyId === 'con' && ![a, b, c].includes(x.id)).map((x) => x.id);
    set(c, 'right'); set(d, 'centre');
    const rng = new Rng(1);
    startBacking(g, rng, 'con', [a, b, c, d]);
    const ev = g.forcedQueue.shift()!;
    Object.assign(ev.payload!, { strengths: { [a]: 10, [b]: 50, [c]: 55, [d]: 60 } });
    const card = materializeForced(g, rng, ev);
    resolveForcedChoice(g, rng, card, 0);
    const next = g.forcedQueue[0].payload!.strengths as Record<string, number>;
    expect(next).toEqual({ [b]: 52, [c]: 55, [d]: 60 });
  });
});
