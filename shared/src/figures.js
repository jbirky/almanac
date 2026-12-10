// Figures in notes: an HTML page, such as an interactive chart saved from a Claude artifact,
// shown in place in a sandboxed frame. The page is a file (the files table, type text/html) that a
// body's figure node names by id, as an image node names its image. These helpers are plain text
// work, shared by the web app and the terminal.

// The editor's name for a figure block.
export const FIGURE_NODE = 'figure';
export const FIGURE_TYPE = 'text/html';
// A figure's page, its scripts included, as an image's limit.
export const MAX_FIGURE_BYTES = 5 * 1024 * 1024;

// Whether a file is a page to put in a note as a figure.
export const isFigureFile = (name, type) => type === FIGURE_TYPE || /\.html?$/i.test(name ?? '');

// A figure's name: its page's <title>, else its file name without the extension.
export function figureTitle(html, fileName = '') {
  const match = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  const title = match ? decodeEntities(match[1]).replace(/\s+/g, ' ').trim() : '';
  return title || fileName.replace(/\.[^.]+$/, '').trim();
}

// Comments and script elements, in the order a browser reads them: a script ends at the first
// </script after it, so a <script src> written in another script's text, or in a comment, is
// left alone.
const SCRIPTS = /<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const CLASSIC = /^((text|application)\/(x-)?(java|ecma)script)?$/i;

// The attribute a script written into a page keeps its address in, so the page's source can show
// it linked again for editing (linkScripts) and have it written back in on saving.
const FROM = 'data-almanac-src';

// `html` with the scripts it loads from the web (from a CDN, as artifacts load D3) written into
// it, so the figure shows offline and on every device. `fetchText(url)` gets a script's text.
// Only classic scripts are: a module's imports would be read against the wrong address. Scripts
// that can't be fetched, or would take the page over MAX_FIGURE_BYTES, stay linked; returns
// { html, linked }, `linked` being their addresses. Each script written in keeps its address in
// a data-almanac-src attribute, which the page doesn't see.
export async function inlineScripts(html, fetchText) {
  const found = [];
  for (const match of html.matchAll(SCRIPTS)) {
    const [whole, attrs, body] = match;
    if (attrs === undefined || body.trim()) continue;
    const src = attribute(attrs, 'src');
    const type = (attribute(attrs, 'type') ?? '').trim();
    const url = src && webUrl(decodeEntities(src));
    if (!url || !CLASSIC.test(type)) continue;
    found.push({ at: match.index, whole, attrs, url });
  }
  const fetched = await Promise.all(
    found.map(async (s) => {
      try {
        return await fetchText(s.url);
      } catch {
        return null;
      }
    }),
  );
  const linked = [];
  let size = byteLength(html);
  let out = '';
  let last = 0;
  found.forEach((s, i) => {
    const text = fetched[i];
    const tag = text === null ? null : `<script${keepAttributes(s.attrs)} ${FROM}="${escapeAttribute(s.url)}">${escapeScript(text)}</script>`;
    const grows = tag === null ? 0 : byteLength(tag) - byteLength(s.whole);
    if (tag === null || size + grows > MAX_FIGURE_BYTES) {
      linked.push(s.url);
      return;
    }
    size += grows;
    out += html.slice(last, s.at) + tag;
    last = s.at + s.whole.length;
  });
  return { html: out + html.slice(last), linked };
}

// A figure's page as its source, to edit: each script inlineScripts wrote in from the web linked
// again (<script src="https://...">), so the source shows the page rather than the libraries it
// uses. Returns { html, scripts }, `scripts` mapping each address to the text that was written
// in, for writeScriptsBack to put back without fetching it again. Pages put in before scripts
// kept their addresses show them written in.
export function linkScripts(html) {
  const scripts = new Map();
  const out = html.replace(SCRIPTS, (whole, attrs, body) => {
    const from = attrs === undefined ? null : attribute(attrs, FROM);
    const url = from && webUrl(decodeEntities(from));
    if (!url) return whole;
    scripts.set(url, body);
    return `<script src="${escapeAttribute(url)}"${keepAttributes(attrs)}></script>`;
  });
  return { html: out, scripts };
}

// An edited page's source (from linkScripts) ready to keep, as inlineScripts makes a new one:
// the scripts it loads from the web written in, those it had already from `scripts`, and the
// rest (an address changed or added) fetched by `fetchText`. Returns { html, linked }.
export function writeScriptsBack(html, scripts, fetchText) {
  return inlineScripts(html, (url) => (scripts.has(url) ? scripts.get(url) : fetchText(url)));
}

// The hosts of addresses, each once, for saying which scripts stayed linked.
export const hostsOf = (urls) => [...new Set(urls.map((url) => new URL(url).host))];

// A script's other attributes once its text is written in (no src, and nothing about fetching it),
// or when it's linked again (not where it came from). defer and async mean nothing to a script
// written in, which runs where it stands; a library from a CDN doesn't mind.
const DROPPED = new Set(['src', 'integrity', 'crossorigin', 'referrerpolicy', 'defer', 'async', 'fetchpriority', FROM]);
function keepAttributes(attrs) {
  let out = '';
  for (const [whole, name] of attrs.matchAll(/\s*([^\s"'>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g)) {
    if (!DROPPED.has(name.toLowerCase())) out += ` ${whole.trim()}`;
  }
  return out;
}

const escapeAttribute = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

// A script's text, made safe to sit between <script> and </script>: "</script" in it (in a
// string, say) would end the element early. "<\/script" means the same in a string or a regex.
const escapeScript = (text) => text.replace(/<\/(script)/gi, '<\\/$1');

function attribute(attrs, name) {
  const match = attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'));
  return match ? (match[1] ?? match[2] ?? match[3]) : null;
}

function webUrl(text) {
  try {
    const url = new URL(text.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

const byteLength = (text) => new TextEncoder().encode(text).length;

const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
function decodeEntities(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, code) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole;
    const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
  });
}
