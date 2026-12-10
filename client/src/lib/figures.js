import { useEffect, useState } from 'react';
import { registerPlugin } from '@capacitor/core';
import { FIGURE_TYPE, MAX_FIGURE_BYTES, figureTitle, inlineScripts, writeScriptsBack } from '@almanac/shared';
import { action, onChange, query } from './db.js';
import { IS_APP } from './server.js';

// Figures in notes: HTML pages, such as an interactive chart saved from a Claude artifact, kept,
// synced and shown from the database (the files table) as images are (lib/images.js), so every
// device has them offline. Shown by components/editor/Figure.jsx.

export class FigureError extends Error {}

// A dropped or pasted .html file as a figure to put in a note, { html, title, linked }, or a
// FigureError saying why not. The scripts it loads from the web are written into it, so it shows
// offline; `linked` lists those that couldn't be fetched and still load from the web.
export async function prepareFigure(file) {
  if (file.size > MAX_FIGURE_BYTES) throw new FigureError(`Couldn't add “${file.name}”: it's over 5 MB.`);
  let text;
  try {
    text = await file.text();
  } catch {
    throw new FigureError(`Couldn't read “${file.name}”.`);
  }
  const { html, linked } = await inlineScripts(text, fetchScript);
  return { html, title: figureTitle(html, file.name), linked };
}

// An edited figure's page (its source, from linkScripts) ready to keep, as prepareFigure makes a
// dropped one: { html, title, linked }, or a FigureError saying why not. The scripts it had are
// written back from `scripts`; one added or changed is fetched. `title` is its new <title>, or ''.
export async function prepareEditedFigure(source, scripts) {
  const tooBig = (text) => new TextEncoder().encode(text).length > MAX_FIGURE_BYTES;
  if (tooBig(source)) throw new FigureError("Couldn't save it: the page is over 5 MB.");
  const { html, linked } = await writeScriptsBack(source, scripts, fetchScript);
  if (tooBig(html)) throw new FigureError("Couldn't save it: the page is over 5 MB.");
  return { html, title: figureTitle(html), linked };
}

// A script from a CDN, which lets any page read it.
async function fetchScript(url) {
  const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.text();
}

// Keeps a figure's page under `id`, ready to show here at once.
export async function saveFigure(id, html) {
  pages.set(id, html);
  await action.addFile(id, FIGURE_TYPE, new TextEncoder().encode(html));
}

// Files never change, so each figure's page is read once and kept for the page's life.
const pages = new Map();

// The page of figure `id`, or null until it has synced to this device.
export function useFigureHtml(id) {
  const [html, setHtml] = useState(() => pages.get(id) ?? null);
  useEffect(() => {
    if (!id) return undefined;
    if (pages.has(id)) {
      setHtml(pages.get(id));
      return undefined;
    }
    let alive = true;
    const load = () =>
      query.file(id).then((file) => {
        if (!alive || !file) return;
        if (!pages.has(id)) pages.set(id, new TextDecoder().decode(file.bytes));
        setHtml(pages.get(id));
        off();
      });
    const off = onChange((change) => change.tables.includes('files') && change.rows.includes(id) && load());
    load();
    return () => {
      alive = false;
      off();
    };
  }, [id]);
  return html;
}

// The Android app's own plugin for handing a file to another app (client/android, FilesPlugin):
// its WebView doesn't save downloads.
const files = IS_APP ? registerPlugin('AlmanacFiles') : null;

// Saves a figure's page as an .html file named for `title`: the page as it's kept, its scripts
// from the web written in, so it opens anywhere, offline too. In the Android app, it's offered to
// the apps that take files (Files, Drive, mail).
export async function exportFigure(html, title) {
  const name = `${fileName(title)}.html`;
  if (files) return files.share({ name, type: FIGURE_TYPE, text: html });
  const url = URL.createObjectURL(new Blob([html], { type: `${FIGURE_TYPE};charset=utf-8` }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// "Latitude Band / Kernels" -> "Latitude Band - Kernels": a name every system takes for a file.
export function fileName(title) {
  const name = (title ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' - ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.-]+|[\s.-]+$/g, '')
    .slice(0, 120)
    .trim();
  return name || 'figure';
}
