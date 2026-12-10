// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { CodeBlock } from './CodeBlock.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const cleanups = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()();
});

// An editor with our code block, drawn by React as the app draws it, holding `content`.
async function open(content) {
  const editor = new Editor({ extensions: [StarterKit.configure({ codeBlock: false }), CodeBlock], content });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<EditorContent editor={editor} />));
  cleanups.push(() => {
    act(() => root.unmount());
    editor.destroy();
    host.remove();
  });
  return { editor, host };
}

// Typing `text` at the cursor, a character at a time, as the input rules see it.
function type(editor, text) {
  for (const ch of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp('handleTextInput', (f) => f(editor.view, from, to, ch, () => editor.state.tr.insertText(ch, from, to)));
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(ch, from, to));
  }
}

const code = (language, text) => ({ type: 'doc', content: [{ type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text }] }] });

describe('code blocks in the editor', () => {
  it('colors code in its language, and leaves plain text alone', async () => {
    const { host } = await open({
      type: 'doc',
      content: [...code('python', 'def fit(x):\n    return None  # done').content, ...code(null, 'def plain(): pass').content],
    });
    const [python, plain] = host.querySelectorAll('pre code');
    expect(python.querySelector('.hljs-keyword').textContent).toBe('def');
    expect(python.querySelector('.hljs-title').textContent).toBe('fit');
    expect(python.querySelector('.hljs-comment').textContent).toBe('# done');
    expect(python.textContent).toBe('def fit(x):\n    return None  # done');
    // Nothing guessed for a block with no language.
    expect(plain.querySelector('[class^="hljs-"]')).toBeNull();
  });

  it('takes a language typed after ``` by any of its names', async () => {
    const { editor, host } = await open('<p></p>');
    type(editor, '```py ');
    expect(editor.getJSON().content[0]).toMatchObject({ type: 'codeBlock', attrs: { language: 'python' } });
    type(editor, 'import numpy');
    await act(async () => {});
    expect(host.querySelector('.hljs-keyword').textContent).toBe('import');
    // A language it doesn't know is kept as written, and is plain text.
    editor.commands.setContent('<p></p>');
    type(editor, '```klingon ');
    expect(editor.getJSON().content[0].attrs.language).toBe('klingon');
  });

  it('changes a block’s language from the picker in its corner', async () => {
    const { editor, host } = await open(code(null, 'const x = 1;'));
    const select = host.querySelector('.code-language select');
    expect(select.value).toBe('');
    expect(select.closest('.code-language').hasAttribute('data-plain')).toBe(true);
    await act(async () => {
      select.value = 'javascript';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(editor.getJSON().content[0].attrs.language).toBe('javascript');
    expect(host.querySelector('pre code .hljs-keyword').textContent).toBe('const');
    // An alias stored by another app shows as its language.
    editor.commands.setContent(code('ts', 'let y: number = 2;'));
    await act(async () => {});
    expect(host.querySelector('.code-language select').value).toBe('typescript');
    expect(host.querySelector('pre code .hljs-built_in, pre code .hljs-type, pre code .hljs-keyword')).not.toBeNull();
  });
});
