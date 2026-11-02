// A figure's page as its frame shows it (components/editor/Figure.jsx). The frame is sandboxed
// with scripts and nothing else: its page has an origin of its own, so it can't read the app's
// database or storage or send anything to the server as the app. It talks to the app only by
// messages, which carry the theme in and the page's height out.

// The key a figure's messages carry, to tell them from others a page might send.
export const FIGURE_MESSAGE = 'almanacFigure';

// What the frame allows its page: scripts, opening links in a new tab (as the page itself would,
// outside the sandbox), and saving files it offers. Not allow-same-origin, ever.
export const FRAME_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads';

export const MIN_HEIGHT = 40;
export const MAX_HEIGHT = 12000;

// `html` with a script put first in its <head> that marks the page light or dark the way Claude's
// artifacts read it (data-theme on <html>), follows the app's theme as it changes, and reports
// the page's height whenever it changes, so the frame fits it with no scrollbar. Its requests
// carry no referrer, so the sites it loads from don't learn the server's address.
export function frameDoc(html, { dark }) {
  const theme = dark ? 'dark' : 'light';
  const head = `<meta name="referrer" content="no-referrer"><script>(() => {
  const root = document.documentElement;
  root.dataset.theme = ${JSON.stringify(theme)};
  let last = -1;
  const post = () => {
    const height = Math.ceil(root.getBoundingClientRect().height);
    if (height === last) return;
    last = height;
    parent.postMessage({ ${FIGURE_MESSAGE}: 'height', height }, '*');
  };
  new ResizeObserver(post).observe(root);
  addEventListener('load', post);
  // The theme, sent when it changes and once the frame has loaded, when the app also asks for
  // the height again: what was sent before it listened is lost.
  addEventListener('message', (event) => {
    const data = event.source === parent ? event.data : null;
    if (!data || data.${FIGURE_MESSAGE} !== 'theme') return;
    if (data.theme === 'light' || data.theme === 'dark') root.dataset.theme = data.theme;
    last = -1;
    post();
  });
})();</script>`;
  // After <head>, or <html>, or the doctype, so the page keeps its standards mode.
  for (const tag of [/<head\b[^>]*>/i, /<html\b[^>]*>/i, /<!doctype\b[^>]*>/i]) {
    const match = html.match(tag);
    if (match) {
      const at = match.index + match[0].length;
      return html.slice(0, at) + head + html.slice(at);
    }
  }
  return head + html;
}

// Keeps a figure's height from what its page reports: within bounds, and held where it is once
// the page keeps growing by the same step each time the frame grows to fit it. That's a page
// sized to its frame plus a little (min-height: 100vh and a margin), which would grow forever;
// held, it scrolls in its frame instead. Returns a function from a reported height to the
// frame's.
export function heightKeeper({ steps = 15 } = {}) {
  let current = null;
  let step = null;
  let same = 0;
  let held = false;
  return (reported) => {
    if (!Number.isFinite(reported)) return current;
    if (held) return current;
    const next = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(reported)));
    if (current !== null && next > current) {
      const grew = next - current;
      same = grew === step ? same + 1 : 0;
      step = grew;
      if (same >= steps) {
        held = true;
        return current;
      }
    } else {
      step = null;
      same = 0;
    }
    current = next;
    return current;
  };
}
