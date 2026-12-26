import { describe, expect, it } from 'vitest';
import { PartyId } from '../../types/game';
import { newTestGame } from '../../test/play';
import { applyPollingShock } from '../effects';
import { shiftVote } from '../voteFlow';

const BALLOT: PartyId[] = ['con', 'lab', 'ld', 'snp', 'green', 'reform', 'pc'];
const start = (): Partial<Record<PartyId, number>> =>
  ({ con: 0.3, lab: 0.3, ld: 0.12, snp: 0.03, green: 0.07, reform: 0.17, pc: 0.01 });
const sum = (s: Partial<Record<PartyId, number>>) => Object.values(s).reduce((a, b) => a + (b ?? 0), 0);

describe('votes move between neighbours', () => {
  it('delivers the move asked for and keeps the ballot whole', () => {
    const s = start();
    shiftVote(s, BALLOT, 'con', -0.05);
    expect(s.con).toBeCloseTo(0.25, 9);
    expect(sum(s)).toBeCloseTo(1, 9);
  });

  it('sends a Conservative loss mostly next door, but not completely', () => {
    const s = start();
    shiftVote(s, BALLOT, 'con', -0.05);
    const gain = (p: PartyId) => (s[p] ?? 0) - (start()[p] ?? 0);
    // Reform is far smaller than Labour and still gains about as much
    expect(gain('reform') / 0.17).toBeGreaterThan(gain('lab') / 0.3);
    // the Greens are nobody's idea of a Conservative refuge, but pick up a little
    expect(gain('green')).toBeGreaterThan(0);
    expect(gain('green')).toBeLessThan(gain('reform') / 3);
  });

  it('sends a Labour loss to the Greens more readily than to Reform', () => {
    const s = start();
    shiftVote(s, BALLOT, 'lab', -0.05);
    expect((s.green! - 0.07) / 0.07).toBeGreaterThan((s.reform! - 0.17) / 0.17);
  });

  it('never empties a party', () => {
    const s = start();
    shiftVote(s, BALLOT, 'pc', -0.5);
    shiftVote(s, BALLOT, 'reform', 0.6);
    for (const p of BALLOT) expect(s[p]).toBeGreaterThan(0);
    expect(sum(s)).toBeCloseTo(1, 9);
  });

  it('is felt at Westminster, and not in a devolved chamber', () => {
    const uk = newTestGame({ seed: 5, era: '2024' });
    const dev = newTestGame({ seed: 5, era: '2024' });
    dev.arena = 'scotland';
    uk.polling.shares = start();
    dev.polling.shares = start();
    applyPollingShock(uk, 'con', -5);
    applyPollingShock(dev, 'con', -5);
    // an even spread keeps the others' proportions; neighbours break them
    expect(dev.polling.shares.reform! / dev.polling.shares.green!).toBeCloseTo(0.17 / 0.07, 6);
    expect(uk.polling.shares.reform! / uk.polling.shares.green!).toBeGreaterThan(0.17 / 0.07 + 0.05);
  });
});
