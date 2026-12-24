import { useGameStore } from '../store/gameStore';
import './SaveBanner.css';

/** Says so, whenever the career on screen is not reaching storage. */
export function SaveBanner() {
  const status = useGameStore((s) => s.saveStatus);
  const retrySave = useGameStore((s) => s.retrySave);
  const playing = useGameStore((s) => s.game !== null);

  if (status === 'ok' || (!playing && status !== 'unavailable')) return null;
  return (
    <div className="save-banner" role="alert">
      {status === 'failed' && (
        <>
          <span>Your latest progress isn’t saved. Keep the game open; it will keep trying.</span>
          <button onClick={retrySave}>Try again</button>
        </>
      )}
      {status === 'conflict' && (
        <>
          <span>This career has been played on in another tab, so this one has stopped saving it.</span>
          <button onClick={() => window.location.reload()}>Load latest</button>
        </>
      )}
      {status === 'unavailable' && (
        <span>This browser isn’t letting the game save. Progress will be lost when you close it.</span>
      )}
    </div>
  );
}
