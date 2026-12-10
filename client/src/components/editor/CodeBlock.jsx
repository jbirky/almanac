import { textblockTypeInputRule } from '@tiptap/core';
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight';
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { LANGUAGES, editorLowlight, languageOf } from '@almanac/shared/code';
import { ChevronIcon } from '../icons.jsx';

// A language as typed after ``` or ~~~: "python", "py", "c++", "C#", "objective-c".
const LANGUAGE = '([a-z][\\w+#-]*)?';

// A code block colored by its language's syntax. It keeps StarterKit's code block (codeBlock,
// with its language in `language`), so what's written already shows as it did, and a block's
// language is set by typing it after ``` ("```python ") or from the picker in its corner. A block
// with no language is plain text: nothing is guessed. The colors are in styles.css.
export const CodeBlock = CodeBlockLowlight.extend({
  addOptions() {
    return { ...this.parent?.(), lowlight: editorLowlight };
  },

  // StarterKit's rules, taking any of a language's names and keeping its id ("py" is python).
  addInputRules() {
    const getAttributes = (match) => ({ language: (match[1] && (languageOf(match[1]) ?? match[1])) || null });
    return [
      textblockTypeInputRule({ find: new RegExp(`^\`\`\`${LANGUAGE}[\\s\\n]$`, 'i'), type: this.type, getAttributes }),
      textblockTypeInputRule({ find: new RegExp(`^~~~${LANGUAGE}[\\s\\n]$`, 'i'), type: this.type, getAttributes }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView);
  },
});

// The block, with its language in the top right corner: a click opens the list to pick another
// from (a list laid over the name, unseen, as a list is as wide as its longest name). Text runs
// beside it rather than under it. A plain text block shows "Plain text" only while the pointer is
// over it, on a screen with one.
function CodeBlockView({ node, editor, updateAttributes }) {
  const stored = node.attrs.language;
  const id = languageOf(stored);
  // A language we don't know stays as it was written, and in the list.
  const value = id ?? stored ?? '';
  const name = id ? LANGUAGES.find((l) => l.id === id)?.name : value || 'Plain text';
  return (
    <NodeViewWrapper className="code-block">
      <pre spellCheck={false}>
        <span className="code-language" contentEditable={false} data-plain={value ? undefined : ''}>
          <span aria-hidden="true">{name}</span>
          <ChevronIcon />
          <select
            value={value}
            onChange={(e) => updateAttributes({ language: e.target.value || null })}
            disabled={!editor.isEditable}
            aria-label={`Language: ${name}`}
          >
            <option value="">Plain text</option>
            {value && !id && <option value={value}>{value}</option>}
            {LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </span>
        <NodeViewContent as="code" className={id ? `language-${id}` : undefined} />
      </pre>
    </NodeViewWrapper>
  );
}
