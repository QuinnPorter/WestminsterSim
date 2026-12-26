// The balance of Westminster elections over whole careers: first past the post still
// makes majorities, but blowouts are the exception, the party that trails in votes
// rarely runs away with the House, and the two big parties usually lead it without
// having it to themselves. Bounds leave room for the career's stream to be re-rolled by
// unrelated changes. Measured when they were set: majority .575, 400 or more seats .145,
// Con and Lab the top two .932, no landslide for a party trailing in votes, of 1456.
import { describe, it, expect } from 'vitest';
import { Era, GameState, PartyId } from '../../types/game';
import { createNewGame } from '../newGame';
import { nextStep } from '../scheduler';
import { initCalendar } from '../calendar';
import { acknowledgeElectionCore, continueCore, resolveChoiceCore } from '../turn';
import { Rng } from '../rng';

function runCareer(seed: number, years: number, era: Era): GameState {
  const rng = new Rng(seed ^ 0x5eed);
  const partyId: PartyId = era === '2024'
    ? (rng.chance(0.5) ? 'lab' : 'con')
    : (rng.chance(0.5) ? 'con' : 'lab');
  const game = createNewGame({
    name: 'Sim', gender: 'f', age: 38,
    region: rng.pick(['london', 'northWest', 'southEast', 'scotland', 'wales'] as const),
    background: rng.pick(['lawyer', 'teacher', 'advisor', 'business', 'doctor'] as const),
    partyId,
    avatar: { skin: 0, hairStyle: 0, hairColour: 0, eyes: 0, brows: 0, outfit: 0, outfitColour: 0, accessory: 0, bg: 0 },
    era, seed,
  });
  initCalendar(game);
  const g = new Rng(game.rngState);
  nextStep(game, g);
  const endDay = game.startDay + years * 365;
  let steps = 0;
  while (!game.gameOver && game.day < endDay && steps < years * 40) {
    steps++;
    if (game.pendingElectionId) { acknowledgeElectionCore(game, g); continue; }
    const card = game.currentCard;
    if (!card) { nextStep(game, g); continue; }
    const choiceIndex = g.chance(0.65) ? 0 : g.int(0, card.choices.length - 1);
    resolveChoiceCore(game, g, choiceIndex);
    continueCore(game, g);
  }
  return game;
}

describe('election balance', () => {
  it('keeps majorities common, landslides rare and the top two mostly Con and Lab', () => {
    const eras: Era[] = ['2010', '2015', '2017', '2019', '2024'];
    let nElections = 0, nMajority = 0, n400 = 0, nSubPlurality = 0, nTopTwo = 0;
    const snp: number[] = [];
    const CAREERS = 240, YEARS = 30;
    for (let i = 0; i < CAREERS; i++) {
      const game = runCareer(50000 + i, YEARS, eras[i % eras.length]);
      for (const e of Object.values(game.elections)) {
        nElections++;
        const ranked = (Object.entries(e.seats) as [PartyId, number][]).sort((a, b) => b[1] - a[1]);
        const maxSeats = ranked[0]?.[1] ?? 0;
        if (e.outcome === 'majority') nMajority++;
        if (ranked.slice(0, 2).every(([p]) => p === 'con' || p === 'lab')) nTopTwo++;
        snp.push(e.seats.snp ?? 0);
        if (maxSeats >= 400) {
          n400++;
          const topVote = (Object.entries(e.voteShares) as [PartyId, number][])
            .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]?.[0];
          if (topVote !== ranked[0]?.[0]) nSubPlurality++; // seat-winner trailed in votes
        }
      }
    }
    const measured = `majority ${(nMajority / nElections).toFixed(3)}, 400+ ${(n400 / nElections).toFixed(3)}, `
      + `top two ${(nTopTwo / nElections).toFixed(3)}, sub-plurality ${nSubPlurality} of ${nElections}`;

    expect(nElections, measured).toBeGreaterThan(1000);
    // decisive results stay the norm
    expect(nMajority / nElections, measured).toBeGreaterThan(0.50);
    expect(nMajority / nElections, measured).toBeLessThan(0.70);
    // blowouts are the exception
    expect(n400 / nElections, measured).toBeGreaterThan(0.07);
    expect(n400 / nElections, measured).toBeLessThan(0.18);
    // the two-party system holds, and can be broken into
    expect(nTopTwo / nElections, measured).toBeGreaterThan(0.85);
    expect(nTopTwo / nElections, measured).toBeLessThan(0.99);
    // a party trailing in the popular vote rarely keeps a 400+ landslide
    expect(nSubPlurality, measured).toBeLessThan(8);
    // the SNP are still there decades on
    snp.sort((a, b) => a - b);
    expect(snp[Math.floor(snp.length / 2)]).toBeGreaterThan(15);
  });
});
