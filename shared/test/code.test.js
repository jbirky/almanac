import { describe, expect, it } from 'vitest';
import { LANGUAGES, editorLowlight, highlightCode, languageOf, tokenStyle } from '../src/code.js';

const runs = (text, language) => highlightCode(text, language).map((r) => [r.text, tokenStyle(r.classes)]);

describe('code blocks’ languages', () => {
  it('knows a language by any of its names, and nothing else', () => {
    expect(languageOf('python')).toBe('python');
    expect(languageOf('py')).toBe('python');
    expect(languageOf(' JS ')).toBe('javascript');
    expect(languageOf('c++')).toBe('cpp');
    expect(languageOf('jl')).toBe('julia');
    expect(languageOf('html')).toBe('xml');
    // What VS Code says code copied from it is in.
    expect(languageOf('typescriptreact')).toBe('typescript');
    expect(languageOf('shellscript')).toBe('bash');
    for (const none of ['plaintext', 'text', 'klingon', '', null, undefined, 'constructor', 'toString']) expect(languageOf(none)).toBeNull();
  });

  it('lists each language once by name, plain text left out', () => {
    const ids = LANGUAGES.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain('plaintext');
    expect(LANGUAGES.find((l) => l.id === 'python').name).toBe('Python');
    expect(LANGUAGES.find((l) => l.id === 'cpp').name).toBe('C++');
    const names = LANGUAGES.map((l) => l.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });
});

describe('highlighting code', () => {
  it('colors each token from the label palette, covering all of the text', () => {
    const code = '@dataclass\nclass Fit(Model):\n    def run(self, n=3):  # the priors\n        return f"{n} ok" if n else None\n';
    const found = runs(code, 'py');
    expect(found.map(([text]) => text).join('')).toBe(code);
    const look = (text) => found.find(([t]) => t === text)?.[1];
    expect(look('@dataclass')).toEqual({ color: 'pink' });
    expect(look('class')).toEqual({ color: 'purple' });
    expect(look('Fit')).toEqual({ color: 'yellow' });
    expect(look('run')).toEqual({ color: 'blue' });
    expect(look('3')).toEqual({ color: 'orange' });
    expect(look('# the priors')).toEqual({ color: 'muted', italic: true });
    expect(look('f"')).toEqual({ color: 'green' });
    // What's worked out inside a string is in the text's color.
    expect(look('{n}')).toEqual({});
    expect(look('None')).toEqual({ color: 'orange' });
  });

  it('gives inner tokens their own color, and sub-scopes theirs', () => {
    const found = runs('#include <stdio.h>\n/** @param x */\nthis.y = /a+/g;', 'c');
    const look = (text) => found.find(([t]) => t === text)?.[1];
    expect(look('include')).toEqual({ color: 'pink' });
    expect(look('<stdio.h>')).toEqual({ color: 'green' });
    expect(tokenStyle(['hljs-comment', 'hljs-doctag'])).toEqual({ color: 'purple', italic: true });
    expect(tokenStyle(['hljs-variable', 'language_'])).toEqual({ color: 'purple' });
    expect(tokenStyle(['hljs-title', 'class_', 'inherited__'])).toEqual({ color: 'yellow' });
    expect(tokenStyle(['hljs-section'])).toEqual({ color: 'blue', bold: true });
    expect(tokenStyle(['hljs-params'])).toEqual({});
    expect(tokenStyle(['hljs-constructor'])).toEqual({});
  });

  it('leaves plain text, and a language it doesn’t know, as one run', () => {
    expect(highlightCode('def f(): pass', null)).toEqual([{ text: 'def f(): pass', classes: [] }]);
    expect(highlightCode('def f(): pass', 'klingon')).toEqual([{ text: 'def f(): pass', classes: [] }]);
    expect(highlightCode('', 'python')).toEqual([{ text: '', classes: [] }]);
  });

  it('never guesses a block’s language in the editor', () => {
    const python = 'import numpy as np\ndef f(x):\n    return np.sin(x)\n';
    expect(editorLowlight.highlightAuto(python).children).toEqual([{ type: 'text', value: python }]);
    expect(editorLowlight.registered('py')).toBe(true);
    expect(editorLowlight.registered('klingon')).toBe(false);
    expect(editorLowlight.highlight('plaintext', python).children).toEqual([{ type: 'text', value: python }]);
    expect(JSON.stringify(editorLowlight.highlight('py', python))).toContain('hljs-keyword');
  });
});
