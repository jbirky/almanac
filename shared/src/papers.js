// Papers named by a link: on arXiv, by DOI, or on ADS (NASA's Astrophysics Data System, also at
// scixplorer.org). A task line with one in it is named for the paper ("Vaswani et al. 2017,
// Attention Is All You Need") and keeps the link. The literature box searches for papers too
// (searchPapers). Lookups and searches run where there's no browser in the way of reading these
// sites: on the server for the web app, in the terminal app itself.

export class PaperError extends Error {}

const TIMEOUT_MS = 15_000;
const USER_AGENT = 'Almanac (looking up a paper for a task)';

// 2401.12345 (from 2015 on 5 digits after the dot, before then 4), or astro-ph/0601001 (before
// 2007), either with a version (v2).
const ARXIV_ID = /^(\d{4}\.\d{4,5}|[a-z][a-z-]*(?:\.[a-z]{2})?\/\d{7})(v\d+)?$/i;
const DOI = /^10\.\d{4,9}\/\S+$/;
// 19 characters: year, journal, volume, section, page, first author's initial (2016ApJ...831...20H).
const BIBCODE = /^\d{4}[A-Za-z0-9&.]{15}$/;
// An arXiv preprint's bibcode: 2017arXiv170603762V, or 2013arXiv1301.1234S before 2015.
const ARXIV_BIBCODE = /^\d{4}arXiv(\d{4})\.?(\d{4,5})/;
// What a publisher's address may have after the DOI in it: /abstract, /pdf, .pdf and so on.
const PAGE_SUFFIX = /(\/(abstract|full|fulltext|pdf|epdf|pdfdirect|meta|html|references|figures|summary))+$|\.pdf$/i;
// Sites whose addresses are known without "https://" in front.
const BARE_HOST = /^(www\.)?(arxiv\.org|export\.arxiv\.org|doi\.org|dx\.doi\.org|ui\.adsabs\.harvard\.edu|adsabs\.harvard\.edu|scixplorer\.org)\//i;

// What a word names, if it's a paper: { kind: 'arxiv' | 'doi' | 'ads', id, url }, `url` being the
// word itself when it's a web address, else the paper's page. Null for anything else.
export function paperRef(word) {
  const prefixed = /^(arxiv|doi):\s*(\S+)$/i.exec(word);
  if (prefixed) return prefixed[1].toLowerCase() === 'arxiv' ? arxivRef(prefixed[2]) : doiRef(prefixed[2]);
  if (DOI.test(word)) return doiRef(word);
  if (BARE_HOST.test(word)) word = `https://${word}`;
  let url;
  try {
    url = new URL(word);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const ref = refInUrl(url);
  return ref && { ...ref, url: url.href };
}

function refInUrl(url) {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const path = decode(url.pathname);
  if (host === 'arxiv.org' || host === 'export.arxiv.org') {
    const m = /^\/(?:abs|pdf|html|format)\/(.+?)(?:\.pdf)?\/?$/.exec(path);
    return m && arxivRef(m[1]);
  }
  if (host === 'doi.org' || host === 'dx.doi.org') return doiRef(path.slice(1));
  if (host === 'ui.adsabs.harvard.edu' || host === 'adsabs.harvard.edu' || host === 'scixplorer.org') {
    // /abs/<bibcode>/abstract, or #abs/<bibcode>/abstract in older addresses.
    const m = /(?:^|\/)abs\/([^/]+)/.exec(path) ?? /(?:^|\/)abs\/([^/]+)/.exec(decode(url.hash.slice(1)));
    return m && adsRef(m[1]);
  }
  // A Nature article's address ends in its DOI's second half.
  if (host === 'nature.com') {
    const m = /^\/articles\/([^/]+)$/.exec(path);
    return m && doiRef(`10.1038/${m[1]}`);
  }
  // A publisher's page with the DOI in its address: /doi/full/10.1126/science.abc1234,
  // /article/10.3847/1538-4357/ab1234/pdf, or ?doi=10.1093/...
  const m = /\/(10\.\d{4,9}\/.+)$/.exec(path);
  if (m) return doiRef(m[1].replace(PAGE_SUFFIX, ''));
  const query = url.searchParams.get('doi');
  return query ? doiRef(query) : null;
}

function decode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function arxivRef(text) {
  const m = ARXIV_ID.exec(text);
  if (!m) return null;
  const id = m[1] + (m[2] ?? '');
  return { kind: 'arxiv', id, url: `https://arxiv.org/abs/${id}` };
}

function doiRef(text) {
  const doi = text.replace(/[.,;]+$/, '');
  if (!DOI.test(doi)) return null;
  return { kind: 'doi', id: doi, url: `https://doi.org/${encodeDoi(doi)}` };
}

function adsRef(bibcode) {
  if (!BIBCODE.test(bibcode)) return null;
  return { kind: 'ads', id: bibcode, url: `https://ui.adsabs.harvard.edu/abs/${encodeURIComponent(bibcode)}/abstract` };
}

// A DOI in an address: its slashes kept, what would end the path or start a query escaped.
const encodeDoi = (doi) => doi.replace(/[%#?\s]/g, encodeURIComponent);

// The first paper named in `text`, as paperRef gives it, with where its word starts and ends
// (`start`, `end`). Brackets, quotes and punctuation around the word aren't part of it.
export function findPaperLink(text) {
  for (const m of text.matchAll(/\S+/g)) {
    const word = trimWord(m[0]);
    // The whole word too, for a bibcode ending in a dot.
    for (const [part, offset] of [[word.text, word.offset], [m[0], 0]]) {
      const ref = paperRef(part);
      if (ref) return { ...ref, start: m.index + offset, end: m.index + offset + part.length };
    }
  }
  return null;
}

// A word without the brackets and quotes before it, and the punctuation after it: closing brackets
// only when they don't close one in the word, as in 10.1016/S0014-5793(01)03313-0.
function trimWord(word) {
  const lead = /^[([{<"'“‘]*/.exec(word)[0].length;
  let text = word.slice(lead);
  for (;;) {
    const last = text.at(-1);
    if (/[.,;:!?"'”’>]/.test(last ?? '')) text = text.slice(0, -1);
    else if (last === ')' && count(text, '(') < count(text, ')')) text = text.slice(0, -1);
    else if (last === ']' && count(text, '[') < count(text, ']')) text = text.slice(0, -1);
    else break;
  }
  return { text, offset: lead };
}

const count = (text, ch) => text.split(ch).length - 1;

// Whether a word should be read as it's written in a task line, its dates and #words not taken
// for the task's: a web address, or a paper's name such as arXiv:2401.12345 or a DOI.
export function isLinkWord(word) {
  return /^[a-z][a-z0-9+.-]*:\/\/\S/i.test(word) || BARE_HOST.test(word) || findPaperLink(word) !== null;
}

// A paper's short name, for when it can't be looked up: arXiv:2401.12345, doi:10.1038/nature14539,
// or its bibcode.
export function shortRef(ref) {
  if (ref.kind === 'arxiv') return `arXiv:${ref.id}`;
  if (ref.kind === 'doi') return `doi:${ref.id}`;
  return ref.id;
}

// `title` with the paper named at `ref` (from findPaperLink) put as `citation`, or as its short
// name without one.
export function titleWithPaper(title, ref, citation = null) {
  return (title.slice(0, ref.start) + (citation || shortRef(ref)) + title.slice(ref.end)).replace(/\s+/g, ' ').trim();
}

// Who wrote a paper and when, as its citation starts: "Vaswani et al. 2017", "Hogg &
// Foreman-Mackey 2018", "Gould 2006".
export function byline({ authors = [], year = null }) {
  const who = authors.length > 2 ? `${authors[0]} et al.` : authors.join(' & ');
  return [who, year].filter(Boolean).join(' ');
}

// How a paper is named: "Vaswani et al. 2017, Attention Is All You Need", "Hogg & Foreman-Mackey
// 2018, ...", "Gould 2006, ...".
export function citation({ authors = [], year = null, title }) {
  const head = byline({ authors, year });
  return head ? `${head}, ${title}` : title;
}

const SUFFIX = /^(jr\.?|sr\.?|ii|iii|iv)$/i;
const PARTICLE = /^(van|von|der|den|de|del|della|di|da|du|dos|das|la|le|ten|ter)$/;
const GROUP = /\b(collaboration|consortium|team|group|survey)\b/i;

// The name to cite an author by: "Ashish Vaswani" -> "Vaswani", "Roeland P. van der Marel" or
// "van der Marel, R. P." -> "van der Marel", "Planck Collaboration" as it is.
export function surname(name) {
  name = name.replace(/\s+/g, ' ').trim();
  if (GROUP.test(name)) return name;
  if (name.includes(',')) return name.slice(0, name.indexOf(',')).trim();
  const words = name.split(' ');
  while (words.length > 1 && SUFFIX.test(words.at(-1))) words.pop();
  let first = words.length - 1;
  while (first > 0 && PARTICLE.test(words[first - 1])) first--;
  return words.slice(first).join(' ');
}

// Text from a feed or a record: tags (<i>, <sub>, MathML) taken out, entities read, spaces
// collapsed.
function plain(text) {
  return decodeEntities(String(text).replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

const paperTitle = (text) => plain(text).replace(/\.$/, '');

// The paper in an arXiv API answer (Atom), as { title, authors, year }, or null for none.
export function readArxivFeed(xml) {
  const entry = arxivEntries(xml)[0];
  return entry ? { title: entry.title, authors: entry.authors, year: entry.year } : null;
}

// Each paper in an arXiv API answer, as { title, authors, year, id, doi }: `id` its arXiv id
// without the version, `doi` the journal's DOI for it, if arXiv has one.
function arxivEntries(xml) {
  return [...String(xml).matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => arxivEntry(m[1])).filter(Boolean);
}

function arxivEntry(entry) {
  const tag = (name) => new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(entry)?.[1] ?? null;
  const title = tag('title');
  const address = plain(tag('id') ?? '');
  if (!title || /\/api\/errors/.test(address)) return null;
  const authors = [...entry.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map((m) => surname(plain(m[1])));
  const year = Number(tag('published')?.slice(0, 4)) || null;
  const id = /\/abs\/(.+?)(?:v\d+)?$/.exec(address)?.[1] ?? null;
  const doi = tag('arxiv:doi');
  return { title: paperTitle(title), authors, year, id, doi: doi ? plain(doi) : null };
}

// The paper in a CSL-JSON record, as doi.org gives one for a DOI (from Crossref, DataCite and
// others), or null for one without a title.
export function readCsl(csl) {
  const title = Array.isArray(csl?.title) ? csl.title[0] : csl?.title;
  if (!title) return null;
  const people = csl.author?.length ? csl.author : (csl.editor ?? []);
  const authors = people
    .map((p) => (p.family ? [p['non-dropping-particle'], p.family].filter(Boolean).join(' ') : p.literal ? surname(p.literal) : null))
    .filter(Boolean)
    .map((name) => plain(name));
  const dated = ['issued', 'published-print', 'published-online', 'published', 'created'].map((k) => csl[k]?.['date-parts']?.[0]?.[0]);
  const year = Number(dated.find(Boolean)) || null;
  return { title: paperTitle(title), authors, year };
}

// The paper in an ADS search answer, or null for none.
export function readAds(answer) {
  return adsDoc(answer?.response?.docs?.[0]);
}

function adsDoc(doc) {
  const title = Array.isArray(doc?.title) ? doc.title[0] : doc?.title;
  if (!title) return null;
  return { title: paperTitle(title), authors: (doc.author ?? []).map((name) => surname(plain(name))), year: Number(doc.year) || null };
}

// The arXiv id in an arXiv preprint's bibcode, or null for another kind.
export function arxivOfBibcode(bibcode) {
  const m = ARXIV_BIBCODE.exec(bibcode);
  return m ? `${m[1]}.${m[2]}` : null;
}

// The paper `ref` names (from paperRef or findPaperLink), as { title, authors, year, citation };
// a PaperError says why not. ADS needs an API token (`adsToken`), except for an arXiv preprint's
// bibcode, which arXiv is asked about. `fetch` is the one to use (tests give their own).
export async function lookupPaper(ref, { fetch = globalThis.fetch, adsToken = null, signal = AbortSignal.timeout(TIMEOUT_MS) } = {}) {
  const get = (url, headers, site) => ask(fetch, url, headers, site, signal);
  const found = (paper, missing) => {
    if (!paper) throw new PaperError(missing);
    return { ...paper, citation: citation(paper) };
  };

  if (ref.kind === 'arxiv') {
    const res = await get(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(ref.id)}`, { Accept: 'application/atom+xml' }, 'arXiv');
    if (!res.ok) throw new PaperError(`arXiv answered ${res.status}.`);
    return found(readArxivFeed(await res.text()), `arXiv has no paper ${ref.id}.`);
  }

  if (ref.kind === 'doi') {
    const res = await get(`https://doi.org/${encodeDoi(ref.id)}`, { Accept: 'application/vnd.citationstyles.csl+json' }, 'doi.org');
    if (res.status === 404) throw new PaperError(`doi.org doesn’t know the DOI ${ref.id}.`);
    if (!res.ok) throw new PaperError(`doi.org answered ${res.status}.`);
    const csl = /json/.test(res.headers.get('content-type') ?? '') ? await res.json().catch(() => null) : null;
    return found(readCsl(csl), `There are no details to read for the DOI ${ref.id}.`);
  }

  if (ref.kind === 'ads') {
    if (!adsToken) {
      const arxiv = arxivOfBibcode(ref.id);
      if (arxiv) return lookupPaper({ kind: 'arxiv', id: arxiv }, { fetch, signal });
      throw new PaperError('Looking up ADS links needs an ADS API token (ADS_API_TOKEN).');
    }
    const query = new URLSearchParams({ q: `bibcode:"${ref.id}"`, fl: 'title,author,year', rows: '1' });
    const res = await get(`https://api.adsabs.harvard.edu/v1/search/query?${query}`, { Authorization: `Bearer ${adsToken}` }, 'ADS');
    if (res.status === 401 || res.status === 403) throw new PaperError('ADS turned down the API token.');
    if (!res.ok) throw new PaperError(`ADS answered ${res.status}.`);
    return found(readAds(await res.json().catch(() => null)), `ADS has no paper ${ref.id}.`);
  }

  throw new PaperError('That isn’t a paper’s link.');
}

// `site`'s answer at `url`; a PaperError if it can't be reached.
async function ask(fetch, url, headers, site, signal) {
  try {
    return await fetch(url, { headers: { 'User-Agent': USER_AGENT, ...headers }, signal });
  } catch (err) {
    throw new PaperError(err?.name === 'TimeoutError' ? `${site} took too long to answer.` : `Couldn’t reach ${site}.`);
  }
}

// Searching for papers, for the search in the literature box.

const SEARCH_LIMIT = 8;
// Words the search sites leave out of what they index, so a search that needs one finds nothing.
const STOPWORDS = new Set(
  'a an and are as at be but by for if in into is it no not of on or such that the their then there these they this to was will with'.split(' '),
);
// The kinds of work on Crossref that are papers, not its datasets, reviews, figures and so on.
const CROSSREF_PAPERS = new Set(['journal-article', 'proceedings-article', 'posted-content', 'book-chapter', 'book', 'monograph', 'report', 'dissertation']);

const words = (text) =>
  String(text)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

// Papers matching `text` (words from a title, authors' names, a year), best first, at most
// `limit`: { source, papers, missing }. Each paper is { kind, id, url, title, authors, year,
// venue, byline, citation }; `source` names the sites that answered ("arXiv and Crossref"),
// `missing` lists those that didn't. With an ADS API token
// (`adsToken`) the search is on ADS, whose own syntax works too (author:"Hogg, D" year:2018).
// Without one it’s on arXiv and Crossref together, each paper once (as its arXiv preprint if it has one),
// ordered by how well its title and authors match. A PaperError says why there's nothing to show.
export async function searchPapers(text, { fetch = globalThis.fetch, adsToken = null, signal = AbortSignal.timeout(TIMEOUT_MS), limit = SEARCH_LIMIT } = {}) {
  const query = String(text).replace(/\s+/g, ' ').trim();
  if (!words(query).length) throw new PaperError('Type words from a paper’s title, or its authors’ names, to search for it.');
  if (adsToken) return { source: 'ADS', papers: (await searchAds(query, { fetch, adsToken, signal })).slice(0, limit), missing: [] };

  const sites = [
    ['arXiv', searchArxiv],
    ['Crossref', searchCrossref],
  ];
  const answers = await Promise.allSettled(sites.map(([, search]) => search(query, { fetch, signal })));
  for (const a of answers) if (a.status === 'rejected' && !(a.reason instanceof PaperError)) throw a.reason;
  if (answers.every((a) => a.status === 'rejected')) throw answers[0].reason;

  const ranked = answers.flatMap((a, site) =>
    a.status === 'fulfilled' ? a.value.map((paper, rank) => ({ paper, score: matchScore(paper, query), order: rank * sites.length + site })) : [],
  );
  ranked.sort((a, b) => b.score - a.score || a.order - b.order);
  // Where each paper kept is in `papers`, by its DOI and by its title and first author, to know
  // it again from the other site, when its arXiv preprint takes its place.
  const seen = new Map();
  const papers = [];
  for (const { paper } of ranked) {
    const keys = [paper.doi && `doi:${paper.doi.toLowerCase()}`, `${words(paper.title).join(' ')}|${words(paper.authors[0] ?? '').join(' ')}`].filter(Boolean);
    const twin = keys.map((key) => seen.get(key)).find((i) => i !== undefined);
    if (twin !== undefined && paper.kind === 'arxiv' && papers[twin].kind !== 'arxiv') papers[twin] = paper;
    const at = twin ?? (papers.length < limit ? papers.push(paper) - 1 : undefined);
    if (at !== undefined) keys.forEach((key) => seen.set(key, at));
  }
  const missing = sites.filter((_, i) => answers[i].status === 'rejected').map(([name]) => name);
  const answered = sites.map(([name]) => name).filter((name) => !missing.includes(name));
  return { source: answered.join(' and '), papers: papers.map(present), missing };
}

const present = ({ kind, id, url, title, authors, year, venue }) => ({
  kind,
  id,
  url,
  title,
  authors,
  year,
  venue: venue || null,
  byline: byline({ authors, year }),
  citation: citation({ authors, year, title }),
});

// How well a paper matches a search: 2 more for a title that is the words searched for, 1 more for
// a title with them together in it, and the share of the words (but those no site indexes) its
// title, authors and year have.
function matchScore(paper, query) {
  const all = words(query);
  const significant = all.filter((w) => !STOPWORDS.has(w));
  const wanted = significant.length ? significant : all;
  const titleWords = words(paper.title);
  const has = new Set([...titleWords, ...paper.authors.flatMap(words), ...(paper.year ? [String(paper.year)] : [])]);
  const title = ` ${titleWords.join(' ')} `;
  const phrase = ` ${all.join(' ')} `;
  const bonus = title === phrase ? 2 : all.length > 1 && title.includes(phrase) ? 1 : 0;
  return bonus + wanted.filter((w) => has.has(w)).length / wanted.length;
}

// arXiv's search for every word of `query` (but those it doesn't index), and for its "quoted
// phrases" as written. Its own ranking is loose, so more are asked for than shown, to rank here.
export function arxivQuery(query) {
  const terms = [];
  for (const [, phrase, word] of query.matchAll(/"([^"]*)"|([^\s"]+)/g)) {
    if (phrase !== undefined) {
      if (words(phrase).length) terms.push(`all:"${words(phrase).join(' ')}"`);
    } else {
      terms.push(...words(word).filter((w) => !STOPWORDS.has(w)).map((w) => `all:${w}`));
    }
  }
  return terms.length ? terms.join(' AND ') : `all:"${words(query).join(' ')}"`;
}

async function searchArxiv(query, { fetch, signal }) {
  const params = new URLSearchParams({ search_query: arxivQuery(query), max_results: '25', sortBy: 'relevance' });
  const res = await ask(fetch, `https://export.arxiv.org/api/query?${params}`, { Accept: 'application/atom+xml' }, 'arXiv', signal);
  if (!res.ok) throw new PaperError(`arXiv answered ${res.status}.`);
  return arxivEntries(await res.text())
    .filter((e) => e.id)
    .map((e) => ({ ...e, kind: 'arxiv', url: `https://arxiv.org/abs/${e.id}`, venue: 'arXiv' }));
}

async function searchCrossref(query, { fetch, signal }) {
  const params = new URLSearchParams({
    'query.bibliographic': query,
    rows: '15',
    select: 'DOI,title,author,editor,issued,published-print,published-online,container-title,type',
  });
  const res = await ask(fetch, `https://api.crossref.org/works?${params}`, { Accept: 'application/json' }, 'Crossref', signal);
  if (res.status === 429) throw new PaperError('Crossref is busy. Try again in a moment.');
  if (!res.ok) throw new PaperError(`Crossref answered ${res.status}.`);
  const items = (await res.json().catch(() => null))?.message?.items;
  if (!Array.isArray(items)) throw new PaperError('Crossref’s answer couldn’t be read.');
  return items.flatMap((item) => {
    // Not a paper, or one without authors: a dictionary's entry, a correction notice.
    const paper = CROSSREF_PAPERS.has(item.type) ? readCsl(item) : null;
    const ref = typeof item.DOI === 'string' ? doiRef(item.DOI) : null;
    if (!paper?.authors.length || !ref) return [];
    const venue = plain(item['container-title']?.[0] ?? '') || (item.type === 'posted-content' ? 'Preprint' : null);
    return [{ ...paper, kind: 'doi', id: ref.id, url: ref.url, doi: ref.id, venue }];
  });
}

async function searchAds(query, { fetch, adsToken, signal }) {
  const params = new URLSearchParams({ q: query, fl: 'title,author,year,bibcode,pub', rows: String(SEARCH_LIMIT), sort: 'score desc' });
  const res = await ask(fetch, `https://api.adsabs.harvard.edu/v1/search/query?${params}`, { Authorization: `Bearer ${adsToken}` }, 'ADS', signal);
  if (res.status === 401 || res.status === 403) throw new PaperError('ADS turned down the API token.');
  if (res.status === 400) throw new PaperError('ADS couldn’t read that search.');
  if (!res.ok) throw new PaperError(`ADS answered ${res.status}.`);
  const docs = (await res.json().catch(() => null))?.response?.docs;
  if (!Array.isArray(docs)) throw new PaperError('ADS’s answer couldn’t be read.');
  return docs.flatMap((doc) => {
    const paper = adsDoc(doc);
    const ref = typeof doc.bibcode === 'string' ? adsRef(doc.bibcode) : null;
    return paper && ref ? [present({ ...paper, ...ref, venue: doc.pub ? plain(doc.pub) : null })] : [];
  });
}
