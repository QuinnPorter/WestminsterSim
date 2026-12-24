import { Era, GameState, PartyId } from '../types/game';

/** what the Load screen shows of a career, kept apart from the (large) game */
export interface CareerMeta {
  id: string;
  name: string;
  /** the name follows the player (a protégé takes the career over) until the
   *  player names the save themselves */
  autoName: boolean;
  savedAt: number;
  era: Era;
  partyId: PartyId;
  /** short "Name — Office" descriptor for the load list */
  legacyLabel: string;
  /** the career has ended (it can still be carried on by a protégé) */
  finished: boolean;
}

/** what a stored career carries besides: who wrote it last, and how many times.
 *  A second open tab is caught by a revision it did not write. */
interface StoredMeta extends CareerMeta {
  rev: number;
  writer: string;
}

export interface PutRequest {
  meta: CareerMeta;
  game: GameState;
  /** the revision this writer last saw (0 for a career never stored) */
  expectedRev: number;
  writer: string;
  /** make this the career the game opens with next time */
  activate: boolean;
  /** a career this one takes the slot of, deleted in the same transaction */
  replaces?: string;
}

export type PutResult = { ok: true; rev: number } | { ok: false; reason: 'conflict' };

export interface SaveIndex {
  careers: { meta: CareerMeta; rev: number }[];
  activeId: string | null;
}

/** where careers are kept. Every method rejects on a storage failure: the caller
 *  decides what to tell the player, and nothing here swallows an error. */
export interface SaveBackend {
  index(): Promise<SaveIndex>;
  read(id: string): Promise<GameState | null>;
  put(req: PutRequest): Promise<PutResult>;
  remove(id: string): Promise<void>;
  setActive(id: string | null): Promise<void>;
  /** the fingerprint of the last pre-IndexedDB save imported, if any */
  importedStamp(): Promise<string | null>;
  markImported(stamp: string): Promise<void>;
  /** store a batch of careers in one transaction */
  importAll(careers: { meta: CareerMeta; game: GameState }[], activeId: string | null): Promise<void>;
}

/** has another writer moved this career on (or deleted it) since we last saw it?
 *  Our own writes never conflict: a commit that landed but reported failure must
 *  not lock the player out of their own career. */
function isConflict(stored: StoredMeta | undefined, req: PutRequest): boolean {
  if (!stored) return req.expectedRev > 0;
  return stored.rev !== req.expectedRev && stored.writer !== req.writer;
}

function stripMeta(m: StoredMeta): { meta: CareerMeta; rev: number } {
  const { rev, writer: _writer, ...meta } = m;
  return { meta, rev };
}

const byNewest = (a: { meta: CareerMeta }, b: { meta: CareerMeta }) => b.meta.savedAt - a.meta.savedAt;

// ---------------------------------------------------------------------------
// IndexedDB
// ---------------------------------------------------------------------------

const DB_NAME = 'westminstersim';
const META = 'careerMeta';
const GAMES = 'careerGames';
const KV = 'kv';
/** some WebKit builds leave an open request hanging for ever after a relaunch */
const OPEN_TIMEOUT_MS = 8000;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(new Error('Timed out opening the save database'));
    }, OPEN_TIMEOUT_MS);
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(META, { keyPath: 'id' });
      req.result.createObjectStore(GAMES);
      req.result.createObjectStore(KV);
    };
    req.onsuccess = () => {
      if (settled) { req.result.close(); return; }
      settled = true;
      clearTimeout(timer);
      resolve(req.result);
    };
    req.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(req.error ?? new Error('Could not open the save database'));
    };
  });
}

export function createIdbBackend(): SaveBackend {
  let db: Promise<IDBDatabase> | null = null;

  const connect = (): Promise<IDBDatabase> => {
    if (!db) {
      const opening = openDb().then((d) => {
        // iOS drops the connection behind a suspended app: reopen on the next use
        d.onclose = () => { db = null; };
        d.onversionchange = () => { d.close(); db = null; };
        return d;
      });
      opening.catch(() => { if (db === opening) db = null; });
      db = opening;
    }
    return db;
  };

  /** run `body` in one transaction, resolving only once it has COMMITTED */
  const tx = async <T>(
    mode: IDBTransactionMode,
    body: (stores: { meta: IDBObjectStore; games: IDBObjectStore; kv: IDBObjectStore }, out: (v: T) => void) => void
  ): Promise<T> => {
    const d = await connect();
    try {
      return await new Promise<T>((resolve, reject) => {
        let value: T;
        const t = d.transaction([META, GAMES, KV], mode);
        t.oncomplete = () => resolve(value);
        t.onabort = () => reject(t.error ?? new Error('The save was aborted'));
        t.onerror = () => reject(t.error ?? new Error('The save failed'));
        body(
          { meta: t.objectStore(META), games: t.objectStore(GAMES), kv: t.objectStore(KV) },
          (v) => { value = v; }
        );
      });
    } catch (e) {
      // a dead connection fails every transaction: start the next try with a new one
      db = null;
      d.close();
      throw e;
    }
  };

  return {
    index: () => tx<SaveIndex>('readonly', ({ meta, kv }, out) => {
      const all = meta.getAll();
      const active = kv.get('activeId');
      active.onsuccess = () => out({
        careers: (all.result as StoredMeta[]).map(stripMeta).sort(byNewest),
        activeId: (active.result as string | undefined) ?? null,
      });
    }),
    read: (id) => tx<GameState | null>('readonly', ({ games }, out) => {
      const r = games.get(id);
      r.onsuccess = () => out((r.result as GameState | undefined) ?? null);
    }),
    put: (req) => tx<PutResult>('readwrite', ({ meta, games, kv }, out) => {
      const current = meta.get(req.meta.id);
      current.onsuccess = () => {
        const stored = current.result as StoredMeta | undefined;
        if (isConflict(stored, req)) { out({ ok: false, reason: 'conflict' }); return; }
        const rev = Math.max(stored?.rev ?? 0, req.expectedRev) + 1;
        meta.put({ ...req.meta, rev, writer: req.writer });
        games.put(req.game, req.meta.id);
        if (req.activate) kv.put(req.meta.id, 'activeId');
        if (req.replaces) { meta.delete(req.replaces); games.delete(req.replaces); }
        out({ ok: true, rev });
      };
    }),
    remove: (id) => tx<void>('readwrite', ({ meta, games, kv }) => {
      meta.delete(id);
      games.delete(id);
      const active = kv.get('activeId');
      active.onsuccess = () => { if (active.result === id) kv.delete('activeId'); };
    }),
    setActive: (id) => tx<void>('readwrite', ({ kv }) => {
      if (id === null) kv.delete('activeId'); else kv.put(id, 'activeId');
    }),
    importedStamp: () => tx<string | null>('readonly', ({ kv }, out) => {
      const r = kv.get('importedStamp');
      r.onsuccess = () => out((r.result as string | undefined) ?? null);
    }),
    markImported: (stamp) => tx<void>('readwrite', ({ kv }) => { kv.put(stamp, 'importedStamp'); }),
    importAll: (careers, activeId) => tx<void>('readwrite', ({ meta, games, kv }) => {
      for (const c of careers) {
        meta.put({ ...c.meta, rev: 1, writer: 'import' });
        games.put(c.game, c.meta.id);
      }
      if (activeId) kv.put(activeId, 'activeId');
    }),
  };
}

// ---------------------------------------------------------------------------
// in memory (tests; the contract both backends share)
// ---------------------------------------------------------------------------

export interface MemoryBackend extends SaveBackend {
  /** when set, every write rejects: a full or broken disk */
  failWrites: boolean;
  games: Map<string, GameState>;
}

export function createMemoryBackend(): MemoryBackend {
  const metas = new Map<string, StoredMeta>();
  const games = new Map<string, GameState>();
  let activeId: string | null = null;
  let stamp: string | null = null;
  const write = () => { if (backend.failWrites) throw new Error('disk full'); };
  const backend: MemoryBackend = {
    failWrites: false,
    games,
    index: async () => ({ careers: [...metas.values()].map(stripMeta).sort(byNewest), activeId }),
    read: async (id) => structuredClone(games.get(id) ?? null),
    put: async (req) => {
      write();
      const stored = metas.get(req.meta.id);
      if (isConflict(stored, req)) return { ok: false, reason: 'conflict' };
      const rev = Math.max(stored?.rev ?? 0, req.expectedRev) + 1;
      metas.set(req.meta.id, { ...req.meta, rev, writer: req.writer });
      games.set(req.meta.id, structuredClone(req.game));
      if (req.activate) activeId = req.meta.id;
      if (req.replaces) { metas.delete(req.replaces); games.delete(req.replaces); }
      return { ok: true, rev };
    },
    remove: async (id) => {
      write();
      metas.delete(id);
      games.delete(id);
      if (activeId === id) activeId = null;
    },
    setActive: async (id) => { write(); activeId = id; },
    importedStamp: async () => stamp,
    markImported: async (s) => { write(); stamp = s; },
    importAll: async (careers, active) => {
      write();
      for (const c of careers) {
        metas.set(c.meta.id, { ...c.meta, rev: 1, writer: 'import' });
        games.set(c.meta.id, structuredClone(c.game));
      }
      if (active) activeId = active;
    },
  };
  return backend;
}
