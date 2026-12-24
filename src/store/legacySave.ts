import { GameState } from '../types/game';
import { CareerMeta, SaveBackend } from './saveBackend';

/** the single localStorage blob every save lived in before each career had a
 *  record of its own: the live game and up to three snapshots, all rewritten on
 *  every decision, until a long dynasty outgrew the browser's ~5MB */
export const LEGACY_KEY = 'westminstersim-save';

interface LegacySlot { id: string; name: string; savedAt: number; legacyLabel: string; game: GameState }

/** short, stable fingerprint of a blob */
function fingerprint(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return `${s.length}:${h.toString(16)}`;
}

/** Bring the old blob into the new store, and delete it only once every career
 *  has been read back and matches: left behind, it would be a stale career
 *  waiting to be imported again. A blob that cannot be read, stored or verified
 *  is left exactly where it is. */
export async function importLegacySave(
  backend: SaveBackend,
  storage: Pick<Storage, 'getItem' | 'removeItem'>,
  describe: (game: GameState, id: string) => CareerMeta,
  maxCareers: number
): Promise<void> {
  const raw = storage.getItem(LEGACY_KEY);
  if (raw === null) return;
  const stamp = fingerprint(raw);
  if (await backend.importedStamp() === stamp) {
    storage.removeItem(LEGACY_KEY); // imported last time, but the delete did not land
    return;
  }

  let live: GameState | null;
  let slots: LegacySlot[];
  try {
    const state = JSON.parse(raw)?.state;
    live = state?.game ?? null;
    slots = Array.isArray(state?.slots) ? state.slots.filter((s: LegacySlot | null) => s?.id && s.game) : [];
  } catch (e) {
    console.error('Westminster.sim: the old save could not be read; leaving it in place', e);
    return;
  }

  // a tab still running the old version may write its blob again after the first
  // import: its live game comes in as a career of its own, the slots are known
  const known = new Set((await backend.index()).careers.map((c) => c.meta.id));
  const careers = slots.filter((s) => !known.has(s.id)).map((s) => ({
    meta: {
      id: s.id, name: s.name, autoName: false, savedAt: s.savedAt, legacyLabel: s.legacyLabel,
      era: s.game.startEra, partyId: s.game.player?.partyId, finished: !!s.game.gameOver,
    } as CareerMeta,
    game: s.game,
  }));
  let activeId: string | null = null;
  if (live) {
    const id = `live-${stamp.replace(':', '-')}`;
    if (!known.has(id)) {
      activeId = id;
      careers.push({ meta: describe(live, id), game: live });
    }
  }
  if (known.size + careers.length > maxCareers) {
    console.error('Westminster.sim: no room to import the old save; leaving it in place');
    return;
  }

  await backend.importAll(careers, activeId);
  for (const c of careers) {
    if (JSON.stringify(await backend.read(c.meta.id)) !== JSON.stringify(c.game)) {
      for (const bad of careers) await backend.remove(bad.meta.id);
      throw new Error(`The imported career ${c.meta.id} does not match the original`);
    }
  }
  await backend.markImported(stamp);
  storage.removeItem(LEGACY_KEY);
}
