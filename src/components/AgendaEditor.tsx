import { useEffect, useState } from 'react';
import { GameState, CauseId, Wing } from '../types/game';
import { useUiStore } from '../store/uiStore';
import { useGameStore } from '../store/gameStore';
import { WingPicker } from './WingPicker';
import { WING_CHANGE_INTEGRITY, playerWing, wingChangeTerms } from '../engine/wings';
import { CauseGrid, toggleCause, MAX_CAUSES } from './CauseGrid';

/** In-game agenda editor: reopens the cause picker so the player can re-prioritise
 *  their causes (free, up to 3). Driven by the uiStore `agendaEditorOpen` flag. */
export function AgendaEditor({ game }: { game: GameState }) {
  const open = useUiStore((s) => s.agendaEditorOpen);
  const close = () => useUiStore.getState().setAgendaEditorOpen(false);
  const setCauses = useGameStore((s) => s.setCauses);
  const setWing = useGameStore((s) => s.setWing);

  const [draft, setDraft] = useState<CauseId[]>(game.player.causes ?? []);
  const wing = playerWing(game);
  const [wingDraft, setWingDraft] = useState<Wing | null>(wing);
  const terms = wingChangeTerms(game);

  // re-seed the draft from the live causes whenever the modal opens
  useEffect(() => {
    if (!open) return;
    setDraft(game.player.causes ?? []);
    setWingDraft(wing);
  }, [open, game.player.causes, wing]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  const save = () => {
    setCauses(draft);
    if (wingDraft && wingDraft !== wing) setWing(wingDraft);
    close();
  };

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal-card card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h3 className="modal-title">Your agenda</h3>
        {wingDraft && (
          <div style={{ marginBottom: 14 }}>
            <WingPicker value={wingDraft} onChange={setWingDraft} disabled={terms === 'wait'} />
            <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)', marginTop: 6 }}>
              {terms === 'wait' ? 'You changed wing too recently to do it again.'
                : wingDraft === wing ? 'Your wing of the party.'
                  : [
                    terms === 'cost' ? `Changing wing costs ${WING_CHANGE_INTEGRITY} integrity.` : 'Your first pick is free.',
                    game.player.caucus ? `You would give up the ${game.player.caucus.name}.` : '',
                  ].filter(Boolean).join(' ')}
            </p>
          </div>
        )}
        <p className="modal-message" style={{ marginBottom: 12 }}>
          Choose up to three causes to champion. {draft.length}/{MAX_CAUSES} chosen.
        </p>
        <div style={{ maxHeight: '44vh', overflowY: 'auto' }}>
          <CauseGrid selected={draft} onToggle={(id) => setDraft((cs) => toggleCause(cs, id))} />
        </div>
        <div className="modal-actions" style={{ marginTop: 16 }}>
          <button className="btn modal-cancel" onClick={close}>Cancel</button>
          <button className="btn modal-confirm" onClick={save}>Save</button>
        </div>
      </div>
    </div>
  );
}
