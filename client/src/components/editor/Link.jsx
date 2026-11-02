import { useEffect, useId, useRef, useState } from 'react';
import { InputRule, Node, mergeAttributes } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { LINK_NODE, linkText, newId, parseLink, shortDay } from '@almanac/shared';
import { colorProps } from '../../lib/color.js';
import { query } from '../../lib/db.js';
import { navigate, useQuery, useToday } from '../../lib/hooks.js';
import { useSettings } from '../../lib/settings.js';

// Links typed in this tab whose picker opens as soon as they show.
const pickOnShow = new Set();

// Where a link goes in the app: the day's page, opened at the box (or the link) it names.
export function linkHref(date, today, focus = null) {
  const day = date === today ? '/' : `/${date}`;
  return focus ? `${day}?${new URLSearchParams(focus)}` : day;
}

// A link to another day or to a notes box on one (see shared/src/links.js), typed as "[[" and
// picked from the days and boxes that what's typed next names. It reads as where it goes, kept
// up to date: the box's label and its day. It's the node old [[links]] to pages used, which
// still show their title as text.
export const NoteLink = Node.create({
  name: LINK_NODE,
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-item-id'),
        renderHTML: (attrs) => ({ 'data-item-id': attrs.id }),
      },
      label: { default: '', parseHTML: (el) => el.textContent, renderHTML: () => ({}) },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-item-id]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'item-ref' }), node.attrs.label || 'Untitled'];
  },

  renderText({ node }) {
    return node.attrs.label;
  },

  // The link starts out as "[[" with its picker open; until one's picked, other devices (and
  // versions without links) show it as those brackets.
  addInputRules() {
    return [
      new InputRule({
        find: /\[\[$/,
        handler: ({ state, range }) => {
          const id = `pending:${newId()}`;
          pickOnShow.add(id);
          state.tr.replaceWith(range.from, range.to, this.type.create({ id, label: '[[' }));
        },
      }),
    ];
  },

  addNodeView() {
    // The picker handles its own events; ProseMirror would take a click on an option to select
    // the link, and the picker would close before the click landed.
    return ReactNodeViewRenderer(LinkView, {
      stopEvent: ({ event }) => event.target instanceof Element && event.target.closest('.link-picker') !== null,
    });
  },
});

function LinkView({ node, editor, getPos }) {
  const { id, label } = node.attrs;
  const [picking, setPicking] = useState(() => pickOnShow.has(id));
  useEffect(() => {
    pickOnShow.delete(id);
  }, [id]);

  // The link in its place, or the brackets back as text, with the cursor after it.
  const replace = (content, size) => {
    setPicking(false);
    const pos = getPos();
    if (typeof pos !== 'number') return;
    editor
      .chain()
      .command(({ tr }) => {
        tr.replaceWith(pos, pos + node.nodeSize, content);
        tr.setSelection(TextSelection.create(tr.doc, pos + size));
        return true;
      })
      .focus()
      .run();
  };

  const target = parseLink(id);
  return (
    <NodeViewWrapper as="span" className="note-link-wrap" data-link={target ? id : undefined}>
      {picking ? (
        <>
          <span className="note-link-brackets">[[</span>
          <LinkPicker
            onPick={(o) => replace(editor.schema.nodes[LINK_NODE].create({ id: o.id, label: o.name }), 1)}
            onCancel={() => replace(editor.schema.text('[['), 2)}
          />
        </>
      ) : target ? (
        <LinkChip id={id} target={target} fallback={label} />
      ) : (
        <span className="item-ref">{label || 'Untitled'}</span>
      )}
    </NodeViewWrapper>
  );
}

// A link as where it goes reads; a click opens it. One to a box that's gone opens its day.
function LinkChip({ id, target, fallback }) {
  const today = useToday();
  const labels = useQuery('labels');
  const found = useQuery('linkTargets', [[id]], ['bodies', 'items', 'props'])?.[id];
  const text = found && labels ? linkText(found, { today, labels: new Map(labels.map((l) => [l.id, l])) }) : fallback;
  const to = linkHref(target.date, today, target.box && !found?.missing ? { box: target.box } : null);
  return (
    <a
      className={`note-link${found?.missing ? ' missing' : ''}`}
      href={`#${to}`}
      title={found?.missing ? 'This box has gone from its day’s journal' : undefined}
      onClick={(e) => {
        e.preventDefault();
        navigate(to);
      }}
    >
      {text}
    </a>
  );
}

// The popover a new link picks where it goes from: the latest days and their boxes, or what the
// words typed name (a date, a label, words in the notes). Enter, Tab or a click links it; Escape,
// or a click elsewhere, leaves the "[[" as text.
function LinkPicker({ onPick, onCancel }) {
  const today = useToday();
  const labels = useQuery('labels');
  const [text, setText] = useState('');
  const [found, setFound] = useState([]);
  const [active, setActive] = useState(0);
  const listId = useId();
  const input = useRef(null);
  const popover = useRef(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;

  // Typing goes on in the picker, once the editor has drawn it, and a click anywhere else leaves
  // the "[[" as text.
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    const onDown = (e) => popover.current?.contains(e.target) || cancel.current();
    document.addEventListener('mousedown', onDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('mousedown', onDown);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => query.linkOptions(text, today).then((options) => alive && setFound(options)), 80);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [text, today]);

  const byId = new Map((labels ?? []).map((l) => [l.id, l]));
  const options = found.map((o) => ({ ...o, name: linkText(o, { today, labels: byId }), color: byId.get(o.label)?.color }));
  const choose = (option) => (option ? onPick(option) : onCancel());

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (options.length ? (i + step + options.length) % options.length : 0));
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      choose(options[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <span className="label-picker link-picker" role="dialog" aria-label="Link to a day or a notes box" contentEditable={false} ref={popover}>
      <input
        ref={input}
        className="label-search"
        value={text}
        autoFocus
        placeholder="A day or a label: “fri”, “meeting”"
        aria-label="Find a day or a notes box"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={options[active] ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      {options.length > 0 ? (
        <span className="label-options link-options" role="listbox" id={listId} aria-label="Days and boxes">
          {options.map((o, i) => (
            <span
              key={o.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`link-option${i === active ? ' active' : ''}`}
              {...colorProps(o.color)}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(o)}
            >
              {o.box ? <span className="label-dot" aria-hidden="true" /> : <span className="link-day" aria-hidden="true" />}
              <span className="label-option-name">
                {o.box ? o.name : `${o.name}, the whole day`}
                {o.text && <span className="link-snippet"> — {o.text}</span>}
              </span>
            </span>
          ))}
        </span>
      ) : (
        <span className="link-none">No day or box goes by that.</span>
      )}
    </span>
  );
}

// "Linked from" and the days whose journals link to `id` (a day's or a box's), each opening that
// day at the link; nothing when there are none, or Settings hides them.
export function Backlinks({ id, className = 'backlinks' }) {
  const { backlinks: shown } = useSettings();
  const today = useToday();
  const dates = useQuery('backlinks', [[id]])?.[id] ?? [];
  if (shown === 'hide' || !dates.length) return null;
  return (
    <span className={className}>
      Linked from{' '}
      {dates.map((date, i) => (
        <span key={date}>
          {i > 0 && ' · '}
          <a
            href={`#${linkHref(date, today, { link: id })}`}
            onClick={(e) => {
              e.preventDefault();
              navigate(linkHref(date, today, { link: id }));
            }}
          >
            {shortDay(date, today)}
          </a>
        </span>
      ))}
    </span>
  );
}
