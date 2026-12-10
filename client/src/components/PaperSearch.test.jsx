// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { action } from '../lib/db.js';
import { lookupPaper, searchPapers } from '../lib/papers.js';
import { PaperSearch, hasPaperSearch } from './PaperSearch.jsx';

vi.mock('../lib/db.js', () => ({ action: { captureTask: vi.fn() } }));
vi.mock('../lib/papers.js', () => ({ searchPapers: vi.fn(), lookupPaper: vi.fn() }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const VASWANI = {
  kind: 'arxiv',
  id: '1706.03762',
  url: 'https://arxiv.org/abs/1706.03762',
  title: 'Attention Is All You Need',
  byline: 'Vaswani et al. 2017',
  venue: 'arXiv',
  citation: 'Vaswani et al. 2017, Attention Is All You Need',
};
const SMITH = {
  kind: 'doi',
  id: '10.1000/astro',
  url: 'https://doi.org/10.1000/astro',
  title: 'Attention in astronomy',
  byline: 'Smith & Jones 2022',
  venue: 'The Astrophysical Journal',
  citation: 'Smith & Jones 2022, Attention in astronomy',
};

const cleanups = [];
beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  while (cleanups.length) cleanups.pop()();
});

// The search, drawn as the literature box draws it, with `tasks` in the box.
async function open(tasks) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<PaperSearch category="Literature" tasks={tasks} />));
  cleanups.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

// Types `text` into the box and presses Enter.
async function search(host, text) {
  const input = host.querySelector('input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => input.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
}

const rows = (host) =>
  [...host.querySelectorAll('.paper-results li')].map((li) => [li.querySelector('.paper-result-title').textContent, li.classList.contains('added')]);

describe('the paper search in the literature box', () => {
  it('belongs to the literature box, however it’s capitalized', () => {
    expect([hasPaperSearch('literature'), hasPaperSearch('Literature'), hasPaperSearch('papers'), hasPaperSearch(null)]).toEqual([true, true, false, false]);
  });

  it('shows the papers found, those in the box already as added, and adds one picked to the box', async () => {
    searchPapers.mockResolvedValue({ source: 'arXiv and Crossref', papers: [VASWANI, SMITH], missing: [] });
    const host = await open([{ id: 't1', title: 'Vaswani et al. 2017, Attention Is All You Need', link: 'https://arxiv.org/abs/1706.03762v7' }]);
    await search(host, '  attention ');
    expect(searchPapers).toHaveBeenCalledWith('attention');
    expect(rows(host)).toEqual([
      ['Attention Is All You Need', true],
      ['Attention in astronomy', false],
    ]);
    expect(host.querySelector('.paper-result-meta').textContent).toBe('Vaswani et al. 2017 · arXiv');
    expect(host.textContent).toContain('From arXiv and Crossref.');

    const [added, other] = host.querySelectorAll('.paper-result-add');
    await act(async () => added.click());
    expect(action.captureTask).not.toHaveBeenCalled();
    await act(async () => other.click());
    expect(action.captureTask).toHaveBeenCalledWith({ title: 'Smith & Jones 2022, Attention in astronomy', category: 'Literature', link: 'https://doi.org/10.1000/astro' });
    expect(rows(host)[1]).toEqual(['Attention in astronomy', true]);
    await act(async () => other.click());
    expect(action.captureTask).toHaveBeenCalledTimes(1);
  });

  it('says when nothing matches, or why the search failed', async () => {
    const host = await open([]);
    searchPapers.mockResolvedValue({ source: 'arXiv and Crossref', papers: [], missing: [] });
    await search(host, 'zzzz');
    expect(host.textContent).toContain('No papers match “zzzz”.');
    searchPapers.mockResolvedValue({ error: 'Couldn’t reach arXiv.' });
    await search(host, 'apogee');
    expect(host.textContent).toContain('Couldn’t reach arXiv.');
  });

  it('adds a pasted link straight away, named for its paper', async () => {
    lookupPaper.mockResolvedValue({ citation: 'Vaswani et al. 2017, Attention Is All You Need' });
    const host = await open([]);
    await search(host, 'arxiv.org/abs/1706.03762 for the attention section');
    expect(searchPapers).not.toHaveBeenCalled();
    expect(lookupPaper).toHaveBeenCalledWith('https://arxiv.org/abs/1706.03762');
    expect(action.captureTask).toHaveBeenCalledWith({
      title: 'Vaswani et al. 2017, Attention Is All You Need for the attention section',
      category: 'Literature',
      link: 'https://arxiv.org/abs/1706.03762',
    });
    expect(host.querySelector('input').value).toBe('');
  });
});
