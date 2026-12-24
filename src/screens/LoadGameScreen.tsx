import { useState } from 'react';
import { MAX_CAREERS, useGameStore } from '../store/gameStore';
import { useUiStore } from '../store/uiStore';
import { CareerMeta } from '../store/saveBackend';
import { PARTIES } from '../data/parties';
import { playerStatusTitle } from '../engine/career';
import './LoadGameScreen.css';

/** the stored careers: to open one, or (`replacing`, with every slot full) to
 *  choose which one a new career takes the place of */
export function LoadGameScreen({ onBack, replacing = false }: { onBack: () => void; replacing?: boolean }) {
  const game = useGameStore((s) => s.game);
  const slots = useGameStore((s) => s.slots);
  const activeId = useGameStore((s) => s.activeId);
  const openCareer = useGameStore((s) => s.openCareer);
  const deleteCareer = useGameStore((s) => s.deleteCareer);
  const setStarted = useUiStore((s) => s.setStarted);
  const setLanding = useUiStore((s) => s.setLanding);
  const setReplaceId = useUiStore((s) => s.setReplaceId);
  const requestConfirm = useUiStore((s) => s.requestConfirm);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const open = async (slot: CareerMeta, force = false) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = await openCareer(slot.id, force);
    setBusy(false);
    if (result === 'ok') setStarted(true);
    else if (result === 'unreadable') setProblem(`"${slot.name}" could not be opened. It has been left as it is.`);
    else {
      requestConfirm({
        title: 'Your current career isn’t saved',
        message: `The latest progress of ${game?.player.name ?? 'your current career'} could not be saved. Opening "${slot.name}" now may lose it.`,
        confirmLabel: 'Open anyway',
        danger: true,
        onConfirm: () => { void open(slot, true); },
      });
    }
  };

  const replace = (slot: CareerMeta) => requestConfirm({
    title: 'Replace this career?',
    message: `"${slot.name}" will be deleted when your new career begins.`,
    confirmLabel: 'Replace',
    danger: true,
    onConfirm: () => { setReplaceId(slot.id); setLanding('create'); },
  });

  const remove = (slot: CareerMeta) => requestConfirm({
    title: 'Delete this save?',
    message: `"${slot.name}" will be permanently deleted.`,
    confirmLabel: 'Delete',
    danger: true,
    onConfirm: () => deleteCareer(slot.id),
  });

  const current = game ? slots.find((s) => s.id === activeId) : undefined;
  const others = replacing ? slots : slots.filter((s) => s !== current);

  return (
    <div className="screen lg">
      <h2 className="lg-h">{replacing ? 'Choose a career to replace' : 'Load a game'}</h2>
      {replacing && (
        <p className="lg-note">All {MAX_CAREERS} save slots are full. Your new career will take the place of the one you pick.</p>
      )}
      {problem && <p className="lg-note" role="alert">{problem}</p>}

      {!replacing && game && (
        <div className="card lg-item lg-continue">
          <button className="lg-item-main lg-load" onClick={() => setStarted(true)}>
            <strong>Continue</strong>
            <span>{game.player.name} — {playerStatusTitle(game)}</span>
          </button>
          {current && (
            <button className="lg-delete" aria-label={`Delete ${current.name}`} onClick={() => remove(current)}>✕</button>
          )}
        </div>
      )}

      {!replacing && others.length > 0 && <p className="lg-subhead">Saved careers</p>}
      {others.map((s) => (
        <div key={s.id} className="card lg-item">
          <button className="lg-item-main lg-load" disabled={busy} onClick={() => (replacing ? replace(s) : void open(s))}>
            <strong>{s.name}</strong>
            <span>
              {s.legacyLabel} · {PARTIES[s.partyId]?.shortName ?? 'Unknown party'} ·{' '}
              {new Date(s.savedAt).toLocaleDateString()}{s.finished ? ' · Finished' : ''}
            </span>
          </button>
          {!replacing && (
            <button className="lg-delete" aria-label={`Delete ${s.name}`} onClick={() => remove(s)}>✕</button>
          )}
        </div>
      ))}

      {!game && slots.length === 0 && (
        <p className="lg-empty">No saved games yet.</p>
      )}

      <button className="btn lg-back" onClick={onBack}>Back</button>
    </div>
  );
}
