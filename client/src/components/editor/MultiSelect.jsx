import { Extension } from '@tiptap/core';
import { keydownHandler } from '@tiptap/pm/keymap';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { canSplit } from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ySyncPluginKey } from '@tiptap/y-tiptap';

// Sublime Text's selection keys, for the notes: several selections at once, typed over together.
// The editor's own selection is the newest one (the "main" one); the rest are kept here, as
// `extras`, and drawn as decorations. Each is an { anchor, head } inside one block of text.
// `wholeWord` is set while Ctrl+D is matching a word it selected itself, rather than one
// selected by hand, which matches inside other words too.
const multi = new PluginKey('multiSelect');
const NONE = { extras: [], wholeWord: false };

const WORD = /[\p{L}\p{N}\p{M}_]/u;
const MARKS = { b: 'bold', i: 'italic', u: 'underline', e: 'code' };
const CLOSING = { ')': '(', ']': '[', '}': '{' };
const OPENING = { '(': ')', '[': ']', '{': '}' };

const extrasOf = (state) => multi.getState(state)?.extras ?? [];
const startOf = (r) => Math.min(r.anchor, r.head);
const endOf = (r) => Math.max(r.anchor, r.head);
const isEmpty = (r) => r.anchor === r.head;

// A block's text with one character per position, so an offset in it is a position in the block:
// a line break reads as a newline, and a formula or a link as a character nobody types.
const ATOM = '\ufffc';
const textOf = (block) => block.textBetween(0, block.content.size, '', (n) => (n.type.name === 'hardBreak' ? '\n' : ATOM));

// Every block of text in the document: its text and where that starts.
function blocksOf(doc) {
  const blocks = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    blocks.push({ text: textOf(node), start: pos + 1 });
    return false;
  });
  return blocks;
}

// Every line: a paragraph, or a part of one (or of a code block) between line breaks. A long
// line that wraps on screen is still one line.
function linesOf(doc) {
  return blocksOf(doc).flatMap(({ text, start }) => {
    let from = start;
    return text.split('\n').map((line) => {
      const at = { from, to: from + line.length };
      from = at.to + 1;
      return at;
    });
  });
}

const lineAt = (lines, pos) => lines.find((l) => l.from <= pos && pos <= l.to);

// All the selections, the main one last.
const rangesOf = (state) => [...extrasOf(state), { anchor: state.selection.anchor, head: state.selection.head }];

// Makes `ranges` the selections, the last of them the main one. Ones that overlap become one.
function select(tr, ranges, wholeWord = false) {
  const main = ranges.at(-1);
  const merged = [];
  for (const range of [...ranges].sort((a, b) => startOf(a) - startOf(b) || endOf(a) - endOf(b))) {
    const last = merged.at(-1);
    const touching = last && startOf(range) === endOf(last.range) && (isEmpty(range) || isEmpty(last.range));
    if (last && (startOf(range) < endOf(last.range) || touching)) {
      const from = startOf(last.range);
      const to = Math.max(endOf(last.range), endOf(range));
      const backward = (isEmpty(last.range) ? range : last.range).head < (isEmpty(last.range) ? range : last.range).anchor;
      last.range = backward ? { anchor: to, head: from } : { anchor: from, head: to };
      last.main ||= range === main;
    } else {
      merged.push({ range, main: range === main });
    }
  }
  const { range } = merged.find((m) => m.main);
  tr.setSelection(TextSelection.create(tr.doc, range.anchor, range.head));
  return tr.setMeta(multi, { extras: merged.filter((m) => !m.main).map((m) => m.range), wholeWord });
}

// Changes the text at every selection in one step, so one undo takes it all back, and leaves a
// cursor after each. `change(tr, from, to, i)` runs from the last selection to the first, so the
// positions of those still to come hold.
function edit(view, change) {
  const { tr } = view.state;
  const ranges = rangesOf(view.state);
  const order = ranges.map((_, i) => i).sort((a, b) => startOf(ranges[a]) - startOf(ranges[b]));
  for (let n = order.length - 1; n >= 0; n--) change(tr, startOf(ranges[order[n]]), endOf(ranges[order[n]]), n);
  const cursors = ranges.map((r) => tr.mapping.map(endOf(r), 1)).map((pos) => ({ anchor: pos, head: pos }));
  view.dispatch(select(tr, cursors).scrollIntoView());
  return true;
}

// `text` in place of a selection. Only code holds newlines; elsewhere they become spaces.
function put(tr, from, to, text) {
  const fits = tr.doc.resolve(from).parent.type.spec.code ? text : text.replace(/\s*\n\s*/g, ' ');
  if (fits) tr.insertText(fits, from, to);
  else if (from < to) tr.delete(from, to);
}

// Where a cursor at `pos` goes, one character or `word` back (-1) or on (1), within its block.
function step(doc, pos, dir, word) {
  const $pos = doc.resolve(pos);
  const text = textOf($pos.parent);
  const at = $pos.parentOffset;
  const rest = dir < 0 ? text.slice(0, at) : text.slice(at);
  let size;
  if (word) {
    const found = rest.match(dir < 0 ? /([\p{L}\p{N}\p{M}_]+|[^\p{L}\p{N}\p{M}_\s]+)?\s*$/u : /^\s*([\p{L}\p{N}\p{M}_]+|[^\p{L}\p{N}\p{M}_\s]+)?/u);
    size = found[0].length;
  } else {
    // A whole character as it's read: an emoji or an accented letter can take several places.
    const characters = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(rest)];
    size = characters.at(dir < 0 ? -1 : 0)?.segment.length ?? 0;
  }
  return pos + dir * size;
}

function wordAt(doc, pos) {
  const $pos = doc.resolve(pos);
  const text = textOf($pos.parent);
  let from = $pos.parentOffset;
  let to = from;
  while (from > 0 && WORD.test(text[from - 1])) from--;
  while (to < text.length && WORD.test(text[to])) to++;
  return { anchor: $pos.start() + from, head: $pos.start() + to };
}

// Everywhere the main selection's text appears, in order; null if it isn't text in one block.
function matches(state, wholeWord) {
  const { $from, $to, from, to } = state.selection;
  if (from === to || !$from.sameParent($to) || !$from.parent.isTextblock) return null;
  const needle = textOf($from.parent).slice($from.parentOffset, $to.parentOffset);
  if (needle.includes(ATOM)) return null;
  const found = [];
  for (const { text, start } of blocksOf(state.doc)) {
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
      const end = at + needle.length;
      if (wholeWord && (WORD.test(text[at - 1] ?? '') || WORD.test(text[end] ?? ''))) continue;
      found.push({ anchor: start + at, head: start + end });
    }
  }
  return found;
}

const inText = (state) => state.selection instanceof TextSelection;

// Ctrl+D: the word at each cursor, then the next place the selected text appears, going back to
// the top after the last.
function selectNext(state, dispatch) {
  if (!inText(state)) return true;
  const ranges = rangesOf(state);
  if (ranges.some(isEmpty)) {
    dispatch(select(state.tr, ranges.map((r) => (isEmpty(r) ? wordAt(state.doc, r.head) : r)), true));
    return true;
  }
  const { wholeWord } = multi.getState(state);
  const free = matches(state, wholeWord)?.filter((m) => !ranges.some((r) => startOf(r) < m.head && m.anchor < endOf(r)));
  if (!free?.length) return true;
  const next = free.find((m) => m.anchor >= state.selection.to) ?? free[0];
  dispatch(select(state.tr, [...ranges, next], wholeWord).scrollIntoView());
  return true;
}

// Alt+F3: everywhere the selected text, or the word at the cursor, appears.
function selectEvery(state, dispatch) {
  if (!inText(state)) return true;
  let { wholeWord } = multi.getState(state);
  let from = state;
  if (state.selection.empty) {
    const word = wordAt(state.doc, state.selection.head);
    if (isEmpty(word)) return true;
    wholeWord = true;
    from = state.apply(select(state.tr, [word], true));
  }
  const all = matches(from, wholeWord);
  if (!all?.length) return true;
  // The one it started from stays the main one, so the page doesn't move.
  const main = all.find((m) => m.anchor === from.selection.from) ?? all[0];
  dispatch(select(state.tr, [...all.filter((m) => m !== main), main], wholeWord));
  return true;
}

// Ctrl+L: the whole line; again, the next line too.
function selectLine(state, dispatch) {
  if (!inText(state)) return true;
  const lines = linesOf(state.doc);
  const ranges = rangesOf(state);
  const whole = ranges.map((r) => {
    const first = lineAt(lines, startOf(r));
    const last = lineAt(lines, endOf(r));
    return first && last ? { anchor: first.from, head: last.to } : r;
  });
  if (whole.length === 1 && whole[0].anchor === startOf(ranges[0]) && whole[0].head === endOf(ranges[0])) {
    const next = lines.find((l) => l.from > whole[0].head);
    if (next) whole[0].head = next.to;
  }
  dispatch(select(state.tr, whole));
  return true;
}

// Ctrl+Shift+L: a selection over several lines becomes one on each.
function splitIntoLines(state, dispatch) {
  const lines = linesOf(state.doc);
  const split = rangesOf(state).flatMap((r) =>
    lines
      .filter((l) => l.from <= endOf(r) && l.to >= startOf(r))
      .map((l) => ({ anchor: Math.max(l.from, startOf(r)), head: Math.min(l.to, endOf(r)) })),
  );
  if (split.length) dispatch(select(state.tr, split));
  return true;
}

// Ctrl+Alt+↑/↓: another cursor on the line above the first or below the last, as many characters
// in (or at the end of a shorter line).
const addCursor = (dir) => (state, dispatch) => {
  if (!inText(state)) return true;
  const lines = linesOf(state.doc);
  const ranges = rangesOf(state);
  const heads = ranges.map((r) => r.head);
  const edge = lines.indexOf(lineAt(lines, dir < 0 ? Math.min(...heads) : Math.max(...heads)));
  const line = lines[edge + dir];
  if (edge < 0 || !line) return true;
  const column = Math.max(...heads.map((h) => h - (lineAt(lines, h)?.from ?? h)));
  const pos = Math.min(line.from + column, line.to);
  dispatch(select(state.tr, [...ranges, { anchor: pos, head: pos }]).scrollIntoView());
  return true;
};

// The text between the brackets around a selection, or with the brackets if that's what is
// selected already.
function inBrackets(doc, range) {
  const $from = doc.resolve(startOf(range));
  if (!$from.sameParent(doc.resolve(endOf(range)))) return range;
  const text = textOf($from.parent);
  const from = $from.parentOffset;
  const to = endOf(range) - $from.start();
  const closed = [];
  for (let open = from - 1; open >= 0; open--) {
    if (CLOSING[text[open]]) closed.push(CLOSING[text[open]]);
    else if (OPENING[text[open]]) {
      if (closed.at(-1) === text[open]) {
        closed.pop();
        continue;
      }
      let depth = 0;
      for (let end = open + 1; end < text.length; end++) {
        if (text[end] === text[open]) depth++;
        else if (text[end] === OPENING[text[open]] && depth-- === 0) {
          if (end < to) break;
          const exact = from === open + 1 && to === end && from !== to;
          return { anchor: $from.start() + open + (exact ? 0 : 1), head: $from.start() + end + (exact ? 1 : 0) };
        }
      }
    }
  }
  return range;
}

function selectBrackets(state, dispatch) {
  if (inText(state)) dispatch(select(state.tr, rangesOf(state).map((r) => inBrackets(state.doc, r))));
  return true;
}

const selectKeys = keydownHandler({
  'Mod-d': selectNext,
  'Alt-F3': selectEvery,
  'Ctrl-Meta-g': selectEvery,
  'Mod-l': selectLine,
  'Mod-Shift-l': splitIntoLines,
  'Mod-Shift-m': selectBrackets,
  // Sublime's keys on Windows, and on Linux, where the desktop may take the first pair.
  'Ctrl-Alt-ArrowUp': addCursor(-1),
  'Ctrl-Alt-ArrowDown': addCursor(1),
  'Shift-Alt-ArrowUp': addCursor(-1),
  'Shift-Alt-ArrowDown': addCursor(1),
});

// Bold and the like on every selection: off if all of them have it, else on.
function toggleMark(view, name) {
  const { state } = view;
  const type = state.schema.marks[name];
  const ranges = rangesOf(state).filter((r) => !isEmpty(r));
  if (!type || !ranges.length) return true;
  const on = ranges.every((r) => state.doc.rangeHasMark(startOf(r), endOf(r), type));
  const { tr } = state;
  for (const r of ranges) {
    if (on) tr.removeMark(startOf(r), endOf(r), type);
    else tr.addMark(startOf(r), endOf(r), type.create());
  }
  view.dispatch(select(tr, rangesOf(state), multi.getState(state).wholeWord));
  return true;
}

// Enter at every selection: a new line in code, else a new paragraph or list item.
const breakLine = (view) =>
  edit(view, (tr, from, to) => {
    if (tr.doc.resolve(from).parent.type.spec.code) return tr.insertText('\n', from, to);
    if (from < to) tr.delete(from, to);
    const depth = tr.doc.resolve(from).node(-1).type.name === 'listItem' ? 2 : 1;
    if (canSplit(tr.doc, from, depth)) tr.split(from, depth);
    return tr;
  });

// The keys that act on every selection while there are several.
function editKeys(view, event) {
  const { state } = view;
  const { key, shiftKey } = event;
  const mod = event.ctrlKey || event.metaKey;
  const word = event.ctrlKey || event.altKey;
  if (key === 'Escape') {
    // Only this: not focus mode's Esc too.
    event.stopPropagation();
    view.dispatch(state.tr.setMeta(multi, NONE));
    return true;
  }
  if (key === 'Backspace' || key === 'Delete') {
    const dir = key === 'Backspace' ? -1 : 1;
    return edit(view, (tr, from, to) => {
      if (from < to) return tr.delete(from, to);
      const other = step(tr.doc, from, dir, word);
      return other === from ? tr : tr.delete(Math.min(from, other), Math.max(from, other));
    });
  }
  if (key === 'Enter' && !mod) return breakLine(view);
  if (mod && !shiftKey && !event.altKey && MARKS[key]) return toggleMark(view, MARKS[key]);

  let move;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const dir = key === 'ArrowLeft' ? -1 : 1;
    move = (r) => {
      if (!shiftKey && !word && !isEmpty(r)) return dir < 0 ? startOf(r) : endOf(r);
      return step(state.doc, r.head, dir, word);
    };
  } else if ((key === 'Home' || key === 'End') && !mod) {
    const lines = linesOf(state.doc);
    move = (r) => lineAt(lines, r.head)?.[key === 'Home' ? 'from' : 'to'] ?? r.head;
  }
  if (!move) return false;
  const moved = rangesOf(state).map((r) => {
    const head = move(r);
    return { anchor: shiftKey ? r.anchor : head, head };
  });
  view.dispatch(select(state.tr, moved).scrollIntoView());
  return true;
}

// Ctrl+C and Ctrl+X take the text of every selection, a line each, in the notes' order.
function copy(view, event) {
  const { state } = view;
  if (!extrasOf(state).length || !event.clipboardData) return false;
  const texts = rangesOf(state)
    .filter((r) => !isEmpty(r))
    .sort((a, b) => startOf(a) - startOf(b))
    .map((r) => state.doc.textBetween(startOf(r), endOf(r), '\n'));
  event.preventDefault();
  if (!texts.length) return true;
  event.clipboardData.clearData();
  event.clipboardData.setData('text/plain', texts.join('\n'));
  if (event.type === 'cut' && view.editable) edit(view, (tr, from, to) => put(tr, from, to, ''));
  return true;
}

function drawExtras(state) {
  const extras = extrasOf(state);
  if (!extras.length) return null;
  return DecorationSet.create(
    state.doc,
    extras.flatMap((r) => {
      const cursor = Decoration.widget(
        r.head,
        () => {
          const el = document.createElement('span');
          el.className = 'extra-cursor';
          return el;
        },
        { key: 'extra-cursor', side: -1 },
      );
      return isEmpty(r) ? [cursor] : [Decoration.inline(startOf(r), endOf(r), { class: 'extra-selection' }), cursor];
    }),
  );
}

export const MultiSelect = Extension.create({
  name: 'multiSelect',
  // Its keys, typing and pasting come before every other extension's.
  priority: 1000,

  addProseMirrorPlugins() {
    const drop = (view) => {
      if (extrasOf(view.state).length) view.dispatch(view.state.tr.setMeta(multi, NONE));
      return false;
    };
    return [
      new Plugin({
        key: multi,
        state: {
          init: () => NONE,
          apply: (tr, value) => {
            const set = tr.getMeta(multi);
            if (set) return set;
            // A change from another device, or an undo, writes the whole document anew, so
            // there's no telling where the other selections went.
            if (tr.selectionSet || (tr.docChanged && tr.getMeta(ySyncPluginKey))) return NONE;
            if (!tr.docChanged || !value.extras.length) return value;
            const extras = value.extras.map((r) => ({ anchor: tr.mapping.map(r.anchor), head: tr.mapping.map(r.head) }));
            return { ...value, extras };
          },
        },
        props: {
          decorations: drawExtras,
          handleKeyDown: (view, event) => {
            if (event.isComposing) return false;
            if (selectKeys(view, event)) return true;
            return view.editable && extrasOf(view.state).length > 0 && editKeys(view, event);
          },
          handlePaste: (view, event) => {
            const text = event.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n');
            const count = extrasOf(view.state).length + 1;
            if (count === 1 || !text) return false;
            // As many lines as selections go one to each.
            const lines = text.replace(/\n$/, '').split('\n');
            return edit(view, (tr, from, to, i) => put(tr, from, to, lines.length === count ? lines[i] : text));
          },
          handleDOMEvents: {
            beforeinput: (view, event) => {
              if (event.inputType !== 'insertText' || !event.data || !view.editable || !extrasOf(view.state).length) return false;
              event.preventDefault();
              return edit(view, (tr, from, to) => put(tr, from, to, event.data));
            },
            copy,
            cut: copy,
            mousedown: drop,
            // An input method writes into the page itself, at the one real cursor.
            compositionstart: drop,
          },
        },
      }),
    ];
  },
});
