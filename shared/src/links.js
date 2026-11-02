import { shortDay } from './format.js';

// Links from a journal to another day, or to a notes box on one. In a body, a link is an inline
// `itemRef` element: the node the app's earlier [[links]] to pages used, which every version
// keeps, so one that doesn't know these links shows a link's `label` (the words it was made
// with) rather than dropping it. Its `id` says where it goes: "day:2026-10-03", or
// "box:2026-10-03/<the box's id>". A journal keeps a 'mention' link to each id it has (see
// linksInDoc), which is how a day or a box finds the days that link to it.
export const LINK_NODE = 'itemRef';

export function linkId(date, box = null) {
  return box ? `box:${date}/${box}` : `day:${date}`;
}

// The { date, box } a link's id goes to (box null for a day), or null for one that isn't a link
// to a day or a box, such as an old link to a page.
export function parseLink(id) {
  const match = /^(day|box):(\d{4}-\d{2}-\d{2})(?:\/(.+))?$/.exec(id ?? '');
  if (!match || (match[1] === 'box') !== (match[3] !== undefined)) return null;
  return { date: match[2], box: match[3] ?? null };
}

// How a link reads: its box's label and day ("meeting · Sat, Oct 3"), or its day. `target` is
// what linkTargets says of it, `labels` the labels by id.
export function linkText(target, { today, labels }) {
  const day = shortDay(target.date, today);
  if (!target.box) return day;
  return `${labels.get(target.label)?.name ?? 'Notes'} · ${day}`;
}
