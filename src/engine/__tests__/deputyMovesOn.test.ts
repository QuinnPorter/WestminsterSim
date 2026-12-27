import { describe, expect, it } from 'vitest';
import { newTestGame } from '../../test/play';
import { giveOffice, makePlayerLeader, materializeForced, reconcilePlayerDeputy, resolveForcedChoice } from '../career';
import { installPlayerAsLeader, jumpToArena } from '../arena';
import { buildDeputySpans } from '../../screens/ProfileScreen';
import { migrateGameState } from '../../store/gameStore';
import { Rng } from '../rng';
import { GameState } from '../../types/game';

/** a Conservative Secretary of State who has accepted the deputy's title */
function deputy(): GameState {
  const g = newTestGame({ seed: 6, era: '2019', partyId: 'con', region: 'scotland' });
  const rng = new Rng(1);
  giveOffice(g, rng, 'sos_health', 'promoted');
  resolveForcedChoice(g, rng, materializeForced(g, rng, { kind: 'deputyPmOffer' }), 0);
  expect(g.player.flags._isDeputyPM).toBe(true);
  expect(buildDeputySpans(g.history).map((s) => s.end)).toEqual([null]);
  g.day += 100;
  return g;
}

function expectOver(g: GameState, day = g.day) {
  expect(g.player.flags._isDeputyPM).toBeUndefined();
  expect(g.government.deputyPmId).not.toBe('player');
  expect(buildDeputySpans(g.history).map((s) => s.end)).toEqual([day]);
}

describe('a deputy who moves on leaves the title behind', () => {
  it('on becoming Prime Minister', () => {
    const g = deputy();
    makePlayerLeader(g, new Rng(2));
    expect(g.government.pmId).toBe('player');
    expectOver(g);
  });

  it('on leaving to lead the party in Scotland or Wales', () => {
    for (const nation of ['scotland', 'wales'] as const) {
      const g = deputy();
      jumpToArena(g, new Rng(2), nation, 'con', { asDraftedLeader: true });
      installPlayerAsLeader(g, new Rng(3));
      expectOver(g);
      expect(g.dormant.uk?.government.deputyPmId).not.toBe('player');
    }
  });

  it('and an older save that kept it is put right', () => {
    for (const move of ['pm', 'nation'] as const) {
      const g = deputy();
      if (move === 'pm') makePlayerLeader(g, new Rng(2));
      else jumpToArena(g, new Rng(2), 'scotland', 'con');
      const day = g.day;
      // as those versions left it
      g.history = g.history.filter((h) => !(h.kind === 'deputyOverlay' && h.action === 'end'));
      if (move === 'pm') { g.player.flags._isDeputyPM = true; g.government.deputyPmId = 'player'; }
      g.day += 300;
      const m = migrateGameState(migrateGameState(JSON.parse(JSON.stringify(g)) as GameState));
      reconcilePlayerDeputy(m);
      expectOver(m, day);
    }
  });
});
