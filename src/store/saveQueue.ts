import { GameState } from '../types/game';
import { CareerMeta, SaveBackend } from './saveBackend';

export type SaveStatus =
  | 'ok'
  /** the last write failed; the career is safe in memory and being retried */
  | 'failed'
  /** another tab has moved this career on: this one has stopped saving it */
  | 'conflict'
  /** no storage at all in this browser */
  | 'unavailable';

interface PendingSave {
  meta: CareerMeta;
  game: GameState;
  activate: boolean;
  replaces?: string;
}

const RETRY_MS = 5000;

/** Writes careers one at a time, newest state wins. Each career has its own
 *  record, so a write is one game, never the whole collection; a failed write
 *  stays pending and is retried rather than forgotten. */
export class SaveQueue {
  private pending = new Map<string, PendingSave>();
  private revs = new Map<string, number>();
  private blocked = new Set<string>();
  private draining: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private backend: SaveBackend,
    private writer: string,
    private on: {
      saved: (meta: CareerMeta) => void;
      status: (id: string, status: SaveStatus) => void;
    },
    private retryMs = RETRY_MS
  ) {}

  /** the revision a career was read at */
  know(id: string, rev: number): void {
    this.revs.set(id, rev);
    this.blocked.delete(id);
  }

  save(meta: CareerMeta, game: GameState, opts: { activate: boolean; replaces?: string }): void {
    if (this.blocked.has(meta.id)) return;
    const replaces = opts.replaces ?? this.pending.get(meta.id)?.replaces;
    this.pending.set(meta.id, { meta, game, activate: opts.activate, ...(replaces ? { replaces } : {}) });
    void this.drain();
  }

  /** drop a career's unwritten state (it is being deleted or replaced) */
  forget(id: string): void {
    this.pending.delete(id);
  }

  /** which career opens next time. Anything of another career's still to be
   *  written is stored without claiming that place back. */
  async setActive(id: string | null): Promise<void> {
    for (const [key, item] of this.pending) if (key !== id) item.activate = false;
    await this.draining;
    await this.backend.setActive(id);
  }

  /** delete a career, after any write of it already under way */
  async remove(id: string): Promise<void> {
    this.pending.delete(id);
    this.blocked.add(id);
    await this.draining;
    try {
      await this.backend.remove(id);
    } catch {
      await this.backend.remove(id);
    }
  }

  /** wait for everything outstanding; false when something could not be written */
  async flush(): Promise<boolean> {
    await this.drain();
    return this.pending.size === 0;
  }

  private drain(): Promise<void> {
    this.draining ??= this.run();
    return this.draining;
  }

  private async run(): Promise<void> {
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    // start after the caller's own update is finished
    await Promise.resolve();
    while (this.pending.size > 0) {
      const [id, item] = this.pending.entries().next().value as [string, PendingSave];
      try {
        const result = await this.write(id, item);
        // a newer state may have arrived while this one was being written
        if (this.pending.get(id) === item) this.pending.delete(id);
        if (result.ok) {
          this.revs.set(id, result.rev);
          this.on.saved(item.meta);
          this.on.status(id, 'ok');
        } else {
          this.blocked.add(id);
          this.pending.delete(id);
          this.on.status(id, 'conflict');
        }
      } catch (e) {
        console.error('Westminster.sim: could not write save', e);
        // deleted while it was failing: nothing left to report
        if (!this.pending.has(id)) continue;
        this.on.status(id, 'failed');
        if (this.retryMs > 0) this.retryTimer = setTimeout(() => { void this.drain(); }, this.retryMs);
        break;
      }
    }
    // cleared in the same breath as the last check, so a save arriving next starts a new run
    this.draining = null;
  }

  private async write(id: string, item: PendingSave) {
    const req = { ...item, expectedRev: this.revs.get(id) ?? 0, writer: this.writer };
    try {
      return await this.backend.put(req);
    } catch {
      // once more straight away: a dropped connection is reopened by the retry
      return this.backend.put(req);
    }
  }
}
