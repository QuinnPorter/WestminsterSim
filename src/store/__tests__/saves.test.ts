import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNewGame, CreationInput, SAVE_VERSION } from '../../engine/newGame';
import { initSaves, MAX_CAREERS, migrateGameState, useGameStore } from '../gameStore';
import { createMemoryBackend, MemoryBackend } from '../saveBackend';
import { LEGACY_KEY } from '../legacySave';
import { GameState } from '../../types/game';

const input: CreationInput = {
  name: 'Test MP', gender: 'f', age: 40, region: 'yorkshire',
  background: 'teacher', partyId: 'lab',
  avatar: { skin: 0, hairStyle: 0, hairColour: 0, eyes: 0, brows: 0, outfit: 0, outfitColour: 0, accessory: 0, bg: 0 },
  era: '2024', seed: 1,
};

const S = () => useGameStore.getState();
/** let every queued write land */
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const setDay = (day: number) => S().debugMutate((g) => { g.day = day; });

let backend: MemoryBackend;
/** what a reload does: a fresh store reading the same storage */
const relaunch = async (legacy: Parameters<typeof initSaves>[1] = null) => {
  await settle();
  useGameStore.setState({ game: null, slots: [], activeId: null, saves: 'loading', saveStatus: 'ok' });
  await initSaves(backend, legacy, 0);
};

beforeEach(async () => {
  backend = createMemoryBackend();
  await relaunch();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('migrateGameState', () => {
  it('backfills fields missing from an old save', () => {
    const g = createNewGame(input);
    // simulate a pre-v5 save
    delete (g.government as { termsInPower?: number }).termsInPower;
    delete (g.player as { officeSinceDay?: number | null }).officeSinceDay;
    (g as { version: number }).version = 1;

    migrateGameState(g);

    expect(g.government.termsInPower).toBe(1);
    expect(g.player.officeSinceDay !== undefined).toBe(true);
    expect(g.government.arrangement).toBeDefined();
    expect(g.version).toBe(SAVE_VERSION);
  });
});

describe('careers save themselves', () => {
  it('a reload brings back the latest state, not the first', async () => {
    S().startNewGame(input);
    setDay(12345);
    await relaunch();
    expect(S().game!.day).toBe(12345);
    expect(S().slots).toHaveLength(1);
  });

  it('switching between careers loses neither one’s progress', async () => {
    S().startNewGame({ ...input, name: 'Ada' });
    const ada = S().activeId!;
    setDay(20000);
    S().startNewGame({ ...input, name: 'Ben' });
    const ben = S().activeId!;
    setDay(30000);
    expect(await S().openCareer(ada)).toBe('ok');
    expect(S().game!.day).toBe(20000);
    setDay(21000);
    expect(await S().openCareer(ben)).toBe('ok');
    expect(S().game!.day).toBe(30000);
    await S().openCareer(ada);
    expect(S().game!.day).toBe(21000);
    await relaunch();
    expect(S().game!.player.name).toBe('Ada');
  });

  it('a protégé carries on in the mentor’s slot, under their own name', async () => {
    S().startNewGame(input);
    const id = S().activeId;
    S().retire();
    S().continueAsProtege({ ...input, name: 'Heir MP', seed: 2 });
    // continueAsProtegeCore wipes calendarDone; the store must re-seed it
    expect(Object.keys(S().game!.calendarDone).length).toBeGreaterThan(0);
    await relaunch();
    expect(S().activeId).toBe(id);
    expect(S().game!.player.name).toBe('Heir MP');
    expect(S().slots.map((s) => s.name)).toEqual(['Heir MP']);
  });

  it('a copy stays still while the career it was taken from moves on', async () => {
    S().startNewGame(input);
    setDay(20000);
    S().saveCopy('Before the election');
    setDay(25000);
    await settle();
    const copy = S().slots.find((s) => s.name === 'Before the election')!;
    expect(await S().openCareer(copy.id)).toBe('ok');
    expect(S().game!.day).toBe(20000);
  });

  it('a finished career leaves the screen but keeps its slot', async () => {
    S().startNewGame(input);
    S().retire();
    S().abandonGame();
    await relaunch();
    expect(S().game).toBeNull();
    expect(S().slots.map((s) => s.finished)).toEqual([true]);
    expect(await S().openCareer(S().slots[0].id)).toBe('ok');
    expect(S().game!.gameOver).toBeTruthy();
  });

  it('copies stop at the limit; replacing deletes the old career with the new one stored', async () => {
    S().startNewGame(input);
    for (let i = 0; i < MAX_CAREERS + 2; i++) S().saveCopy(`Copy ${i}`);
    await settle();
    expect(S().slots).toHaveLength(MAX_CAREERS);
    const old = S().slots.find((s) => s.name === 'Copy 0')!.id;
    S().startNewGame({ ...input, name: 'New' }, old);
    await settle();
    expect(S().slots).toHaveLength(MAX_CAREERS);
    expect(backend.games.size).toBe(MAX_CAREERS);
    expect(backend.games.has(old)).toBe(false);
  });

  it('a deleted career stays deleted, even with a write under way', async () => {
    S().startNewGame(input);
    setDay(20000);
    S().deleteCareer(S().activeId!);
    await relaunch();
    expect(S().slots).toHaveLength(0);
    expect(S().game).toBeNull();
    expect(backend.games.size).toBe(0);
  });
});

describe('when storage misbehaves', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });

  it('a failed write is shown, blocks leaving the career, and is written once it can be', async () => {
    S().startNewGame(input);
    S().saveCopy('copy');
    await settle();
    const copy = S().slots.find((s) => s.name === 'copy')!.id;
    backend.failWrites = true;
    setDay(22222);
    await settle();
    expect(S().saveStatus).toBe('failed');
    expect(await S().openCareer(copy)).toBe('unsaved');
    expect(S().game!.day).toBe(22222);
    backend.failWrites = false;
    S().retrySave();
    await settle();
    expect(S().saveStatus).toBe('ok');
    await relaunch();
    expect(S().game!.day).toBe(22222);
  });

  it('a failed read never leads to a write over what is there', async () => {
    S().startNewGame(input);
    setDay(20000);
    await settle();
    const read = backend.read;
    backend.read = async () => { throw new Error('io'); };
    await relaunch();
    expect(S().saves).toBe('error');
    backend.read = read;
    await relaunch();
    expect(S().game!.day).toBe(20000);
  });

  it('one unreadable career leaves the others, and itself, alone', async () => {
    S().startNewGame({ ...input, name: 'Good' });
    const good = S().activeId!;
    S().startNewGame({ ...input, name: 'Bad' });
    const bad = S().activeId!;
    await settle();
    backend.games.set(bad, { junk: true } as unknown as GameState);
    await relaunch();
    expect(S().saves).toBe('ready');
    expect(S().game).toBeNull();
    expect(S().slots).toHaveLength(2);
    expect(await S().openCareer(bad)).toBe('unreadable');
    expect(await S().openCareer(good)).toBe('ok');
    expect(await S().openCareer(bad)).toBe('unreadable');
    expect(S().game!.player.name).toBe('Good');
    expect(backend.games.get(bad)).toEqual({ junk: true });
  });

  it('a save from a newer version is not opened or rewritten', async () => {
    S().startNewGame(input);
    await settle();
    const id = S().activeId!;
    backend.games.get(id)!.version = SAVE_VERSION + 1;
    await relaunch();
    expect(S().game).toBeNull();
    expect(backend.games.get(id)!.version).toBe(SAVE_VERSION + 1);
  });

  it('a stale tab stops saving rather than rolling the career back', async () => {
    S().startNewGame(input);
    await settle();
    const id = S().activeId!;
    // the other tab plays on
    const { meta, rev } = (await backend.index()).careers[0];
    const ahead = { ...S().game!, day: 40000 };
    await backend.put({ meta, game: ahead, expectedRev: rev, writer: 'other tab', activate: true });
    setDay(20000);
    await settle();
    expect(S().saveStatus).toBe('conflict');
    setDay(20001);
    await settle();
    expect(backend.games.get(id)!.day).toBe(40000);
    await relaunch();
    expect(S().game!.day).toBe(40000);
    setDay(40001);
    await settle();
    expect(S().saveStatus).toBe('ok');
  });

  it('with no storage at all the game still plays, and says so', async () => {
    useGameStore.setState({ game: null, slots: [], activeId: null, saves: 'loading' });
    vi.resetModules();
    const fresh = await import('../gameStore');
    await fresh.initSaves(null);
    fresh.useGameStore.getState().startNewGame(input);
    expect(fresh.useGameStore.getState().game).toBeTruthy();
    expect(fresh.useGameStore.getState().saveStatus).toBe('unavailable');
    expect(fresh.useGameStore.getState().slots).toHaveLength(0);
  });
});

describe('importing the old single save', () => {
  const blob = (live: GameState | null, slots: { id: string; name: string; game: GameState }[]) =>
    JSON.stringify({ state: { game: live, slots: slots.map((s) => ({ savedAt: 1, legacyLabel: 'x', era: '2024', ...s })) }, version: 14 });
  const storage = (raw: string | null) => ({
    raw,
    getItem(k: string) { return k === LEGACY_KEY ? this.raw : null; },
    removeItem() { this.raw = null; },
  });
  const at = (day: number, name = 'Old MP') => {
    const g = createNewGame({ ...input, name });
    g.day = day;
    return g;
  };

  it('brings the live game and every slot across, then deletes the blob', async () => {
    const ls = storage(blob(at(500), [{ id: 'a', name: 'Slot A', game: at(100) }, { id: 'b', name: 'Slot B', game: at(200) }]));
    await relaunch(ls);
    expect(S().game!.day).toBe(500);
    expect(S().slots.map((s) => s.name).sort()).toEqual(['Old MP', 'Slot A', 'Slot B']);
    expect(ls.raw).toBeNull();
    await S().openCareer('a');
    expect(S().game!.day).toBe(100);
  });

  it('never imports the same blob twice, so it cannot roll a career back', async () => {
    const raw = blob(at(500), []);
    await relaunch(storage(raw));
    setDay(9000);
    const again = storage(raw); // the delete did not land last time
    await relaunch(again);
    expect(S().game!.day).toBe(9000);
    expect(S().slots).toHaveLength(1);
    expect(again.raw).toBeNull();
  });

  it('keeps the blob, and imports nothing, when what was stored does not match', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ls = storage(blob(at(500), []));
    const read = backend.read;
    backend.read = async (id) => ({ ...(await read(id))!, day: 1 });
    await relaunch(ls);
    expect(S().saves).toBe('error');
    expect(ls.raw).not.toBeNull();
    expect(backend.games.size).toBe(0);
    backend.read = read;
    await relaunch(ls);
    expect(S().game!.day).toBe(500);
  });

  it('a live game that cannot be migrated is carried over untouched', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = { startEra: '2024', player: { name: 'Lost', partyId: 'lab' } } as unknown as GameState;
    await relaunch(storage(blob(broken, [{ id: 'a', name: 'Slot A', game: at(100) }])));
    expect(S().saves).toBe('ready');
    expect(S().slots).toHaveLength(2);
    expect(await S().openCareer('a')).toBe('ok');
  });
});
