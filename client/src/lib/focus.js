import { localDate } from '@almanac/shared';

// Focus mode: one notes box alone on the page, everything else out of sight, at
// #/<day>?focus=<box id>, the day being the page it was opened from (the box is in that day's
// journal or pinned to it). Back, Esc or "Exit focus" leave it.

// The page focus mode was opened from, to go back to.
let openedFrom = null;

// Shows only box `id` from the page for `day`.
export function enterFocus(day, id) {
  openedFrom = location.hash;
  location.hash = `/${day}?focus=${encodeURIComponent(id)}`;
}

// Goes back to the label's page focus mode was opened from, or else to the day, scrolled to the
// box and marked for a moment.
export function exitFocus(day, id) {
  const from = openedFrom;
  openedFrom = null;
  if (from?.startsWith('#/label')) location.hash = from;
  else location.hash = `${day === localDate() ? '/' : `/${day}`}?box=${encodeURIComponent(id)}`;
}
