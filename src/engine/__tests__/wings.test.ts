import { describe, expect, it } from 'vitest';
import { GameState, Wing } from '../../types/game';
import { newTestGame } from '../../test/play';
import { Rng } from '../rng';
import {
  WINGS, benchLean, caucusBlocker, caucusContestBonus, caucusSize, endCaucus, foundCaucus, hasWings,
  leaderWing, newLeaderWarmth, playerWing, reconcileCaucus, setWing, stampWing, takeCaucus, wingOf,
} from '../wings';
import { foundingNames, establishedCaucus } from '../../data/caucuses';
import { PARTIES } from '../../data/parties';
import { cardEligible, makeDrawnCard, resolveTokens } from '../cardEngine';
import { resolveChoiceCore } from '../turn';
import { ALL_CARDS } from '../../content/cards';
import {
  buildLegacy, changeParty, giveOffice, leadershipBaseSupport, makePlayerLeader, npcReshuffle,
} from '../career';
import { jumpToArena } from '../arena';
import { nextStep } from '../scheduler';
import { pairSpans } from '../historySpans';
import { generateCharacter } from '../../generation/characters';
import { migrateGameState } from '../../store/gameStore';
import { reconcileCommitteeChair } from '../committeeChair';

/** a Labour backbencher in the 2024 intake, established enough to lead a caucus */
function ready(seed = 5, wing: Wing = 'left'): GameState {
  const g = newTestGame({ seed, era: '2024' });
  g.player.wing = wing;
  g.player.stats.profile = 60;
  g.player.stats.partyStanding = 60;
  g.day += 800;
  return g;
}

const crowd = (n: number) => {
  const rng = new Rng(99);
  const names = new Set<string>();
  const ids = { value: 0 };
  return Array.from({ length: n }, () => generateCharacter(rng, names, { partyId: 'lab' }, ids));
};
const share = (wings: (Wing | null)[], w: Wing) => wings.filter((x) => x === w).length / wings.length;

describe('wings', () => {
  it('reads a stable wing off every NPC, about 30/40/30, and tilts a leader\'s own picks', () => {
    const people = crowd(3000);
    const neutral = people.map(wingOf);
    expect(share(neutral, 'left')).toBeCloseTo(0.3, 1);
    expect(share(neutral, 'centre')).toBeCloseTo(0.4, 1);
    expect(people.map(wingOf)).toEqual(neutral);
    people.forEach((c) => stampWing(c, 'left'));
    const led = people.map(wingOf);
    expect(share(led, 'left')).toBeGreaterThan(0.36);
    expect(share(led, 'right')).toBeLessThan(0.24);
  });

  it('leaves out Northern Ireland\'s parties, independents and the Speaker', () => {
    for (const p of ['dup', 'sf', 'alliance', 'gpni', 'ind', 'spk'] as const) expect(hasWings(p), p).toBe(false);
    for (const p of ['con', 'lab', 'snp', 'pc', 'sgp'] as const) expect(hasWings(p), p).toBe(true);
    const g = newTestGame({ seed: 3, region: 'ni', partyId: 'dup' });
    expect(playerWing(g)).toBeNull();
    setWing(g, 'left');
    expect(g.player.wing).toBeUndefined();
    expect(caucusBlocker(g)).toBe('hidden');
  });

  it('no wing is the better bet with a new leader', () => {
    const g = newTestGame({ seed: 4, era: '2024' });
    const people = crowd(3000);
    for (const c of people) g.characters[c.id] = c;
    const mean = (w: Wing) => {
      g.player.wing = w;
      return people.reduce((s, c) => s + newLeaderWarmth(g, c.id), 0) / people.length;
    };
    for (const w of WINGS) expect(Math.abs(mean(w)), w).toBeLessThan(0.4);
    g.player.wing = 'left';
    const left = people.find((c) => wingOf(c) === 'left')!;
    const right = people.find((c) => wingOf(c) === 'right')!;
    expect([newLeaderWarmth(g, left.id), newLeaderWarmth(g, right.id)]).toEqual([6, -6]);
  });

  it('a first pick is free, a change costs integrity, and another has to wait', () => {
    const g = newTestGame({ seed: 6 });
    const before = g.player.stats.integrity;
    setWing(g, 'left');
    expect([playerWing(g), g.player.stats.integrity]).toEqual(['left', before]);
    setWing(g, 'right');
    expect([playerWing(g), g.player.stats.integrity]).toEqual(['right', before - 5]);
    setWing(g, 'centre');
    expect(playerWing(g)).toBe('right');
    g.day += 731;
    setWing(g, 'centre');
    expect(playerWing(g)).toBe('centre');
  });

  it('says which way a bench leans, for both sides, and nothing for Stormont\'s', () => {
    const g = newTestGame({ seed: 7, era: '2024' });
    const all = (w: Wing) => {
      for (const p of g.government.cabinet) g.characters[p.characterId].wing = w;
      g.characters[g.government.pmId].wing = w;
    };
    all('left'); expect(benchLean(g, 'cabinet')).toBe('left');
    all('right'); expect(benchLean(g, 'cabinet')).toBe('right');
    all('centre'); expect(benchLean(g, 'cabinet')).toBe('balanced');
    // a new leader alone does not turn an even-handed team
    g.characters[g.government.pmId].wing = 'left';
    expect(benchLean(g, 'cabinet')).toBe('balanced');
    expect(benchLean(g, 'shadowCabinet')).not.toBeNull();
  });

  it('a leader\'s reshuffles bring the bench towards them', () => {
    const lefts = (leader: Wing) => {
      let n = 0;
      for (let seed = 1; seed <= 12; seed++) {
        const g = newTestGame({ seed, era: '2024' });
        g.characters[g.government.loId].wing = leader;
        const rng = new Rng(seed);
        for (let i = 0; i < 40; i++) npcReshuffle(g, rng, 'con');
        expect(leaderWing(g, 'con')).toBe(leader);
        n += g.government.shadowCabinet.filter((p) => wingOf(g.characters[p.characterId]) === 'left').length;
      }
      return n;
    };
    expect(lefts('left')).toBeGreaterThan(lefts('right') * 1.4);
  });

  it('an older save reads as the centre and keeps its people\'s wings', () => {
    const g = newTestGame({ seed: 8 });
    const m = migrateGameState(JSON.parse(JSON.stringify(g)));
    expect(playerWing(m)).toBe('centre');
    for (const id of Object.keys(g.characters)) expect(wingOf(m.characters[id])).toBe(wingOf(g.characters[id]));
  });
});

describe('caucuses', () => {
  it('has distinct names for every party and wing', () => {
    for (const p of Object.keys(PARTIES) as (keyof typeof PARTIES)[]) {
      if (!hasWings(p)) continue;
      const names = WINGS.flatMap((w) => [establishedCaucus(p, w), ...foundingNames(p, w)]);
      expect(new Set(names).size, p).toBe(names.length);
    }
  });

  it('can be founded by an established backbencher, from the names on offer', () => {
    const g = ready();
    expect(caucusBlocker(g)).toBeNull();
    foundCaucus(g, 'Something Else');
    expect(g.player.caucus).toBeUndefined();
    foundCaucus(g, foundingNames('lab', 'left')[0]);
    expect(g.player.caucus?.founded).toBe(true);
    expect(caucusBlocker(g)).toBe('hidden');

    const young = ready(); young.day = young.player.enteredParliament + 100;
    expect(caucusBlocker(young)).toMatch(/year/);
    const quiet = ready(); quiet.player.stats.profile = 10;
    expect(caucusBlocker(quiet)).toMatch(/profile/);
    const small = ready(); small.seats.lab = 8;
    expect(caucusBlocker(small)).toBe('hidden');
    const senior = ready(); giveOffice(senior, new Rng(1), 'sos_defence', 'appointed');
    expect(caucusBlocker(senior)).toBe('hidden');
  });

  it('starts small, grows with time and reputation, and helps a leadership bid by size', () => {
    const g = ready();
    const support = leadershipBaseSupport(g);
    foundCaucus(g, foundingNames('lab', 'left')[0]);
    const start = caucusSize(g);
    expect(caucusContestBonus(g)).toBeGreaterThanOrEqual(1);
    g.day += 4 * 365;
    const grown = caucusSize(g);
    expect(grown).toBeGreaterThan(start * 3);
    g.player.stats.profile = 95; g.player.stats.partyStanding = 95;
    expect(caucusSize(g)).toBeGreaterThan(grown);
    expect(caucusContestBonus(g)).toBe(4);
    g.player.stats.profile = 60; g.player.stats.partyStanding = 60;
    endCaucus(g);
    expect(caucusContestBonus(g)).toBe(2);
    expect(leadershipBaseSupport(g)).toBeCloseTo(support + 2);
  });

  it('is handed over on every way out, once, with the timeline closed', () => {
    const exits: Record<string, (g: GameState) => void> = {
      cabinet: (g) => giveOffice(g, new Rng(1), 'sos_defence', 'appointed'),
      leader: (g) => makePlayerLeader(g, new Rng(1)),
      seat: (g) => { g.player.hasSeat = false; },
      speaker: (g) => { g.player.officeId = 'speaker'; g.player.flags._isSpeaker = true; },
      deputy: (g) => { g.player.flags._isDeputyPM = true; },
      wing: (g) => setWing(g, 'right'),
      party: (g) => changeParty(g, new Rng(1), 'con'),
    };
    for (const [how, leave] of Object.entries(exits)) {
      const g = ready();
      takeCaucus(g);
      expect(g.player.caucus?.name, how).toBe('Socialist Campaign Circle');
      reconcileCaucus(g);
      expect(g.player.caucus, how).toBeDefined();
      leave(g);
      reconcileCaucus(g);
      reconcileCaucus(g);
      expect(g.player.caucus, how).toBeUndefined();
      const spans = pairSpans(g.history, 'caucusTenure', (e) => ({ name: e.name }));
      expect(spans.map((s) => s.end), how).toEqual([g.day]);
      expect(g.history.filter((h) => h.kind === 'caucusTenure'), how).toHaveLength(2);
    }
  });

  it('survives a junior ministry, and a former chair waits two years', () => {
    const g = ready();
    takeCaucus(g);
    giveOffice(g, new Rng(1), 'min_health', 'appointed');
    reconcileCaucus(g);
    expect(g.player.caucus).toBeDefined();
    endCaucus(g);
    expect(caucusBlocker(g)).toMatch(/recently/);
    g.day += 731;
    expect(caucusBlocker(g)).toBeNull();
    expect(buildLegacy(g).caucusChaired).toBe('Socialist Campaign Circle');
  });

  it('crossing the floor resets the wing and leaves the old party\'s goodwill behind', () => {
    const g = ready();
    takeCaucus(g);
    changeParty(g, new Rng(1), 'con');
    expect(playerWing(g)).toBe('centre');
    expect(g.player.wing).toBeUndefined();
    expect(caucusContestBonus(g)).toBe(0);
  });

  it('an invitation overtaken by a group of the player\'s own does not claim otherwise', () => {
    const g = ready();
    const card = ALL_CARDS.find((c) => c.id === 'cau_invitation')!;
    const rng = new Rng(1);
    g.currentCard = makeDrawnCard(g, rng, card);
    foundCaucus(g, foundingNames('lab', 'left')[1]);
    resolveChoiceCore(g, rng, 0);
    expect(g.player.caucus?.name).toBe(foundingNames('lab', 'left')[1]);
    expect(g.currentCard!.outcome!.text).toMatch(/goes to somebody/);

    const h = ready();
    h.currentCard = makeDrawnCard(h, rng, card);
    resolveChoiceCore(h, rng, 0);
    expect(h.player.caucus).toMatchObject({ name: 'Socialist Campaign Circle', founded: false });
    expect(h.currentCard!.outcome!.text).toMatch(/elected unopposed/);
  });

  it('the invitation goes to those who could take it, the rest of the deck to the chair', () => {
    const card = (id: string) => ALL_CARDS.find((c) => c.id === id)!;
    const g = ready();
    expect(cardEligible(g, card('cau_invitation'))).toBe(true);
    expect(cardEligible(g, card('cau_dinner'))).toBe(false);
    expect(resolveTokens(g, 'The {caucus}')).toBe('The Socialist Campaign Circle');
    takeCaucus(g);
    expect(cardEligible(g, card('cau_invitation'))).toBe(false);
    for (const id of ['cau_dinner', 'cau_letter', 'cau_off_message']) expect(cardEligible(g, card(id)), id).toBe(true);
  });
});

describe('a select committee chair is given up', () => {
  const chaired = () => {
    const g = newTestGame({ seed: 9, region: 'scotland' });
    g.player.committeeChair = 'health';
    g.player.flags._committeeChair = true;
    g.history.push({ kind: 'committeeTenure', date: g.day, action: 'start', dept: 'health', arena: 'uk' });
    g.day += 200;
    return g;
  };
  const closedAt = (g: GameState) => {
    expect(g.player.committeeChair).toBeNull();
    expect(g.player.flags._committeeChair).toBeUndefined();
    return pairSpans(g.history, 'committeeTenure', () => ({})).map((s) => s.end);
  };

  it('on moving chambers', () => {
    const g = chaired();
    const day = g.day;
    jumpToArena(g, new Rng(2), 'scotland', 'lab');
    expect(closedAt(g)).toEqual([day]);
    expect(g.history.some((h) => h.kind === 'event' && /Chair of the .* on leaving the chamber/.test(h.headline))).toBe(true);
  });

  it('on becoming party leader', () => {
    const g = chaired();
    makePlayerLeader(g, new Rng(2));
    expect(closedAt(g)).toEqual([g.day]);
  });

  it('and in a save that already holds one alongside an office', () => {
    const g = chaired();
    g.player.officeId = 'leader';
    reconcileCommitteeChair(g);
    expect(closedAt(g)).toEqual([g.day]);
    const plain = chaired();
    nextStep(plain, new Rng(3));
    expect(plain.player.committeeChair).toBe('health');
  });
});
