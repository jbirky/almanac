import { useEffect, useState } from 'react';
import { serverUrl } from './server.js';

// Papers linked in the task box (on arXiv, by DOI or on ADS), looked up by the server
// (/api/paper), since those sites don't let another site's page read them. Each link's answer is
// kept while the page is open; one that failed only for a little while (long enough for Enter
// after the preview), so it's asked again later, back online, say.
const answers = new Map();
const KEEP_FAILED_MS = 30_000;

// The paper `link` names: { citation } or { error }. Never rejects.
export function lookupPaper(link) {
  let answer = answers.get(link);
  if (!answer) {
    answer = ask(link);
    answers.set(link, answer);
    answer.then((a) => a.error && setTimeout(() => answers.get(link) === answer && answers.delete(link), KEEP_FAILED_MS));
  }
  return answer;
}

async function ask(link) {
  try {
    const res = await fetch(`${serverUrl()}/api/paper?link=${encodeURIComponent(link)}`, { signal: AbortSignal.timeout(20_000) });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.citation) return { citation: body.citation };
    return { error: body.error ?? `The server answered ${res.status}.` };
  } catch {
    return { error: 'Couldn’t reach the server to look it up.' };
  }
}

// Papers matching `query`, searched for by the server (/api/papers): { source, papers, missing }
// (see searchPapers in the shared package), or { error }. Never rejects. Each search's answer is
// kept while the page is open, so asking again doesn't ask arXiv again.
const searches = new Map();

export function searchPapers(query) {
  let answer = searches.get(query);
  if (!answer) {
    answer = askSearch(query);
    searches.set(query, answer);
    answer.then((a) => a.error && searches.get(query) === answer && searches.delete(query));
  }
  return answer;
}

async function askSearch(query) {
  try {
    const res = await fetch(`${serverUrl()}/api/papers?q=${encodeURIComponent(query)}`, { signal: AbortSignal.timeout(25_000) });
    const body = await res.json().catch(() => ({}));
    if (res.ok && Array.isArray(body.papers)) return body;
    return { error: body.error ?? `The server answered ${res.status}.` };
  } catch {
    return { error: 'Couldn’t reach the server to search.' };
  }
}

// The paper `link` names, looked up a moment after it stops changing (so a link being typed
// isn't looked up at every key): { loading: true }, { citation } or { error }; null for no link.
export function usePaper(link, delay = 300) {
  const [found, setFound] = useState(null);
  useEffect(() => {
    if (!link) return undefined;
    let live = true;
    const timer = setTimeout(() => lookupPaper(link).then((answer) => live && setFound({ link, ...answer })), delay);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [link, delay]);
  if (!link) return null;
  return found?.link === link ? found : { loading: true };
}
