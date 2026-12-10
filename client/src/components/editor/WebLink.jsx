import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { useEditorState } from '@tiptap/react';

// Whether the editor is asking for a web address for the selected text.
const linking = new PluginKey('webLink');

// What's typed as a web address, as the link's href: "example.com/x" is https://example.com/x,
// "me@example.com" mails it, and one with its scheme stays as it is ("localhost:3000" has none).
// The link mark still refuses schemes that aren't for the web or mail, such as javascript:.
export function webAddress(text) {
  const typed = text.trim();
  if (!typed) return '';
  if (/^[a-z][a-z\d+.-]*:(?!\d)/i.test(typed)) return typed;
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(typed)) return `mailto:${typed}`;
  return `https://${typed.replace(/^\/\//, '')}`;
}

// Ctrl+K (⌘K on a Mac) on selected text links it to a web address, typed in a box under the
// selection; on a link, or with the cursor in one, it changes where the link goes or removes it.
// With nothing selected and no link there, Ctrl+K is left to the app, which jumps to the task
// box. The link is StarterKit's link mark. <WebLinkPrompt> draws the box.
export const WebLinkShortcut = Extension.create({
  name: 'webLinkShortcut',

  addKeyboardShortcuts() {
    return {
      'Mod-k': ({ editor }) => {
        const { selection } = editor.state;
        if (!(selection instanceof TextSelection)) return false;
        if (selection.empty) {
          if (!editor.isActive('link')) return false;
          editor.commands.extendMarkRange('link');
        }
        // Not in code, which takes no links.
        if (!editor.can().setLink({ href: 'https://example.com' })) return false;
        editor.view.dispatch(editor.state.tr.setMeta(linking, true));
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: linking,
        state: {
          init: () => false,
          apply: (tr, on) => tr.getMeta(linking) ?? on,
        },
        props: {
          // The text being linked stays marked while the box has the focus.
          decorations: (state) => {
            const { from, to } = state.selection;
            if (!linking.getState(state) || from === to) return null;
            return DecorationSet.create(state.doc, [Decoration.inline(from, to, { class: 'linking' })]);
          },
        },
      }),
    ];
  },
});

// The box Ctrl+K opens for `editor`, under the text it links. Enter links it (an empty box
// removes the link), Escape puts the cursor back, and a click elsewhere leaves it as it was.
export function WebLinkPrompt({ editor }) {
  const open = useEditorState({ editor, selector: ({ editor: e }) => !!e && linking.getState(e.state) === true });
  if (!open || !editor) return null;
  return createPortal(<Prompt editor={editor} />, document.body);
}

// Where the box goes: under the selection, or above it when there's no room below.
function placeBy(editor, box) {
  const { from, to } = editor.state.selection;
  const start = editor.view.coordsAtPos(from);
  const end = editor.view.coordsAtPos(to);
  const width = box?.offsetWidth ?? 340;
  const height = box?.offsetHeight ?? 44;
  const left = Math.max(8, Math.min(start.left, innerWidth - width - 8));
  const below = end.bottom + 6;
  return { left, top: below + height > innerHeight - 8 ? Math.max(8, start.top - height - 6) : below };
}

function Prompt({ editor }) {
  const [current] = useState(() => editor.getAttributes('link').href ?? '');
  const [text, setText] = useState(current);
  const [invalid, setInvalid] = useState(false);
  // Placed from the start, as a hidden box can't take the focus.
  const [place, setPlace] = useState(() => placeBy(editor, null));
  const box = useRef(null);
  const input = useRef(null);
  const errorId = useId();

  // Closes the box, making `change` to the notes as it does, and puts the cursor back if asked.
  const close = (refocus, change = (chain) => chain) => {
    const chain = change(editor.chain()).command(({ tr }) => {
      tr.setMeta(linking, false);
      return true;
    });
    (refocus ? chain.focus() : chain).run();
  };
  const unlink = (chain) => chain.extendMarkRange('link').unsetLink();

  const submit = () => {
    const href = webAddress(text);
    if (!href) {
      close(true, current ? unlink : undefined);
      return;
    }
    if (!editor.can().setLink({ href })) {
      setInvalid(true);
      return;
    }
    // The cursor goes after the link, and what's typed there isn't part of it.
    const { to } = editor.state.selection;
    close(true, (chain) => chain.setLink({ href }).setTextSelection(to).unsetMark('link'));
  };

  // Kept by the selection as the page scrolls, and placed again once the box's size is known.
  useLayoutEffect(() => {
    const measure = () => {
      if (editor.isDestroyed) return;
      const next = placeBy(editor, box.current);
      setPlace((was) => (was.left === next.left && was.top === next.top ? was : next));
    };
    measure();
    addEventListener('scroll', measure, true);
    addEventListener('resize', measure);
    editor.on('transaction', measure);
    return () => {
      removeEventListener('scroll', measure, true);
      removeEventListener('resize', measure);
      editor.off('transaction', measure);
    };
  }, [editor]);

  // The address can be typed at once, and a click anywhere else closes the box.
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
    const onDown = (e) => box.current?.contains(e.target) || close(false);
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <form
      ref={box}
      className="web-link-prompt"
      role="dialog"
      aria-label={current ? 'Edit link' : 'Add a link'}
      style={place}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <input
        ref={input}
        className="label-search"
        type="text"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        value={text}
        placeholder="Paste or type a link"
        aria-label="Web address"
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            close(true);
          } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            // Not the app's jump to the task box, from here.
            e.preventDefault();
          }
        }}
      />
      {current && (
        <button
          type="button"
          className="web-link-remove"
          onClick={() => close(true, unlink)}
        >
          Remove
        </button>
      )}
      {invalid && (
        <span className="web-link-error" id={errorId}>
          A link goes to a web page or an email address.
        </span>
      )}
    </form>
  );
}
