import * as chrono from 'chrono-node';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { fullDay, hostsOf, localDate } from '@almanac/shared';
import {
  addFigure,
  addTask,
  attachFiles,
  dayText,
  describeTask,
  fileSize,
  findTaskPaper,
  logText,
  paperNote,
  searchText,
  taskListText,
} from './commands.js';
import { readCopy, withCopy } from './copy.js';

// `almanac mcp`: Almanac as an MCP server, over stdin and stdout, for Claude Code, Claude Desktop
// or any other MCP client on this machine. Its tools read and write this machine's copy as the
// shell's commands do (copy.js): each call opens the copy and lets it go, or hands a write to the
// TUI when one has the copy open, so the server can run all day beside a TUI. What's written goes
// to the server at once, or with the next sync if it can't be reached.

const INSTRUCTIONS = `Almanac is the user's own journal and to-do list: one journal page per day, tasks with optional due dates and categories, and notes boxes (labeled sections of a day, such as a meeting's notes).
Days are named by local date, YYYY-MM-DD; tools that take a date also read words such as "today", "yesterday" or "last friday", and default to today.
Read a day with read_day before writing about it. Writing only adds, at the end of a day's journal: add_text for paragraphs, add_task for a task, add_figure for an interactive HTML figure (like a Claude artifact), attach_file for an image or .html file on this machine. Nothing here edits or deletes what's already written; the user does that in the app.`;

const FIGURE_GUIDE = `Adds an interactive figure to the end of a day's journal: an HTML page that runs in place in the journal, as a Claude artifact does. Use it for charts, simulations, calculators and other things to explore, not for text (use add_text).

Write one complete, self-contained HTML document:
- A <title>: it names the figure in the journal.
- CSS and JavaScript inline. Load libraries only as classic <script src="..."> tags from a CDN, pinned to a version (cdnjs.cloudflare.com preferred, e.g. https://cdnjs.cloudflare.com/ajax/libs/d3/7.8.5/d3.min.js). They're downloaded and saved into the figure, so it works offline and on every device. ES modules (type="module", import) and relative paths don't work.
- Light and dark: define colors as CSS variables on :root and override them under :root[data-theme="dark"]; the app sets data-theme on <html> to "light" or "dark" to match itself. Give <body> an explicit background.
- It runs in a sandboxed frame with an origin of its own: no localStorage, sessionStorage or cookies (wrap any use in try/catch), no access to the journal or the app, no alert or confirm.
- The frame is as tall as the page, growing and shrinking with it: don't size anything to the viewport's height (no 100vh, no height: 100%).
- The journal's column is usually 700 to 1000 pixels wide, and about 360 on a phone: make the layout work across that.
- At most 5 MB, scripts included.`;

const DATE = z.string().optional().describe('The day: YYYY-MM-DD, or words such as "today", "yesterday", "last friday", "oct 3". Defaults to today.');

// The day `text` names, as YYYY-MM-DD: a date as written, or words read as the TUI's "go to"
// reads them (they can be in the past). Today when there's none. The words have to be a date and
// nothing else: chrono finds "the day after" in "the day after never", and a day misread is a
// journal written in the wrong place.
export function readDate(text, now = new Date()) {
  const typed = text?.trim();
  if (!typed) return localDate(now);
  if (/^\d{4}-\d{2}-\d{2}$/.test(typed)) {
    const [y, m, d] = typed.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    if (date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d) return typed;
  } else {
    const [found] = chrono.parse(typed, now);
    if (found && found.index === 0 && found.text.length === typed.length) return localDate(found.start.date());
  }
  throw new Error(`Couldn’t read “${typed}” as a date. Give it as YYYY-MM-DD.`);
}

const text = (body) => ({ content: [{ type: 'text', text: body }] });

// A tool's work, its errors said to Claude as the tool's result rather than as a failed call.
const tool = (work) => async (args) => {
  try {
    return text(await work(args));
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: err.message }] };
  }
};

// The MCP server, its tools working on the copy at `paths`, synced with `server`. `fetchText`
// fetches a figure's scripts and `lookupPaper` a task's paper (tests give their own); `now` is
// the time (tests fix it).
export function createMcpServer({ paths, server, fetchText, lookupPaper, now = () => new Date() }) {
  const mcp = new McpServer({ name: 'almanac', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  const today = () => localDate(now());

  // A write, in this process or the TUI's, then synced out; says whether it reached the server.
  const write = async (request, here) => {
    const result = await withCopy(paths, server, request, async (replica) => {
      const done = await here(replica);
      const status = server ? await replica.sync() : { online: false };
      return { ...done, synced: Boolean(status.online && !status.error && !status.pending) };
    });
    // The TUI syncs what it's handed within a second; this process syncs before it lets go.
    const note = result.synced === false ? ' It’s saved on this machine, and goes to the server with the next sync.' : '';
    return { result, note };
  };

  mcp.registerTool(
    'read_day',
    {
      title: 'Read a day',
      description: 'A day as the app shows it, in Markdown: its calendar events, the tasks due that day (and, today, overdue), and its journal, with notes boxes, task blocks, formulas ($...$) and figures named in place.',
      inputSchema: { date: DATE },
      annotations: { readOnlyHint: true },
    },
    tool(async ({ date }) => {
      const day = readDate(date, now());
      return readCopy(paths, server, (queries) => dayText(queries, day, today()));
    }),
  );

  mcp.registerTool(
    'search',
    {
      title: 'Search the journal',
      description: 'Full-text search over every day’s journal and every task. Returns matching days, newest first, with the words around each match (the match in **bold**). Words match by prefix; all must appear.',
      inputSchema: { query: z.string().describe('Words to look for.') },
      annotations: { readOnlyHint: true },
    },
    tool(async ({ query }) => readCopy(paths, server, (queries) => searchText(queries, query))),
  );

  mcp.registerTool(
    'list_tasks',
    {
      title: 'List open tasks',
      description: 'Every open task, grouped by category in the order the user keeps them, with due dates and subtask counts.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    tool(async () => readCopy(paths, server, (queries) => taskListText(queries, today()))),
  );

  mcp.registerTool(
    'add_task',
    {
      title: 'Add a task',
      description:
        'Adds a task to the task list, read as the app’s task box reads a line: the first #word is its category (an existing one whatever its case, else a new one), and a date in the text ("fri", "oct 30", "in 5 days") is its due date. A paper’s link in it (arXiv, a DOI, ADS) is looked up: the task is named for the paper ("Vaswani et al. 2017, Attention Is All You Need") and links to it. Examples: "submit abstract fri #paper", "https://arxiv.org/abs/1706.03762 #toread".',
      inputSchema: {
        text: z.string().describe('The task, as typed in the task box.'),
        due: z.string().optional().describe('A due date to use when the text names none: YYYY-MM-DD or words.'),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    tool(async ({ text: line, due }) => {
      const dueDate = due ? readDate(due, now()) : null;
      const paper = await findTaskPaper(line, lookupPaper ? { lookup: lookupPaper } : {});
      const citation = paper?.citation ?? null;
      const { result, note } = await write({ cmd: 'add', text: line, due: dueDate, citation }, (replica) => ({
        task: addTask(replica, line, dueDate, { citation }),
      }));
      const { task } = result;
      return `Added ${describeTask(task, today())}${task.isNew ? ' (a new category)' : ''}.${paperNote(paper)}${note}`;
    }),
  );

  mcp.registerTool(
    'add_text',
    {
      title: 'Write in a day’s journal',
      description:
        'Adds text at the end of a day’s journal, a paragraph for each line. Plain text: Markdown isn’t turned into formatting.',
      inputSchema: { text: z.string().describe('The text; each line becomes a paragraph.'), date: DATE },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    tool(async ({ text: body, date }) => {
      const day = readDate(date, now());
      const { note } = await write({ cmd: 'log', text: body, date: day }, (replica) => ({ date: logText(replica, body, day) }));
      return `Added to ${fullDay(day, today())}.${note}`;
    }),
  );

  mcp.registerTool(
    'add_figure',
    {
      title: 'Add an interactive figure',
      description: FIGURE_GUIDE,
      inputSchema: {
        html: z.string().describe('The whole HTML document.'),
        date: DATE,
        title: z.string().optional().describe('Its name in the journal, in place of the page’s <title>.'),
      },
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    tool(async ({ html, date, title }) => {
      const day = readDate(date, now());
      const { result, note } = await write({ cmd: 'figure', html, date: day, title }, async (replica) => ({
        figure: await addFigure(replica, html, { date: day, title, fetchText }),
      }));
      const { figure } = result;
      const linked = figure.linked.length
        ? ` Its scripts from ${hostsOf(figure.linked).join(', ')} couldn’t be fetched, so it shows only while the user is online.`
        : '';
      return `Added the figure “${figure.title || 'untitled'}” (${fileSize(figure.size)}) to ${fullDay(day, today())}.${linked}${note}`;
    }),
  );

  mcp.registerTool(
    'attach_file',
    {
      title: 'Attach a file',
      description:
        'Adds an image file (PNG, JPEG, GIF, WebP, AVIF; a large one is made smaller) or an .html file (as an interactive figure) from this machine at the end of a day’s journal.',
      inputSchema: { path: z.string().describe('The file’s absolute path on this machine.'), date: DATE },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    tool(async ({ path: file, date }) => {
      const day = readDate(date, now());
      const { result, note } = await write({ cmd: 'attach', files: [file], date: day }, async (replica) => ({
        images: await attachFiles(replica, [file], day, { fetchText }),
      }));
      const [added] = result.images;
      const what = added.figure ? `the figure “${added.title || added.name}”` : `“${added.alt || added.name}”${added.smaller ? ', made smaller' : ''}`;
      return `Added ${what} (${fileSize(added.size)}) to ${fullDay(day, today())}.${note}`;
    }),
  );

  return mcp;
}

// Serves the MCP server over stdin and stdout until the client hangs up. stdout carries the
// protocol, so anything else meant for it goes to stderr.
export async function runMcp({ paths, server }) {
  for (const name of ['log', 'info', 'debug']) console[name] = console.error;
  const mcp = createMcpServer({ paths, server });
  const transport = new StdioServerTransport();
  const closed = new Promise((resolve) => (mcp.server.onclose = resolve));
  await mcp.connect(transport);
  process.stdin.on('end', () => mcp.close());
  await closed;
}
