// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { WebLinkPrompt, WebLinkShortcut, webAddress } from './WebLink.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const cleanups = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()();
});

// An editor holding `content`, with the link box drawn by React as the app draws it.
async function open(content) {
  const editor = new Editor({ extensions: [StarterKit, WebLinkShortcut], content });
  // jsdom lays nothing out.
  editor.view.coordsAtPos = () => ({ left: 10, right: 10, top: 10, bottom: 30 });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <>
        <EditorContent editor={editor} />
        <WebLinkPrompt editor={editor} />
      </>,
    ),
  );
  cleanups.push(() => {
    act(() => root.unmount());
    editor.destroy();
    host.remove();
  });
  return editor;
}

// Ctrl+K in the editor; whether the editor took it.
async function ctrlK(editor) {
  const event = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
  await act(async () => editor.view.dom.dispatchEvent(event));
  return event.defaultPrevented;
}

// Typing `text` at the cursor, a character at a time, as the editor takes it from the keyboard.
function type(editor, text) {
  for (const ch of text) {
    const { from, to } = editor.state.selection;
    editor.view.dispatch(editor.state.tr.insertText(ch, from, to));
  }
}

const prompt = () => document.querySelector('.web-link-prompt');

async function enter(text) {
  const input = prompt().querySelector('input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => prompt().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
}

const linksIn = (editor) => {
  const found = [];
  editor.state.doc.descendants((node) => {
    const link = node.marks.find((m) => m.type.name === 'link');
    if (link) found.push([node.text, link.attrs.href]);
  });
  return found;
};

describe('web addresses typed for a link', () => {
  it('reads what is typed as a link would go', () => {
    expect(webAddress('  example.com/x ')).toBe('https://example.com/x');
    expect(webAddress('https://arxiv.org/abs/1')).toBe('https://arxiv.org/abs/1');
    expect(webAddress('localhost:3000/a')).toBe('https://localhost:3000/a');
    expect(webAddress('me@example.com')).toBe('mailto:me@example.com');
    expect(webAddress('mailto:me@example.com')).toBe('mailto:me@example.com');
    expect(webAddress('//example.com')).toBe('https://example.com');
    expect(webAddress('   ')).toBe('');
  });
});

describe('Ctrl+K in the notes', () => {
  it('links the selected text to the address typed, with the cursor after it', async () => {
    const editor = await open('<p>read the paper today</p>');
    editor.commands.setTextSelection({ from: 6, to: 15 });
    expect(await ctrlK(editor)).toBe(true);
    expect(prompt()).not.toBeNull();
    expect(editor.view.dom.querySelector('.linking').textContent).toBe('the paper');
    await enter('arxiv.org/abs/2401.00001');
    expect(linksIn(editor)).toEqual([['the paper', 'https://arxiv.org/abs/2401.00001']]);
    expect(prompt()).toBeNull();
    expect(editor.view.dom.querySelector('.linking')).toBeNull();
    expect(editor.state.selection.empty).toBe(true);
    expect(editor.state.selection.from).toBe(15);
    // What's typed next isn't part of the link.
    type(editor, '!');
    expect(linksIn(editor)).toEqual([['the paper', 'https://arxiv.org/abs/2401.00001']]);
    expect(editor.state.doc.textContent).toBe('read the paper! today');
  });

  it('leaves Ctrl+K to the app with nothing selected', async () => {
    const editor = await open('<p>no link here</p>');
    editor.commands.setTextSelection(4);
    expect(await ctrlK(editor)).toBe(false);
    expect(prompt()).toBeNull();
  });

  it('changes or removes a link with the cursor in it', async () => {
    const editor = await open('<p>see <a href="https://old.example">this page</a> now</p>');
    editor.commands.setTextSelection(8);
    expect(await ctrlK(editor)).toBe(true);
    expect(prompt().querySelector('input').value).toBe('https://old.example');
    await enter('new.example');
    expect(linksIn(editor)).toEqual([['this page', 'https://new.example']]);

    editor.commands.setTextSelection(8);
    await ctrlK(editor);
    await act(async () => prompt().querySelector('.web-link-remove').click());
    expect(linksIn(editor)).toEqual([]);
    expect(editor.state.doc.textContent).toBe('see this page now');
  });

  it('refuses a script for an address, and Escape keeps the text as it was', async () => {
    const editor = await open('<p>click me</p>');
    editor.commands.setTextSelection({ from: 1, to: 6 });
    await ctrlK(editor);
    await enter('javascript:alert(1)');
    expect(prompt().querySelector('input').getAttribute('aria-invalid')).toBe('true');
    expect(linksIn(editor)).toEqual([]);
    await act(async () =>
      prompt().querySelector('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    );
    expect(prompt()).toBeNull();
    expect(linksIn(editor)).toEqual([]);
    expect(editor.state.selection).toMatchObject({ from: 1, to: 6 });
  });

  it('takes no link in code', async () => {
    const editor = await open('<pre><code>let x = 1</code></pre>');
    editor.commands.setTextSelection({ from: 1, to: 4 });
    expect(await ctrlK(editor)).toBe(false);
    expect(prompt()).toBeNull();
  });
});
