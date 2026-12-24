import { useEffect } from 'react';
import { GameState } from '../types/game';
import { useUiStore } from '../store/uiStore';
import { useGameStore } from '../store/gameStore';
import { caucusBlocker, playerWing } from '../engine/wings';
import { foundingNames } from '../data/caucuses';
import { WING_PHRASE } from './WingPicker';

/** Founding a caucus: pick one of three names and it exists. Opened from the
 *  profile, and only while nothing stands in the way. */
export function CaucusModal({ game }: { game: GameState }) {
  const open = useUiStore((s) => s.caucusOpen);
  const close = () => useUiStore.getState().setCaucusOpen(false);
  const foundCaucus = useGameStore((s) => s.foundCaucus);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const wing = playerWing(game);
  if (!open || !wing || caucusBlocker(game) !== null) return null;

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal-card card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h3 className="modal-title">Found a caucus</h3>
        <p className="modal-message" style={{ marginBottom: 12 }}>
          {WING_PHRASE[wing]}. It starts small and grows with your profile and standing.
          You give it up on reaching the cabinet or shadow cabinet.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
          {foundingNames(game.player.partyId, wing).map((name) => (
            <button key={name} className="btn" onClick={() => { foundCaucus(name); close(); }}>
              {name}
            </button>
          ))}
        </div>
        <div className="modal-actions">
          <button className="btn modal-cancel" onClick={close}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
