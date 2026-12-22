// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import { MultiSelect } from './MultiSelect.jsx';

const cleanups = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()();
});

function open(content, at) {
  const host = document.createElement('div');
  document.body.append(host);
  const doc = new Y.Doc();
  const editor = new Editor({
    element: host,
    extensions: [StarterKit.configure({ undoRedo: false, trailingNode: false }), Collaboration.configure({ document: doc }), MultiSelect],
  });
  // jsdom lays nothing out.
  editor.view.scrollToSelection = () => {};
  editor.view.posAtCoords = () => null;
  editor.commands.setContent(content);
  // Undo stops at the content, rather than taking it back with what's typed right after.
  yUndoPluginKey.getState(editor.state).undoManager.stopCapturing();
  editor.commands.setTextSelection(at);
  cleanups.push(() => {
    editor.destroy();
    host.remove();
  });
  return editor;
}

const CODES = { F3: 114, ArrowUp: 38, ArrowDown: 40, Enter: 13, Backspace: 8 };

// A key such as "Ctrl-Shift-l" pressed in the editor; whether the editor took it.
function press(editor, keys) {
  const parts = keys.split('-');
  const name = parts.pop();
  const shiftKey = parts.includes('Shift');
  const event = new KeyboardEvent('keydown', {
    key: shiftKey && name.length === 1 ? name.toUpperCase() : name,
    keyCode: CODES[name] ?? name.toUpperCase().charCodeAt(0),
    ctrlKey: parts.includes('Ctrl'),
    altKey: parts.includes('Alt'),
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  editor.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
}

const type = (editor, data) =>
  editor.view.dom.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data, bubbles: true, cancelable: true }));

function clipboard(editor, kind, text = '') {
  const data = { 'text/plain': text };
  const event = new Event(kind, { bubbles: true, cancelable: true });
  event.clipboardData = { getData: (t) => data[t] ?? '', setData: (t, v) => (data[t] = v), clearData: () => {}, files: [], items: [], types: ['text/plain'] };
  editor.view.dom.dispatchEvent(event);
  return data['text/plain'];
}

const text = (editor) => editor.state.doc.textBetween(0, editor.state.doc.content.size, '|', '/');
const drawn = (editor) => editor.view.dom.querySelectorAll('.extra-cursor').length;
const selected = (editor) => {
  const { from, to } = editor.state.selection;
  return editor.state.doc.textBetween(from, to, '|');
};

describe('selecting as in Sublime Text', () => {
  it('Ctrl+D takes the word, then the next whole words, around to the top', () => {
    const editor = open('<p>star a</p><p>star starspot star</p>', 9);
    expect(press(editor, 'Ctrl-d')).toBe(true);
    expect(selected(editor)).toBe('star');
    press(editor, 'Ctrl-d');
    press(editor, 'Ctrl-d');
    press(editor, 'Ctrl-d');
    expect(drawn(editor)).toBe(2);
    type(editor, 'su');
    type(editor, 'n');
    expect(text(editor)).toBe('sun a|sun starspot sun');
    editor.commands.undo();
    expect(text(editor)).toBe('star a|star starspot star');
    expect(drawn(editor)).toBe(0);
  });

  it('Ctrl+D on text selected by hand matches inside words', () => {
    const editor = open('<p>star starspot</p>', { from: 1, to: 5 });
    press(editor, 'Ctrl-d');
    type(editor, 'sun');
    expect(text(editor)).toBe('sun sunspot');
  });

  it('Alt+F3 takes them all, and Ctrl+B makes them bold', () => {
    const editor = open('<p>ab cd ab</p><p>ab</p>', 2);
    press(editor, 'Alt-F3');
    expect(drawn(editor)).toBe(2);
    press(editor, 'Ctrl-b');
    expect(editor.getHTML()).toBe('<p><strong>ab</strong> cd <strong>ab</strong></p><p><strong>ab</strong></p>');
    press(editor, 'Ctrl-b');
    expect(editor.getHTML()).toBe('<p>ab cd ab</p><p>ab</p>');
  });

  it('Ctrl+L takes the line, then the next', () => {
    const editor = open('<p>one<br>two</p><p>three</p>', 6);
    press(editor, 'Ctrl-l');
    expect(selected(editor)).toBe('two');
    press(editor, 'Ctrl-l');
    expect(selected(editor)).toBe('two|three');
  });

  it('Ctrl+Shift+L puts a selection on each line', () => {
    const editor = open('<p>one</p><p>two</p><p>three</p>', { from: 1, to: 16 });
    press(editor, 'Ctrl-Shift-l');
    expect(drawn(editor)).toBe(2);
    press(editor, 'End');
    type(editor, ';');
    expect(text(editor)).toBe('one;|two;|three;');
  });

  it('adds cursors above and below, in code too', () => {
    const editor = open('<pre><code>abcd\nx\nabcd</code></pre>', 4);
    press(editor, 'Ctrl-Alt-ArrowDown');
    press(editor, 'Alt-Shift-ArrowDown');
    type(editor, '-');
    expect(text(editor)).toBe('abc-d\nx-\nabc-d');
    press(editor, 'Backspace');
    press(editor, 'Backspace');
    expect(text(editor)).toBe('abd\n\nabd');
  });

  it('Ctrl+Shift+M takes what is in the brackets, then the brackets, then outward', () => {
    const editor = open('<p>f(a, g[1](b), c)</p>', 5);
    press(editor, 'Ctrl-Shift-m');
    expect(selected(editor)).toBe('a, g[1](b), c');
    press(editor, 'Ctrl-Shift-m');
    expect(selected(editor)).toBe('(a, g[1](b), c)');
  });

  it('Enter splits list items at every cursor', () => {
    const editor = open('<ul><li><p>ax</p></li><li><p>bx</p></li></ul>', { from: 4, to: 5 });
    press(editor, 'Alt-F3');
    press(editor, 'Enter');
    type(editor, 'y');
    expect(editor.state.doc.firstChild.childCount).toBe(4);
    expect(text(editor)).toBe('a|y|b|y');
  });

  it('cuts a line from each and pastes them back one to each', () => {
    const editor = open('<p>k=1</p><p>k=2</p>', { from: 1, to: 9 });
    press(editor, 'Ctrl-Shift-l');
    expect(clipboard(editor, 'cut')).toBe('k=1\nk=2');
    expect(text(editor)).toBe('|');
    clipboard(editor, 'paste', 'a\nb');
    expect(text(editor)).toBe('a|b');
    clipboard(editor, 'paste', '!');
    expect(text(editor)).toBe('a!|b!');
  });

  it('goes back to one with Esc, a click, or the cursor put elsewhere', () => {
    const editor = open('<p>ab ab</p>', 1);
    const ways = [
      () => press(editor, 'Escape'),
      () => editor.view.dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })),
      () => editor.commands.setTextSelection(3),
    ];
    for (const way of ways) {
      editor.commands.setTextSelection(1);
      press(editor, 'Alt-F3');
      expect(drawn(editor)).toBe(1);
      way();
      expect(drawn(editor)).toBe(0);
    }
  });
});
