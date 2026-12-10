import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { BODY_FIELD, PaperError, addDays, journalId, localDate, shortDay } from '@almanac/shared';
import { requestHandler } from '../src/commands.js';
import { serveControl } from '../src/control.js';
import { createMcpServer, readDate } from '../src/mcp.js';
import { openReplica } from '../src/replica.js';
import { makeDevice, serveHttp, tempPaths, writeDay } from './helpers.js';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const D3 = 'https://cdnjs.cloudflare.com/ajax/libs/d3/7.8.5/d3.min.js';
const PAGE = `<!doctype html><html><head><title>Band Kernels</title><script src="${D3}"></script></head><body><p>hi</p></body></html>`;

const cleanups = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()();
});

// A copy on this machine that knows its server, and an MCP client talking to the server for it.
async function connect({ fetchText = async () => 'window.d3 = {};', lookupPaper } = {}) {
  const p = tempPaths();
  cleanups.push(p.done);
  const http = await serveHttp();
  cleanups.push(http.close);
  const mcp = createMcpServer({ paths: p, server: http.url, fetchText, lookupPaper });
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([mcp.connect(serverSide), client.connect(clientSide)]);
  cleanups.push(() => client.close());
  // A tool's text, failing the test on an error.
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError, result.content[0].text).toBeFalsy();
    return result.content[0].text;
  };
  return { p, http, client, call };
}

// A day's journal as another device gets it from the server.
async function journalOn(server, date) {
  const browser = makeDevice(server);
  await browser.sync();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, browser.queries.body(journalId(date)));
  return { doc, browser, nodes: doc.getXmlFragment(BODY_FIELD).toArray() };
}

describe('almanac as an MCP server', () => {
  it('offers its tools, with how to write a figure, and how to use them', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['add_figure', 'add_task', 'add_text', 'attach_file', 'list_tasks', 'read_day', 'search']);
    const figure = tools.find((t) => t.name === 'add_figure');
    expect(figure.description).toContain(':root[data-theme="dark"]');
    expect(figure.inputSchema.required).toEqual(['html']);
    expect(tools.find((t) => t.name === 'read_day').annotations.readOnlyHint).toBe(true);
    expect(client.getInstructions()).toContain('YYYY-MM-DD');
  });

  it('writes text and a figure in a day, sends them to the server, and reads the day back', async () => {
    const { http, call } = await connect();
    const day = '2026-10-28';
    expect(await call('add_text', { text: 'Fit the band model.\nIt converged.', date: day })).toMatch(/^Added to Wednesday, October 28/);
    expect(await call('add_figure', { html: PAGE, date: day })).toMatch(/^Added the figure “Band Kernels” \(1 KB\) to Wednesday, October 28/);
    expect(await call('add_figure', { html: PAGE, date: day, title: 'Kernels, wider bands' })).toContain('“Kernels, wider bands”');

    // Another device has them, the figure's script written into its page.
    const { nodes, browser } = await journalOn(http.server, day);
    expect(nodes.map((n) => n.nodeName)).toEqual(['paragraph', 'paragraph', 'figure', 'figure', 'paragraph']);
    expect(nodes[2].getAttribute('title')).toBe('Band Kernels');
    const page = Buffer.from(browser.queries.file(nodes[2].getAttribute('file')).bytes).toString('utf8');
    expect(page).toContain(`<script data-almanac-src="${D3}">window.d3 = {};</script>`);

    const read = await call('read_day', { date: day });
    expect(read).toContain('## Journal\n\nFit the band model.\n\nIt converged.\n\n[interactive figure: Band Kernels]\n\n[interactive figure: Kernels, wider bands]');
    expect(read).toContain('Nothing due this day.');
  });

  it('says when a figure’s scripts couldn’t be fetched, and turns away one with no page', async () => {
    const { client, call } = await connect({ fetchText: async () => Promise.reject(new Error('offline')) });
    expect(await call('add_figure', { html: PAGE, date: 'today' })).toContain('Its scripts from cdnjs.cloudflare.com couldn’t be fetched');
    const empty = await client.callTool({ name: 'add_figure', arguments: { html: '  ' } });
    expect(empty).toMatchObject({ isError: true, content: [{ text: 'Nothing to add: the figure needs its page’s HTML.' }] });
    const badDate = await client.callTool({ name: 'add_text', arguments: { text: 'x', date: 'the day after never' } });
    expect(badDate).toMatchObject({ isError: true, content: [{ text: 'Couldn’t read “the day after never” as a date. Give it as YYYY-MM-DD.' }] });
  });

  it('adds tasks, lists them, shows a day’s due tasks and journal tasks, and searches', async () => {
    const { p, http, call } = await connect();
    const today = localDate();
    const tomorrow = addDays(today, 1);
    const due = shortDay(tomorrow, today);
    expect(await call('add_task', { text: 'submit abstract #paper', due: tomorrow })).toBe(`Added submit abstract · due ${due} · paper (a new category).`);
    expect(await call('add_task', { text: 'call the dentist' })).toBe('Added call the dentist.');
    expect(await call('list_tasks')).toBe(`## paper\n- [ ] submit abstract · due ${due} · paper\n\n## No category\n- [ ] call the dentist`);
    expect(await call('read_day', { date: tomorrow })).toContain(`## Due on ${due}\n- [ ] submit abstract · due ${due} · paper`);

    // A day written in the web app: a heading, bold and a formula, a task block, a notes box.
    const browser = makeDevice(http.server);
    const yesterday = addDays(today, -1);
    browser.actions.createLabel({ name: 'meeting' });
    const rerun = browser.actions.captureTask({ title: 'rerun fits', due: null, category: null });
    writeDay((name, ...args) => browser.actions[name](...args), yesterday, (body, b) => {
      b.element(body, 'heading', { level: 2 }, (h) => h.insert(0, [new Y.XmlText('Group meeting')]));
      b.para(body, 'Discussed the ', { text: 'PSF', marks: { bold: true } }, ' and ', { math: '\\sigma = 0.3' }, '.');
      b.task(body, rerun);
      b.box(body, 'box-1', 'label-meeting', (box) => b.para(box, 'Agreed on priors.'));
    });
    await browser.sync();
    const read = await call('read_day', { date: 'yesterday' });
    expect(read.slice(read.indexOf('## Journal'))).toBe(
      '## Journal\n\n## Group meeting\n\nDiscussed the **PSF** and $\\sigma = 0.3$.\n\n- [ ] rerun fits\n\n[notes box: meeting]\nAgreed on priors.\n[end of notes box]',
    );
    const found = await call('search', { query: 'psf' });
    expect(found.startsWith(`- ${yesterday}: `)).toBe(true);
    expect(found).toContain('**PSF**');
    expect(await call('search', { query: 'nothing like it' })).toBe('Nothing matches “nothing like it”.');
    // The copy is free for the next process after each call.
    expect(fs.existsSync(p.db)).toBe(true);
    const after = openReplica({ paths: p, server: http.url, requireLock: true });
    expect(after).not.toBeNull();
    after.close();
  });

  it('hands its writes to the TUI that has the copy open, and reads what that TUI has', async () => {
    const { p, http, call } = await connect();
    await call('read_day');
    const tui = openReplica({ paths: p, server: http.url });
    const control = serveControl(p.socket, requestHandler(tui));
    cleanups.push(() => {
      control.close();
      tui.close();
    });
    const day = localDate();
    const session = tui.bodies.open(journalId(day));
    cleanups.push(() => session.release());

    expect(await call('add_text', { text: 'From Claude.' })).toBe(`Added to ${(await call('read_day')).match(/^# (.+?) \(today\)/)[1]}.`);
    expect(await call('add_figure', { html: PAGE })).toContain('Added the figure “Band Kernels”');
    // Written into the journal the TUI has open.
    expect(session.fragment.toArray().map((n) => n.nodeName)).toEqual(['paragraph', 'figure', 'paragraph']);
    expect(await call('add_task', { text: 'reply to referee #paper' })).toContain('Added reply to referee · paper');
    expect(tui.queries.openTasks().map((t) => t.title)).toEqual(['reply to referee']);
    expect(await call('read_day')).toContain('From Claude.\n\n[interactive figure: Band Kernels]');
  });

  it('names a task for the paper it links to, keeps the link, and says when it couldn’t look one up', async () => {
    const lookupPaper = async (ref) => {
      if (ref.id === '1706.03762') return { citation: 'Vaswani et al. 2017, Attention Is All You Need' };
      throw new PaperError('arXiv has no paper 2501.99999.');
    };
    const { http, call } = await connect({ lookupPaper });
    expect(await call('add_task', { text: 'https://arxiv.org/abs/1706.03762 #toread' })).toBe(
      'Added Vaswani et al. 2017, Attention Is All You Need · toread (a new category).',
    );
    expect(await call('add_task', { text: 'skim arXiv:2501.99999 #toread' })).toBe(
      'Added skim arXiv:2501.99999 · toread. Couldn’t look up the paper (arXiv has no paper 2501.99999), so it’s named arXiv:2501.99999.',
    );
    expect(await call('list_tasks')).toBe(
      '## toread\n- [ ] skim arXiv:2501.99999 · https://arxiv.org/abs/2501.99999 · toread\n' +
        '- [ ] Vaswani et al. 2017, Attention Is All You Need · https://arxiv.org/abs/1706.03762 · toread',
    );
    // The link goes to the server with the task, for the web app to open.
    const browser = makeDevice(http.server);
    await browser.sync();
    expect(browser.queries.openTasks().map((t) => [t.title, t.link])).toContainEqual([
      'Vaswani et al. 2017, Attention Is All You Need',
      'https://arxiv.org/abs/1706.03762',
    ]);
  });

  it('reads dates as written or in words, past ones included', () => {
    const now = new Date(2026, 10, 2, 9); // Monday, November 2, 2026
    expect(readDate(undefined, now)).toBe('2026-11-02');
    expect(readDate('2026-10-30', now)).toBe('2026-10-30');
    expect(readDate('yesterday', now)).toBe('2026-11-01');
    expect(readDate('last friday', now)).toBe('2026-10-30');
    expect(readDate('oct 3', now)).toBe('2026-10-03');
    expect(() => readDate('2026-02-30', now)).toThrow('Couldn’t read “2026-02-30” as a date');
    expect(() => readDate('the day after never', now)).toThrow('Couldn’t read');
  });

  it('runs as `almanac mcp` over stdin and stdout', async () => {
    const p = tempPaths();
    cleanups.push(p.done);
    const http = await serveHttp();
    cleanups.push(http.close);
    fs.mkdirSync(path.dirname(p.config), { recursive: true });
    fs.writeFileSync(p.config, JSON.stringify({ server: http.url }));
    const client = new Client({ name: 'test', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI, 'mcp'],
      env: { ...process.env, ...p.env, HOME: p.root },
      stderr: 'pipe',
    });
    await client.connect(transport);
    cleanups.push(() => client.close());
    const result = await client.callTool({ name: 'add_text', arguments: { text: 'Over stdio.' } });
    expect(result.content[0].text).toMatch(/^Added to /);
    const read = await client.callTool({ name: 'read_day', arguments: {} });
    expect(read.content[0].text).toContain('Over stdio.');
    // Without a server, it says how to set one, as the other commands do.
    const bare = tempPaths();
    cleanups.push(bare.done);
    const { stderr, code } = await new Promise((resolve) =>
      execFile(process.execPath, [CLI, 'mcp'], { env: { ...process.env, ...bare.env, HOME: bare.root } }, (err, _out, err2) =>
        resolve({ code: err?.code ?? 0, stderr: err2 }),
      ),
    );
    expect(code).toBe(1);
    expect(stderr).toContain('Almanac doesn’t know your server yet');
  }, 30_000);
});
