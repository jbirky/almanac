import { FocusIcon } from './icons.jsx';

// On a notes box: focus mode, the box alone on the page (lib/focus.js). Shown on hover, and
// always on a touch screen. `floating` puts it in the box's corner, for a box with no header.
export function FocusButton({ onClick, floating = false }) {
  return (
    <button
      type="button"
      className={`box-focus${floating ? ' floating' : ''}`}
      onClick={onClick}
      title="Focus: show only this box"
      aria-label="Focus on this box"
    >
      <FocusIcon />
    </button>
  );
}
