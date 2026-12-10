import { useRef, useState } from 'react';
import { findPaperLink, paperRef, titleWithPaper } from '@almanac/shared';
import { action } from '../lib/db.js';
import { lookupPaper, searchPapers } from '../lib/papers.js';
import { CheckIcon, LinkIcon, PlusIcon } from './icons.jsx';

// Whether a category's box in the task list has a paper search: "literature", however it's
// capitalized.
export const hasPaperSearch = (category) => category?.toLowerCase() === 'literature';

// What a link names, to know a paper however it was linked: its arXiv id (without the version),
// DOI or bibcode. Null for a link that isn't to a paper.
function paperKey(link) {
  const ref = link ? paperRef(link) : null;
  if (!ref) return null;
  return `${ref.kind}:${(ref.kind === 'arxiv' ? ref.id.replace(/v\d+$/, '') : ref.id).toLowerCase()}`;
}

// The search in the literature box. Words from a paper's title or its authors' names, then
// Enter, search for papers: on ADS when the server has an ADS API token, else on arXiv and
// Crossref. Picking one adds it to the box as a task named for it ("Vaswani et al. 2017,
// Attention Is All You Need") and linked to it; the results stay, to pick more. A paper's link
// (arXiv, DOI, ADS), pasted, is added straight away. `tasks` are the box's open tasks: a paper
// among them shows as added. ↓ and ↑ go through the results, Escape closes them.
export function PaperSearch({ category, tasks }) {
  const [text, setText] = useState('');
  // The last search: { query } while it's asked, then with { source, papers, missing } or { error }.
  const [found, setFound] = useState(null);
  // Papers added from these results, shown as added before the list has them.
  const [picked, setPicked] = useState(() => new Set());
  // A pasted link being looked up before it's added.
  const [adding, setAdding] = useState(false);
  const asked = useRef(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const inBox = new Set(tasks.map((t) => paperKey(t.link)).filter(Boolean));

  const close = () => {
    asked.current++;
    setFound(null);
  };

  const submit = async (e) => {
    e.preventDefault();
    const query = text.trim();
    if (!query || adding) return;
    const link = findPaperLink(query);
    if (link) {
      // Named for the paper, or by its short name (arXiv:2401.12345) if it can't be looked up.
      setAdding(true);
      const { citation } = await lookupPaper(link.url);
      setAdding(false);
      action.captureTask({ title: titleWithPaper(query, link, citation), category, link: link.url });
      setText('');
      close();
      return;
    }
    const n = ++asked.current;
    setFound({ query });
    setPicked(new Set());
    const answer = await searchPapers(query);
    if (n === asked.current) setFound({ query, ...answer });
  };

  const add = (paper) => {
    action.captureTask({ title: paper.citation, category, link: paper.url });
    setPicked((before) => new Set(before).add(paperKey(paper.url)));
  };

  const results = () => [...(listRef.current?.querySelectorAll('.paper-result-add') ?? [])];
  const inputKey = (e) => {
    if (e.key === 'ArrowDown' && found?.papers?.length) {
      e.preventDefault();
      results()[0]?.focus();
    } else if (e.key === 'Escape' && found) {
      // The first Escape closes the results; the next clears the box, as a search box does.
      e.preventDefault();
      close();
    }
  };
  const listKey = (e) => {
    const all = results();
    const at = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      all[Math.min(at + 1, all.length - 1)]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      (at <= 0 ? inputRef.current : all[at - 1]).focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      inputRef.current.focus();
      close();
    }
  };

  return (
    <div className="paper-search">
      <form role="search" onSubmit={submit}>
        <input
          ref={inputRef}
          type="search"
          value={text}
          readOnly={adding}
          onChange={(e) => {
            setText(e.target.value);
            if (!e.target.value) close();
          }}
          onKeyDown={inputKey}
          enterKeyHint="search"
          placeholder="Search for papers to add"
          aria-label={`Search for papers to add to ${category}`}
        />
      </form>
      <div aria-live="polite">
        {adding && <p className="paper-search-note">Looking up {findPaperLink(text.trim())?.id ?? 'the paper'}…</p>}
        {found && !found.papers && !found.error && <p className="paper-search-note">Searching…</p>}
        {found?.error && <p className="paper-search-note">{found.error}</p>}
        {found?.papers && !found.papers.length && <p className="paper-search-note">No papers match “{found.query}”.</p>}
      </div>
      {found?.papers?.length > 0 && (
        <>
          <ul className="paper-results" ref={listRef} aria-label={`Papers matching “${found.query}”`} onKeyDown={listKey}>
            {found.papers.map((paper) => {
              const key = paperKey(paper.url);
              const added = inBox.has(key) || picked.has(key);
              return (
                <li key={paper.url} className={added ? 'added' : undefined}>
                  <button
                    type="button"
                    className="paper-result-add"
                    aria-disabled={added || undefined}
                    title={added ? 'In the list' : `Add “${paper.citation}”`}
                    onClick={() => !added && add(paper)}
                  >
                    <span className="paper-result-mark">
                      {added ? <CheckIcon /> : <PlusIcon />}
                      <span className="visually-hidden">{added ? 'Added:' : 'Add'}</span>
                    </span>
                    <span className="paper-result-title">{paper.title}</span>
                    <span className="paper-result-meta">{[paper.byline, paper.venue].filter(Boolean).join(' · ')}</span>
                  </button>
                  <a className="task-link" href={paper.url} target="_blank" rel="noreferrer" title={paper.url} aria-label={`Open “${paper.title}”`}>
                    <LinkIcon />
                  </a>
                </li>
              );
            })}
          </ul>
          <p className="paper-search-note">
            {found.missing?.length ? `${found.missing.join(' and ')} didn’t answer, so these are only from ${found.source}. ` : `From ${found.source}. `}
            <button type="button" className="paper-search-close" onClick={close}>
              Close
            </button>
          </p>
        </>
      )}
    </div>
  );
}
