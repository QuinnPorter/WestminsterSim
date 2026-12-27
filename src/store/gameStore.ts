import { create } from 'zustand';
import { GameState } from '../types/game';
import { CreationInput, createNewGame, SAVE_VERSION } from '../engine/newGame';
import { nextStep, queueGeneralElection } from '../engine/scheduler';
import { initCalendar } from '../engine/calendar';
import { CauseId, Wing } from '../types/game';
import { endCaucus, foundCaucus as foundCaucusCore, setWing as setWingCore } from '../engine/wings';
import {
  acknowledgeElectionCore, continueCore, resolveChoiceCore,
} from '../engine/turn';
import {
  buildLegacy, changeParty, resignOfficeCore, sackMinisterCore, callForPmResignationCore,
  callForLeaderResignationCore, setDeputyPmCore, playerStatusTitle, reconstructPmHistory,
  continueAsProtegeCore, backfillCabinetOffices, reconcileCharacterOffices,
  withdrawFromCoalitionCore, openPlayerReshuffle,
} from '../engine/career';
import { OFFICES } from '../data/offices';
import { PARLIAMENTS } from '../data/parliaments';
import { polledPartiesForEra } from '../data/parties';
import { canJump, jumpPartyOptions, jumpTargets, jumpToArena } from '../engine/arena';
import { arenaPolledParties, pollSnapshot, restoreRegionalShares, seedNiBallot } from '../engine/polling';
import { supportForOldSave } from '../engine/support';
import { chamberOf } from '../data/chambers';
import { speakAsChamber } from '../engine/chamberVoice';
import { closeStaleDeputySpans } from '../engine/historySpans';
import { ArenaId, OfficeId, PartyId } from '../types/game';
import { Rng } from '../engine/rng';
import { useUiStore } from './uiStore';
import { CareerMeta, SaveBackend } from './saveBackend';
import { SaveQueue, SaveStatus } from './saveQueue';
import { importLegacySave } from './legacySave';

/** the four "chosen exit" roles a 65+ MP can be offered (see the exit-offer framework) */
export type ExitRole = 'peerage' | 'international' | 'executive' | 'university';

/** how many careers can be kept at once, the one being played included */
export const MAX_CAREERS = 6;

/** where the stored careers are in being read at launch. Nothing is written until
 *  they are 'ready', so a failed read can never be followed by an overwrite. */
export type SavesState = 'loading' | 'ready' | 'error';

/** why a stored career did not open */
export type OpenResult = 'ok' | 'unsaved' | 'unreadable';

interface GameStore {
  game: GameState | null;
  /** every stored career, newest first. The one being played keeps its own entry
   *  up to date after every decision; a saved copy stays still until it is opened. */
  slots: CareerMeta[];
  /** the career `game` belongs to */
  activeId: string | null;
  saves: SavesState;
  /** whether the career being played is reaching storage */
  saveStatus: SaveStatus;
  /** begin a career in a slot of its own, or in place of `replaceId` */
  startNewGame: (input: CreationInput, replaceId?: string) => void;
  /** carry on the current (finished) world as a fresh protégé of the same party */
  continueAsProtege: (input: CreationInput) => void;
  resolveChoice: (choiceIndex: number) => void;
  continueAfterOutcome: () => void;
  acknowledgeElection: () => void;
  crossFloor: (partyId: PartyId) => void;
  /** resign the seat and stand for another chamber, sitting with `partyId` there */
  jumpChamber: (arena: ArenaId, partyId: PartyId) => void;
  resignOffice: () => void;
  /** the player (as PM / LO) sacks a minister; optionally names their replacement */
  sackMinister: (officeId: OfficeId, replacementId?: string) => void;
  /** the player (as PM / LO) opens a reshuffle: surfaces a decision card in Play */
  reshuffleCabinet: () => void;
  /** player-PM names a cabinet Secretary of State as Deputy PM / First Secretary */
  setDeputyPm: (characterId: string) => void;
  callForPmResignation: () => void;
  /** in opposition: the player moves against their own (NPC) party leader */
  callForLeaderResignation: () => void;
  /** player-PM dissolves Parliament; the campaign fires at the next decision */
  callSnapElection: () => void;
  /** the player pulls their party out of (or, as PM, ends) the governing coalition */
  withdrawFromCoalition: () => void;
  /** update the player's chosen causes (the agenda) mid-career */
  setCauses: (causes: CauseId[]) => void;
  /** move to another wing of the party (at a price, once one has been picked) */
  setWing: (wing: Wing) => void;
  foundCaucus: (name: string) => void;
  leaveCaucus: () => void;
  retire: () => void;
  /** confirm an accepted "chosen exit" — ends the game with a bespoke exit legacy */
  retireToRole: (role: ExitRole) => void;
  abandonGame: () => void;
  /** keep a copy of the career as it stands: a new one, or over `replaceId` */
  saveCopy: (name: string, replaceId?: string) => void;
  /** open a stored career. The one being left is written first: 'unsaved' means
   *  it could not be, and nothing was opened (`force` leaves it behind). */
  openCareer: (id: string, force?: boolean) => Promise<OpenResult>;
  deleteCareer: (id: string) => void;
  /** try again to write whatever is outstanding */
  retrySave: () => void;
  /** debug helper (used by the ?debug menu) */
  debugMutate: (fn: (game: GameState, rng: Rng) => void) => void;
}

/** Backfill fields added across save versions onto a GameState, idempotently.
 *  Run on every career as it is opened. */
export function migrateGameState(game: GameState): GameState {
  if (game.government.pmSinceDay === undefined) {
    game.government.pmSinceDay = game.parliamentStart;
  }
  if (!game.pollHistory) {
    game.pollHistory = [pollSnapshot(game, game.parliamentStart)];
  }
  if (game.player.flags._peakTier === undefined) {
    let peak = 0;
    for (const h of game.history) {
      if (h.kind === 'roleChange' && h.officeId) {
        const t = OFFICES[h.officeId]?.tier ?? 0;
        if (t > peak) peak = t;
      }
    }
    game.player.flags._peakTier = peak;
  }
  if (game.player.officeSinceDay === undefined) {
    game.player.officeSinceDay = game.player.officeId ? game.day : null;
  }
  if (game.government.arrangement === undefined) {
    game.government.arrangement = game.government.majority > 0 ? 'majority' : 'minority';
  }
  if (game.government.termsInPower === undefined) {
    game.government.termsInPower = 1;
  }
  if (game.player.causes === undefined) {
    game.player.causes = [];
  }
  if (game.player.favours === undefined) {
    game.player.favours = [];
  }
  if (game.player.promises === undefined) {
    game.player.promises = [];
  }
  if (game.player.committeeChair === undefined) {
    game.player.committeeChair = null;
  }
  if (game.pendingContests === undefined) {
    game.pendingContests = [];
  }
  if (game.government.loInheritedPolls === undefined) {
    // best guess for older saves: the opposition's current polling
    game.government.loInheritedPolls = (game.polling.shares[game.government.oppositionParty] ?? 0) * 100;
  }
  if (!game.pmHistory) {
    game.pmHistory = reconstructPmHistory(game);
  }
  if (!game.loHistory) {
    // start the LO record fresh from the sitting opposition leader (older saves
    // have no captured succession; the modal simply begins from here)
    const loId = game.government.loId;
    const name = loId === 'player'
      ? game.player.name
      : (game.characters[loId]?.name ?? 'the Leader of the Opposition');
    const partyId = loId === 'player'
      ? game.player.partyId
      : (game.characters[loId]?.partyId ?? game.government.oppositionParty);
    game.loHistory = loId
      ? [{ characterId: loId, name, partyId, startDay: game.government.pmSinceDay ?? game.parliamentStart, endDay: null }]
      : [];
  }
  if (!game.mentors) {
    game.mentors = [];
  }
  // fill any cabinet seats added since the save was written (Energy Secretary,
  // Chancellor of the Duchy of Lancaster). Idempotent — only adds missing posts.
  {
    const rng = new Rng(game.rngState);
    backfillCabinetOffices(game, rng);
    game.rngState = rng.state;
  }
  // v10 — chambers: Holyrood and the Senedd, one bump for the whole feature.
  // Every pre-v10 career was lived entirely in the Commons, so the live chamber
  // is 'uk' and there is nothing frozen behind it. The chamber-shaped fields
  // already sit at the top level of GameState, which is exactly why this
  // migration is additive rather than a reshape.
  if (game.arena === undefined) game.arena = 'uk';
  if (game.dormant === undefined) game.dormant = {};
  if (game.anchorShares === undefined) {
    game.anchorShares = { ...PARLIAMENTS[game.startEra].baselineShares };
  }
  if (game.polledParties === undefined) {
    game.polledParties = polledPartiesForEra(game.startEra);
  }
  // pre-v10 results carry no chamber and were all Westminster
  for (const r of Object.values(game.elections)) {
    if (r.arena === undefined) r.arena = 'uk';
  }
  // v11 — the Northern Ireland ballot. The Commons polling (live, or frozen
  // behind a devolved career) gains the NI ballot at its era's anchor, with its
  // own stream derived from the save's state without advancing it.
  {
    const commons = (game.arena ?? 'uk') === 'uk' ? game.polling : game.dormant?.uk?.polling;
    if (commons && !commons.ni) commons.ni = seedNiBallot(game.startEra, game.rngState);
  }
  // v12 — the Northern Ireland Assembly as a chamber. No pre-v12 save can hold a
  // Stormont career, so there is nothing to backfill: the bump marks the
  // `government.executive` shape as part of the format.
  // v13 — the Executive can collapse. Every new field is optional and only
  // written by the collapse itself; a v12 Stormont save is a formed Executive.
  // v14 — the metro-mayor interlude: `player.mayor` and `player.mayorCandidacy`
  // are optional and absent on every older save, which is a sitting member.
  // v15 — wings and caucuses: `player.wing`, `player.caucus` and `character.wing`
  // are optional, and an absent wing has a reading (engine/wings.ts).
  // v16 — a Westminster result now records the vote as it was cast. Older ones
  // shrank the SNP's and Plaid's shares a second time; put those right, once.
  if ((game.version ?? 0) < 16) {
    const commonsMap = game.arena === 'uk' ? game.seatMap : game.dormant.uk?.seatMap;
    if (commonsMap?.length) {
      for (const r of Object.values(game.elections)) {
        if (r.arena === 'uk') r.voteShares = restoreRegionalShares(r.voteShares, commonsMap);
      }
    }
    // …and give the Commons, live or behind a devolved career, its tide of support
    const commons = game.arena === 'uk' ? game.polling : game.dormant.uk?.polling;
    if (commons && !commons.support) {
      const last = Object.values(game.elections)
        .filter((r) => r.arena === 'uk')
        .sort((a, b) => b.date - a.date)[0]?.voteShares;
      commons.support = supportForOldSave(
        last ?? PARLIAMENTS[game.startEra].baselineShares, game.startEra, game.rngState, commons.lastUpdated
      );
    }
  }
  // clear any "ghost" ministers carrying a cabinet title they no longer hold
  // (e.g. an NPC the player displaced in an older save). Idempotent.
  reconcileCharacterOffices(game);
  closeStaleDeputySpans(game.history);
  game.version = SAVE_VERSION;
  return game;
}

function makeId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function describeCareer(game: GameState, id: string, name?: string): CareerMeta {
  return {
    id,
    name: name?.trim() || game.player.name,
    autoName: !name?.trim(),
    savedAt: Date.now(),
    era: game.startEra,
    partyId: game.player.partyId,
    legacyLabel: `${game.player.name} — ${playerStatusTitle(game)}`,
    finished: !!game.gameOver,
  };
}

function withRng(game: GameState, fn: (rng: Rng) => void): void {
  const rng = new Rng(game.rngState);
  fn(rng);
  game.rngState = rng.state;
}

function mutateGame(
  get: () => GameStore,
  set: (partial: Partial<GameStore>) => void,
  fn: (game: GameState, rng: Rng) => void
): void {
  const current = get().game;
  if (!current) return;
  const game = structuredClone(current);
  withRng(game, (rng) => fn(game, rng));
  // a card set directly by a store action (a player reshuffle, a sacking) still
  // speaks in the live chamber's voice
  if (game.currentCard && game.currentCard.kind !== 'normal') speakAsChamber(game, game.currentCard);
  set({ game });
}

/** exit-role confirm copy: a full-sentence message (period), and a period-free
 *  title/label — one entry per accepted "chosen exit" role. */
const EXIT_CONFIRM: Record<ExitRole, { title: string; message: string; label: string }> = {
  peerage: {
    title: 'Leave the Commons for the Lords?',
    message: 'Accepting the peerage ends your career in the Commons for good and sends you to the red benches.',
    label: 'Take the peerage',
  },
  international: {
    title: 'Leave the Commons for the world stage?',
    message: 'Accepting the international role means resigning your seat and leaving the House behind for good.',
    label: 'Leave for the role',
  },
  executive: {
    title: 'Leave the Commons for the boardroom?',
    message: 'Taking the executive role means standing down as an MP and closing out your political career for good.',
    label: 'Cash out',
  },
  university: {
    title: 'Leave the Commons for academia?',
    message: 'Becoming Chancellor means retiring from the Commons for good and trading the green benches for the quad.',
    label: 'Retire to academia',
  },
};

/** After an exit offer is accepted, `flags._pendingExit` is set. Fire the existing
 *  confirm modal over the outcome: confirming ends the game via `retireToRole`;
 *  cancelling simply closes the modal and returns to play (the flag is cleared here
 *  so the "decision" doesn't linger — the offer can still return next parliament). */
function maybeFireExitConfirm(
  get: () => GameStore,
  set: (partial: Partial<GameStore>) => void
): void {
  const game = get().game;
  const role = game?.player.flags._pendingExit as ExitRole | undefined;
  if (!role || !EXIT_CONFIRM[role]) return;
  // clear the pending flag up front: cancelling the modal then just leaves the player
  // in play (offer can return next parliament); confirming calls retireToRole below.
  mutateGame(get, set, (g) => { delete g.player.flags._pendingExit; });
  const copy = EXIT_CONFIRM[role];
  useUiStore.getState().requestConfirm({
    title: copy.title,
    message: copy.message,
    confirmLabel: copy.label,
    onConfirm: () => get().retireToRole(role),
  });
}

/** the write queue, once storage is open. Null in a browser with no storage
 *  (and in the engine tests), where a career lives only in memory. */
let queue: SaveQueue | null = null;
let store: SaveBackend | null = null;

const newestFirst = (slots: CareerMeta[]) => [...slots].sort((a, b) => b.savedAt - a.savedAt);

export const useGameStore = create<GameStore>()((set, get) => ({
  game: null,
  slots: [],
  activeId: null,
  saves: 'loading',
  saveStatus: 'ok',

  startNewGame: (input, replaceId) => {
    const game = createNewGame(input);
    initCalendar(game);
    withRng(game, (rng) => nextStep(game, rng));
    const id = makeId();
    const meta = describeCareer(game, id);
    if (replaceId) queue?.forget(replaceId);
    // the old career goes in the same transaction that stores the new one
    queue?.save(meta, game, { activate: true, replaces: replaceId });
    set({
      game, activeId: id, saveStatus: queue ? 'ok' : get().saveStatus,
      ...(queue ? { slots: [meta, ...get().slots.filter((s) => s.id !== replaceId)] } : {}),
    });
  },

  continueAsProtege: (input) =>
    mutateGame(get, set, (game, rng) => {
      continueAsProtegeCore(game, rng, input);
      // continueAsProtegeCore wipes calendarDone; re-seed it so the
      // Budget/conference/locals/recess/PMQs set-pieces still fire in the
      // dynasty run (mirrors startNewGame).
      initCalendar(game);
      nextStep(game, rng);
    }),

  resolveChoice: (choiceIndex) => {
    mutateGame(get, set, (game, rng) => resolveChoiceCore(game, rng, choiceIndex));
    // if resolving an accepted exit offer flagged a pending exit, offer the
    // confirm modal now (over the outcome text). Confirming ends the game;
    // cancelling clears the flag and returns to play (offer can return later).
    maybeFireExitConfirm(get, set);
  },

  continueAfterOutcome: () =>
    mutateGame(get, set, (game, rng) => continueCore(game, rng)),

  acknowledgeElection: () =>
    mutateGame(get, set, (game, rng) => acknowledgeElectionCore(game, rng)),

  crossFloor: (partyId) =>
    mutateGame(get, set, (game, rng) => {
      // floor-crossing stays WITHIN the chamber, and only to a party on its ballot
      const legal = partyId === 'ind' || arenaPolledParties(game).includes(partyId);
      if (!legal) return;
      changeParty(game, rng, partyId);
    }),

  jumpChamber: (arena, partyId) => {
    // a card already answered is dismissed through the NORMAL continue path
    // first, so its day-advance still happens (see reshuffleCabinet)
    if (get().game?.currentCard?.outcome) {
      mutateGame(get, set, (game, rng) => continueCore(game, rng));
    }
    mutateGame(get, set, (game, rng) => {
      if (!canJump(game)) return;
      if (!jumpTargets(game).includes(arena)) return;
      if (!jumpPartyOptions(game, arena).includes(partyId)) return;
      jumpToArena(game, rng, arena, partyId);
      // the new chamber needs its own calendar and a first card
      initCalendar(game);
      nextStep(game, rng);
    });
    useUiStore.getState().setTab('play');
  },

  resignOffice: () =>
    mutateGame(get, set, (game, rng) => resignOfficeCore(game, rng)),

  sackMinister: (officeId, replacementId) =>
    mutateGame(get, set, (game, rng) => sackMinisterCore(game, rng, officeId, replacementId)),

  reshuffleCabinet: () => {
    // a card the player has already answered is dismissed through the NORMAL continue
    // path first, so its day-advance and world update still happen — superseding it
    // outright would hand the player free time
    if (get().game?.currentCard?.outcome) {
      mutateGame(get, set, (game, rng) => continueCore(game, rng));
    }
    mutateGame(get, set, (game, rng) => openPlayerReshuffle(game, rng));
    // take the player to Play only if the reshuffle card actually came up (it
    // won't interrupt a forced decision already in flight)
    if (get().game?.currentCard?.kind === 'playerReshuffle') useUiStore.getState().setTab('play');
  },

  setDeputyPm: (characterId) =>
    mutateGame(get, set, (game, rng) => setDeputyPmCore(game, rng, characterId)),

  callForPmResignation: () =>
    mutateGame(get, set, (game, rng) => { callForPmResignationCore(game, rng); }),

  callForLeaderResignation: () =>
    mutateGame(get, set, (game, rng) => { callForLeaderResignationCore(game, rng); }),

  callSnapElection: () =>
    mutateGame(get, set, (game) => {
      // a fixed-term chamber cannot be dissolved by its First Minister
      if (chamberOf(game.arena).fixedTerm) return;
      // guard: don't double-queue if a campaign is already under way
      if (game.forcedQueue.some((e) => e.kind === 'campaign' || e.kind === 'mayorBystander' || e.kind === 'electionNight')) return;
      queueGeneralElection(game);
      game.history.push({
        kind: 'event', date: game.day,
        headline: `${game.player.name} calls a snap general election`,
      });
    }),

  withdrawFromCoalition: () =>
    mutateGame(get, set, (game, rng) => { withdrawFromCoalitionCore(game, rng); }),

  setCauses: (causes) =>
    mutateGame(get, set, (game) => {
      game.player.causes = causes.slice(0, 3);
    }),

  setWing: (wing) => mutateGame(get, set, (game) => setWingCore(game, wing)),

  foundCaucus: (name) => mutateGame(get, set, (game) => foundCaucusCore(game, name)),

  leaveCaucus: () => mutateGame(get, set, (game) => endCaucus(game)),

  retire: () =>
    mutateGame(get, set, (game) => {
      if (game.gameOver) return;
      game.gameOver = { reason: 'retired', legacy: buildLegacy(game) };
      game.currentCard = null;
    }),

  retireToRole: (role) =>
    mutateGame(get, set, (game) => {
      if (game.gameOver) return;
      // record the accepted exit so the verdict/legacy can be bespoke (read by A4),
      // then clear the pending flag and end the career.
      game.player.flags._acceptedExit = role;
      delete game.player.flags._pendingExit;
      game.gameOver = { reason: 'retired', legacy: buildLegacy(game) };
      game.currentCard = null;
    }),

  // back to the menu from a finished career, which stays in its slot
  abandonGame: () => {
    set({ game: null, activeId: null });
    queue?.setActive(null).catch((e) => console.error('Westminster.sim: could not close the career', e));
  },

  saveCopy: (name, replaceId) => {
    const { game, slots, activeId } = get();
    if (!queue || !game || replaceId === activeId) return;
    if (!replaceId && slots.length >= MAX_CAREERS) return; // the UI offers a replacement when full
    const meta = describeCareer(game, makeId(), name);
    if (replaceId) queue.forget(replaceId);
    queue.save(meta, game, { activate: false, replaces: replaceId });
    set({ slots: [meta, ...slots.filter((s) => s.id !== replaceId)] });
  },

  openCareer: async (id, force = false) => {
    if (id === get().activeId && get().game) return 'ok';
    if (queue && !(await queue.flush()) && !force) return 'unsaved';
    try {
      if (!store || !queue) return 'unreadable';
      // the revision comes from storage, not from this tab's list: another tab
      // may have played the career on since
      const entry = (await store.index()).careers.find((c) => c.meta.id === id);
      const raw = await store.read(id);
      if (!entry || !raw) return 'unreadable';
      const game = openGame(raw);
      queue.know(id, entry.rev);
      loaded = game;
      set({ game, activeId: id, saveStatus: 'ok' });
      queue.setActive(id).catch((e) => console.error('Westminster.sim: could not mark the career open', e));
      return 'ok';
    } catch (e) {
      // the career stays in storage untouched, and so does the one being played
      console.error('Westminster.sim: failed to open a career', e);
      return 'unreadable';
    }
  },

  deleteCareer: (id) => {
    queue?.forget(id);
    set({
      slots: get().slots.filter((s) => s.id !== id),
      ...(id === get().activeId ? { game: null, activeId: null } : {}),
    });
    queue?.remove(id).catch((e) => console.error('Westminster.sim: could not delete the career', e));
  },

  retrySave: () => { void queue?.flush(); },

  debugMutate: (fn) => mutateGame(get, set, fn),
}));

/** the game as it was read from storage: it does not need writing straight back */
let loaded: GameState | null = null;

/** a stored game, brought up to the current shape. Throws on one that is broken or
 *  was written by a newer version of the app, either of which must not be saved over. */
function openGame(raw: GameState): GameState {
  if ((raw.version ?? 0) > SAVE_VERSION) throw new Error(`save version ${raw.version} is newer than this app`);
  const game = migrateGameState(raw);
  describeCareer(game, ''); // reads the player's office: a broken one throws here, not on screen
  return game;
}

// every change to the game being played is written to its own career
useGameStore.subscribe((state, prev) => {
  if (!queue || !state.game || !state.activeId) return;
  if (state.game === prev.game || state.game === loaded) return;
  if (state.activeId !== prev.activeId) return; // startNewGame writes its own first save
  const entry = state.slots.find((s) => s.id === state.activeId);
  const meta = describeCareer(state.game, state.activeId, entry && !entry.autoName ? entry.name : undefined);
  queue.save(meta, state.game, { activate: true });
});

/** open storage and load what is there: the career last played, and the list.
 *  Called once at launch (and again from "Try again"). */
export async function initSaves(
  backend: SaveBackend | null,
  legacy: Pick<Storage, 'getItem' | 'removeItem'> | null = null,
  retryMs?: number
): Promise<void> {
  const set = useGameStore.setState;
  if (!backend) {
    set({ saves: 'ready', saveStatus: 'unavailable' });
    return;
  }
  set({ saves: 'loading' });
  try {
    if (legacy) await importLegacySave(backend, legacy, describeLegacy, MAX_CAREERS);
    const index = await backend.index();
    const q = new SaveQueue(backend, makeId(), {
      saved: (meta) => {
        const { slots } = useGameStore.getState();
        if (slots.some((s) => s.id === meta.id)) {
          set({ slots: newestFirst(slots.map((s) => (s.id === meta.id ? meta : s))) });
        }
      },
      // a copy that fails to save matters too, and its success clears that; a
      // conflict only concerns the career on screen, and nothing else clears it
      status: (id, saveStatus) => {
        const { activeId, saveStatus: shown } = useGameStore.getState();
        if (id === activeId || saveStatus === 'failed' || (saveStatus === 'ok' && shown === 'failed')) {
          set({ saveStatus });
        }
      },
    }, retryMs);
    let game: GameState | null = null;
    let activeId = index.activeId;
    if (activeId) {
      const raw = await backend.read(activeId);
      try {
        game = raw ? openGame(raw) : null;
        q.know(activeId, index.careers.find((c) => c.meta.id === activeId)?.rev ?? 0);
      } catch (e) {
        // it keeps its slot, unopened and unwritten
        console.error('Westminster.sim: the last career could not be opened', e);
      }
      if (!game) activeId = null;
    }
    store = backend;
    queue = q;
    loaded = game;
    set({ game, activeId, slots: index.careers.map((c) => c.meta), saves: 'ready', saveStatus: 'ok' });
  } catch (e) {
    console.error('Westminster.sim: could not read the saves', e);
    set({ saves: 'error' });
  }
}

/** a career from the old single-blob save, which may need migrating to describe */
function describeLegacy(game: GameState, id: string): CareerMeta {
  try {
    return describeCareer(migrateGameState(structuredClone(game)), id);
  } catch {
    return {
      id, name: game.player?.name ?? 'Saved career', autoName: true, savedAt: Date.now(),
      era: game.startEra, partyId: game.player?.partyId, legacyLabel: 'Unreadable career', finished: false,
    };
  }
}
