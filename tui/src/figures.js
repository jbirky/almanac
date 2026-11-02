import { FIGURE_TYPE, MAX_FIGURE_BYTES, figureTitle, inlineScripts } from '@almanac/shared';

// Figures in notes, from the terminal: an .html file made ready to put in a note as the web makes
// one dropped on a note (client/src/lib/figures.js), the scripts it loads from the web written
// into it so it shows offline. The web shows it in place; the terminal names it and opens it in
// the browser.

export class FigureError extends Error {}

// An .html file as { bytes, type, title, linked }, or a FigureError saying why not. `linked`
// lists the scripts that couldn't be fetched, which still load from the web. `fetchText` gets a
// script's text (tests give their own).
export async function prepareFigure(bytes, name, { fetchText = fetchScript } = {}) {
  if (bytes.length > MAX_FIGURE_BYTES) throw new FigureError(`Couldn’t add “${name}”: it’s over 5 MB.`);
  const { html, linked } = await inlineScripts(bytes.toString('utf8'), fetchText);
  return { bytes: Buffer.from(html, 'utf8'), type: FIGURE_TYPE, title: figureTitle(html, name), linked };
}

async function fetchScript(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.text();
}
