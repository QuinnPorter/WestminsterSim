import { initSaves } from './gameStore';
import { createIdbBackend } from './saveBackend';

/** open the browser's storage and read the saved careers */
export async function bootSaves(): Promise<void> {
  let legacy: Storage | null = null;
  try { legacy = window.localStorage; } catch { /* storage blocked outright */ }
  await initSaves(typeof indexedDB === 'undefined' ? null : createIdbBackend(), legacy);
  // ask not to be evicted when the device runs short of space; a refusal changes nothing
  navigator.storage?.persist?.().catch(() => {});
}
