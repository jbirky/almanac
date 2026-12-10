import { common, createLowlight } from 'lowlight';
import hljs from 'highlight.js/lib/core';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import fortran from 'highlight.js/lib/languages/fortran';
import julia from 'highlight.js/lib/languages/julia';
import latex from 'highlight.js/lib/languages/latex';
import matlab from 'highlight.js/lib/languages/matlab';

// Code blocks' languages: highlight.js's common ones and a few more for research and servers. A
// code block keeps its language in its `language` attribute, as TipTap's code block does; one
// with none, or one these don't know, is plain text. Imported on its own (@almanac/shared/code),
// so the server never loads the grammars.
const GRAMMARS = { ...common, dockerfile, fortran, julia, latex, matlab };

const lowlight = createLowlight(GRAMMARS);

// Names highlight.js gives less plainly.
const NAMES = { ini: 'TOML, INI', matlab: 'MATLAB', php: 'PHP', 'php-template': 'PHP template', 'python-repl': 'Python REPL', shell: 'Shell session', xml: 'HTML, XML' };

// Each language, as { id, name }, by name, for a picker. Plain text is left out: it's a block with
// no language.
export const LANGUAGES = Object.entries(GRAMMARS)
  .filter(([id]) => id !== 'plaintext')
  .map(([id, grammar]) => ({ id, name: NAMES[id] ?? grammar(hljs).name ?? id }))
  .sort((a, b) => a.name.localeCompare(b.name));

// Every name a language goes by, lowercased, to its id: its own, highlight.js's aliases ("py",
// "js", "sh"), a few more, and the modes VS Code puts on code copied from it.
const IDS = new Map();
for (const [id, grammar] of Object.entries(GRAMMARS)) {
  IDS.set(id, id);
  for (const alias of grammar(hljs).aliases ?? []) if (!IDS.has(alias.toLowerCase())) IDS.set(alias.toLowerCase(), id);
}
for (const [mode, id] of Object.entries({ jl: 'julia', tex: 'latex', html: 'xml', javascriptreact: 'javascript', typescriptreact: 'typescript', shellscript: 'bash', jsonc: 'json' })) {
  IDS.set(mode, id);
}

// The id of the language `name` names, or null for plain text or one we don't know.
export function languageOf(name) {
  if (typeof name !== 'string') return null;
  const id = IDS.get(name.trim().toLowerCase()) ?? null;
  return id === 'plaintext' ? null : id;
}

const plain = (value) => ({ type: 'root', children: [{ type: 'text', value }], data: { language: undefined, relevance: 0 } });

// Lowlight for TipTap's code block, which takes a language by any of its names. Where TipTap
// would guess a block's language, we leave it as plain text: a guess at a few lines is often
// wrong, and a block of notes in a monospaced font isn't code.
export const editorLowlight = {
  ...lowlight,
  registered: (name) => languageOf(name) !== null,
  highlight: (name, value, options) => {
    const id = languageOf(name);
    return id ? lowlight.highlight(id, value, options) : plain(value);
  },
  highlightAuto: plain,
};

// The colors of code, by the token highlight.js finds, as the names of the label palette
// (styles.css's --blue and the rest, the TUI's theme.label), which read on the page in both modes,
// or "muted". styles.css colors the web's code blocks to match. A token not here is in the color
// of what it's in, or the text's.
const TOKENS = {
  comment: 'muted',
  quote: 'muted',
  keyword: 'purple',
  'selector-tag': 'purple',
  doctag: 'purple',
  string: 'green',
  addition: 'green',
  regexp: 'teal',
  symbol: 'teal',
  bullet: 'teal',
  link: 'teal',
  built_in: 'teal',
  number: 'orange',
  literal: 'orange',
  attr: 'orange',
  attribute: 'orange',
  property: 'orange',
  'selector-attr': 'orange',
  'selector-class': 'orange',
  'selector-pseudo': 'orange',
  title: 'blue',
  'title.function': 'blue',
  'selector-id': 'blue',
  section: 'blue',
  'title.class': 'yellow',
  'title.class.inherited': 'yellow',
  type: 'yellow',
  name: 'red',
  variable: 'red',
  'template-variable': 'red',
  'variable.language': 'purple',
  deletion: 'red',
  meta: 'pink',
  'meta keyword': 'pink',
  'meta string': 'green',
  // What's worked out inside a string, as `${x}` and f"{x}": in the text's color.
  subst: null,
};

const colorOf = (scope) => (scope && Object.hasOwn(TOKENS, scope) ? TOKENS[scope] : undefined);

// A token's look from its highlight.js classes, outermost first ("hljs-title", "function_"):
// { color, italic, bold }, `color` a palette name or "muted", or missing for the text's own.
// Inner tokens win, and a token without a color of its own takes the one it's in.
export function tokenStyle(classes) {
  const style = {};
  let scope = null;
  for (const cls of classes) {
    if (cls.startsWith('hljs-')) {
      const name = cls.slice(5);
      // Inside a meta (a decorator, a preprocessor line), its keywords and strings.
      scope = scope === 'meta' && (name === 'keyword' || name === 'string') ? `meta ${name}` : name;
    } else if (scope) {
      // A sub-scope: "title" then "function_" is title.function.
      scope = `${scope}.${cls.replace(/_+$/, '')}`;
    }
    if (scope === 'comment' || scope === 'quote' || scope === 'emphasis') style.italic = true;
    if (scope === 'strong' || scope === 'section') style.bold = true;
    const color = colorOf(scope) ?? colorOf(scope?.split('.')[0]);
    if (color) style.color = color;
    else if (color === null) delete style.color;
  }
  return style;
}

// A block's text as the runs highlight.js finds in it: [{ text, classes }], all of the text, in
// order. Plain text for no language or one we don't know. The last few are kept, for a terminal
// that redraws the same blocks as each key is typed.
const recent = new Map();
export function highlightCode(text, language) {
  const id = languageOf(language);
  if (!id || !text) return [{ text, classes: [] }];
  const key = `${id}\n${text}`;
  let runs = recent.get(key);
  if (runs) {
    recent.delete(key);
  } else {
    runs = flatten(lowlight.highlight(id, text).children, []);
    if (recent.size >= 64) recent.delete(recent.keys().next().value);
  }
  recent.set(key, runs);
  return runs;
}

function flatten(nodes, classes, out = []) {
  for (const node of nodes) {
    if (node.type === 'text') {
      const last = out.at(-1);
      if (last && last.classes === classes) last.text += node.value;
      else out.push({ text: node.value, classes });
    } else if (node.children) {
      flatten(node.children, [...classes, ...(node.properties?.className ?? [])], out);
    }
  }
  return out;
}
