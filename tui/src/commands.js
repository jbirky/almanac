import fs from 'node:fs';
import path from 'node:path';
import * as Y from 'yjs';
import {
  FIGURE_NODE,
  MATCH_END,
  MATCH_START,
  eventTime,
  findPaperLink,
  fullDay,
  isFigureFile,
  journalId,
  localDate,
  lookupPaper,
  matchCategory,
  newId,
  parseCapture,
  shortDay,
  shortRef,
  titleWithPaper,
} from '@almanac/shared';
import { prepareFigure } from './figures.js';
import { ImageError, altText, prepareImage } from './images.js';
import { appendBlocks, appendLines, element } from './journal/doc.js';
import { journalMarkdown, taskLine } from './journal/markdown.js';
import { groupTasks } from './views/tasks.js';

// A task from a line such as "submit abstract fri #paper", read as the web's task box reads it:
// the first #word is its category (one in use whatever its case, else a new one) and the first
// date its due date, else `due`. A paper's link in it (arXiv, DOI, ADS) is kept as the task's
// link, and named by `citation` (from findTaskPaper) or else by its short name. Returns what was
// added, with `isNew` for a new category.
export function addTask(replica, text, due = null, { citation = null } = {}) {
  const parsed = parseCapture(text);
  if (!parsed.title) throw new Error('Nothing to add: the task needs a title.');
  const categories = replica.queries.categories();
  const category = parsed.category ? matchCategory(parsed.category, categories) : null;
  const task = { title: parsed.title, due: parsed.due ?? due, category };
  const paper = findPaperLink(parsed.title);
  if (paper) Object.assign(task, { title: titleWithPaper(parsed.title, paper, citation), link: paper.url });
  task.id = replica.act('captureTask', task);
  return { ...task, isNew: Boolean(category && !categories.includes(category)) };
}

// The paper a task line links to, looked up to name the task for it, before addTask: { name,
// citation } ("arXiv:1706.03762", "Vaswani et al. 2017, Attention Is All You Need"), or { name,
// error } if it can't be looked up; null for a line without one. ADS links need an API token
// in ADS_API_TOKEN. `lookup` is shared's lookupPaper (tests give their own).
export async function findTaskPaper(text, { lookup = lookupPaper } = {}) {
  const paper = findPaperLink(parseCapture(text).title);
  if (!paper) return null;
  const name = shortRef(paper);
  try {
    const { citation } = await lookup(paper, { adsToken: process.env.ADS_API_TOKEN || null });
    return { name, citation };
  } catch (err) {
    return { name, error: err.message };
  }
}

// A note on a paper that couldn't be looked up, for after "Added ...".
export const paperNote = (paper) => (paper?.error ? ` Couldn’t look up the paper (${paper.error.replace(/\.$/, '')}), so it’s named ${paper.name}.` : '');

// "submit abstract · due Fri, Oct 30 · paper"
export function describeTask({ title, due, category }, today) {
  return [title, due && `due ${shortDay(due, today)}`, category].filter(Boolean).join(' · ');
}

// A day's events and Due panel as plain data, for `almanac today --json`.
export function dayReport(queries, date) {
  const pick = ({ id, title, status, due, category, subtasks, subtasks_done }) => ({ id, title, status, due, category, subtasks, subtasks_done });
  const event = ({ title, location, allDay, start, end, calendar }) => ({ title, location, allDay, start, end, calendar });
  const { due, overdue, finished } = queries.dayTasks(date, date);
  return { date, events: queries.dayEvents(date).map(event), due: due.map(pick), overdue: overdue.map(pick), finished: finished.map(pick) };
}

// Text at the end of a day's journal, a paragraph for each line, for `almanac log`. Written into
// the day's open document if the TUI has it on screen, and saved at once. Returns the day.
export function logText(replica, text, date = localDate()) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trimEnd());
  while (lines.length && !lines.at(-1)) lines.pop();
  while (lines.length && !lines[0]) lines.shift();
  if (!lines.length) throw new Error('Nothing to add: give the text to log.');
  replica.bodies.edit(journalId(date), () => replica.act('ensureJournal', date), (session) => appendLines(session.fragment, lines));
  return date;
}

// Image files, and .html files as figures, at the end of a day's journal, for `almanac attach`,
// each made ready as the web makes one dropped on a note: an image kept as it is if it's small,
// else made smaller; a figure with the scripts it loads from the web written in. All are read
// before any is added, so one that can't be adds none. Returns what was added, each { name, size }
// and, for an image, { alt, width, height, smaller }, for a figure, { figure: true, title, linked }.
export async function attachFiles(replica, files, date = localDate(), { fetchText } = {}) {
  const added = [];
  for (const file of files) {
    const name = path.basename(file);
    let bytes;
    try {
      bytes = fs.readFileSync(file);
    } catch (err) {
      throw new ImageError(err.code === 'ENOENT' ? `There’s no file ${file}.` : `Couldn’t read ${file}: ${err.message}`);
    }
    const id = newId();
    if (isFigureFile(name)) added.push({ ...(await prepareFigure(bytes, name, { fetchText })), name, figure: true, id });
    else added.push({ ...(await prepareImage(bytes, name)), name, alt: altText(name), id });
  }
  return appendFiles(replica, added, date);
}

// A figure from its page's HTML, as text, at the end of a day's journal: the scripts it loads
// from the web written into it, as `almanac attach` does a file. `title`, if given, names it in
// place of the page's <title>. Returns { name, title, size, linked, figure: true }.
export async function addFigure(replica, html, { date = localDate(), title, name = 'figure.html', fetchText } = {}) {
  if (!html?.trim()) throw new Error('Nothing to add: the figure needs its page’s HTML.');
  const figure = await prepareFigure(Buffer.from(html, 'utf8'), name, { fetchText });
  const [added] = appendFiles(replica, [{ ...figure, title: title?.trim() || figure.title, name, figure: true, id: newId() }], date);
  return added;
}

// Saves prepared files to sync and puts their blocks at the end of a day's journal.
function appendFiles(replica, added, date) {
  for (const file of added) replica.act('addFile', file.id, file.type, file.bytes);
  const blocks = added.map((f) =>
    f.figure ? element(FIGURE_NODE, { file: f.id, title: f.title }) : element('image', { file: f.id, alt: f.alt, width: f.width, height: f.height }),
  );
  replica.bodies.edit(journalId(date), () => replica.act('ensureJournal', date), (session) => appendBlocks(session.fragment, blocks));
  return added.map(({ id, type, bytes, ...rest }) => ({ ...rest, size: bytes.length }));
}

// What a running TUI does for other processes (copy.js): the shell's commands, and the MCP
// server's writes. Each request is { cmd, ... }.
export const requestHandler = (replica) => async (request) => {
  if (request.cmd === 'add') return { task: addTask(replica, request.text, request.due ?? null, { citation: request.citation }) };
  if (request.cmd === 'log') return { date: logText(replica, request.text, request.date) };
  if (request.cmd === 'attach') return { images: await attachFiles(replica, request.files, request.date) };
  if (request.cmd === 'figure') return { figure: await addFigure(replica, request.html, { date: request.date, title: request.title }) };
  if (request.cmd === 'sync') return { status: await replica.sync() };
  throw new Error(`Unknown request ${request.cmd}. The Almanac open in another terminal may be older than this one; restart it.`);
};

// A day as text, for reading it whole (the MCP server's read_day): its events, its Due panel
// and its journal, in Markdown.
export function dayText(queries, date, today = localDate()) {
  const out = [`# ${fullDay(date, today)}${date === today ? ' (today)' : ''} · ${date}`];
  const events = queries.dayEvents(date);
  if (events.length) {
    out.push('', '## Events');
    for (const e of events) out.push(`- ${eventTime(e, date)} ${e.title ?? '(No title)'}${e.location ? ` · ${e.location}` : ''}`);
  }
  const { due, overdue, finished } = queries.dayTasks(date, today);
  const tasks = (heading, list) => list.length && out.push('', heading, ...list.map((t) => taskLine(t, today)));
  tasks(`## Due ${date === today ? 'today' : `on ${shortDay(date, today)}`}`, due);
  tasks('## Overdue', overdue);
  tasks('## Also finished this day', finished);
  if (!due.length && !overdue.length) out.push('', `Nothing due ${date === today ? 'today' : 'this day'}.`);
  const state = queries.body(journalId(date));
  let journal = '';
  if (state) {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state);
    const labels = new Map(queries.labels().map((l) => [l.id, l.name]));
    journal = journalMarkdown(doc, { task: (id) => queries.task(id), label: (id) => labels.get(id), today });
    doc.destroy();
  }
  out.push('', '## Journal', '', journal || '(Nothing written.)');
  return out.join('\n');
}

// Every open task, grouped by category in the list's order, as text.
export function taskListText(queries, today = localDate()) {
  const { groups } = groupTasks(queries.openTasks(), queries.categoryOrder());
  if (!groups.length) return 'No open tasks.';
  return groups.map(({ name, tasks }) => [`## ${name || 'No category'}`, ...tasks.map((t) => taskLine(t, today))].join('\n')).join('\n\n');
}

// The days whose journal, or one of whose tasks, matches `text`, newest first, each with the
// words around the match, the match in bold.
export function searchText(queries, text, limit = 20) {
  const days = queries.search(text, limit);
  if (!days.length) return `Nothing matches “${text}”.`;
  return days.map((d) => `- ${d.date}: ${d.snippet.replaceAll(MATCH_START, '**').replaceAll(MATCH_END, '**').replace(/\s+/g, ' ').trim()}`).join('\n');
}

// "1.2 MB", "340 KB".
export const fileSize = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
