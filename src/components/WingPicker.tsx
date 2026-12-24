import { Wing } from '../types/game';
import { WINGS } from '../engine/wings';

export const WING_LABEL: Record<Wing, string> = { left: 'Left', centre: 'Centre', right: 'Right' };

export const WING_PHRASE: Record<Wing, string> = {
  left: 'On the party’s left', centre: 'In the party’s centre', right: 'On the party’s right',
};

/** which wing of their own party the player sits on, shared by career creation
 *  and the agenda editor. Reuses the new-career segmented control. */
export function WingPicker({ value, onChange, disabled = false }: {
  value: Wing; onChange: (w: Wing) => void; disabled?: boolean;
}) {
  return (
    <div className="nc-seg" role="group" aria-label="Your wing of the party" style={{ opacity: disabled ? 0.5 : 1 }}>
      {WINGS.map((w) => (
        <button
          key={w} type="button" disabled={disabled} aria-pressed={value === w}
          className={value === w ? 'active' : ''} onClick={() => onChange(w)}
        >
          {WING_LABEL[w]}
        </button>
      ))}
    </div>
  );
}
