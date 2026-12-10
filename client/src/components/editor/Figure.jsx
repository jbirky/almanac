import { useEffect, useMemo, useRef, useState } from 'react';
import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { FIGURE_NODE, figureTitle, hostsOf, linkScripts, newId, writeScriptsBack } from '@almanac/shared';
import { FIGURE_MESSAGE, FRAME_SANDBOX, frameDoc, heightKeeper } from '../../lib/figure-frame.js';
import { FigureError, exportFigure, prepareEditedFigure, saveFigure, useFigureHtml } from '../../lib/figures.js';
import { useDark } from '../../lib/settings.js';
import { CodeIcon, DownloadIcon } from '../icons.jsx';
import { notify } from '../Notices.jsx';

const FIRST_HEIGHT = 360;

// A figure in a note: an HTML page, such as an interactive chart saved from a Claude artifact,
// shown in place in a sandboxed frame (lib/figure-frame.js). A block of its own that names its
// page (a file, lib/figures.js) by id, as an image names its picture. .html files dropped on a
// note or pasted into it are added by the image block's handlers (Image.jsx). Its title bar
// selects it (Backspace then removes it) and drags it to move it; the page itself takes the
// pointer inside the frame. Buttons at the bar's end edit the page's HTML in place and export
// it as an .html file.
export const FigureBlock = Node.create({
  name: FIGURE_NODE,
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      file: { default: null, parseHTML: (el) => el.dataset.file, renderHTML: ({ file }) => ({ 'data-file': file }) },
      // The page's <title>, or its file's name.
      title: { default: '', parseHTML: (el) => el.dataset.title ?? '', renderHTML: ({ title }) => ({ 'data-title': title }) },
    };
  },

  // Only figures copied from a note.
  parseHTML() {
    return [{ tag: 'div[data-figure][data-file]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', { 'data-figure': '', ...HTMLAttributes }];
  },

  renderText: ({ node }) => `[${node.attrs.title || 'figure'}]`,

  addNodeView() {
    return ReactNodeViewRenderer(FigureView);
  },
});

// Each figure's last height, so one shown again starts at its size rather than jumping to it.
const heights = new Map();

// Messages from figures' pages, to the frame each came from.
const frames = new Map();
addEventListener('message', (event) => {
  const data = event.data;
  if (data && typeof data === 'object' && data[FIGURE_MESSAGE] === 'height') frames.get(event.source)?.(data.height);
});

// Edits not yet saved, by the figure's file: { file, source, scripts, draft }, so one isn't lost
// when its day is left and opened again.
const edits = new Map();

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);
const MOD = MAC ? '⌘' : 'Ctrl+';

function FigureView({ node, selected, editor, updateAttributes }) {
  const { file, title } = node.attrs;
  const html = useFigureHtml(file);
  const dark = useDark();
  const frame = useRef(null);
  const listening = useRef(null);
  const [height, setHeight] = useState(() => heights.get(file) ?? FIRST_HEIGHT);

  // While the page is edited, its source ({ file, source, scripts, draft }: see linkScripts),
  // and the draft as the frame shows it once previewed.
  const [edit, setEditState] = useState(() => edits.get(file) ?? null);
  const [preview, setPreview] = useState(null);
  const [saving, setSaving] = useState(false);
  const sourceField = useRef(null);
  const focusSource = useRef(false);
  const setEdit = (next) => {
    if (next) edits.set(next.file, next);
    else if (edit) edits.delete(edit.file);
    setEditState(next);
  };

  // The theme the page starts in; after that, changes are sent to it, so it isn't reloaded.
  const darkNow = useRef(dark);
  darkNow.current = dark;
  const shown = preview ?? html;
  const srcDoc = useMemo(() => (shown === null ? null : frameDoc(shown, { dark: darkNow.current })), [shown]);
  const sendTheme = (win) => win?.postMessage({ [FIGURE_MESSAGE]: 'theme', theme: darkNow.current ? 'dark' : 'light' }, '*');

  // Listens to the page once it has loaded (the frame's window is there for certain then), and
  // sends it the theme, which has it report its height again.
  const loaded = (event) => {
    const win = event.currentTarget.contentWindow;
    if (!win) return;
    const keep = heightKeeper();
    if (listening.current) frames.delete(listening.current);
    listening.current = win;
    frames.set(win, (reported) => {
      const next = keep(Number(reported));
      if (next === null) return;
      heights.set(file, next);
      setHeight(next);
    });
    sendTheme(win);
  };
  useEffect(() => () => listening.current && frames.delete(listening.current), []);

  useEffect(() => {
    sendTheme(frame.current?.contentWindow);
  }, [dark]);

  useEffect(() => {
    if (!edit || !focusSource.current) return;
    focusSource.current = false;
    sourceField.current?.focus();
    sourceField.current?.setSelectionRange(0, 0);
  }, [edit]);

  const startEditing = () => {
    if (html === null) return;
    if (edit) return sourceField.current?.focus();
    const { html: source, scripts } = linkScripts(html);
    focusSource.current = true;
    setEdit({ file, source, scripts, draft: source });
  };

  const stopEditing = () => {
    setEdit(null);
    setPreview(null);
  };

  // The draft in the frame, with the scripts the page had written back in; any it adds load
  // from the web.
  const showPreview = async () => {
    if (!edit) return;
    const { html: page } = await writeScriptsBack(edit.draft, edit.scripts, async () => {
      throw new Error('left linked');
    });
    setPreview(page);
  };

  // Keeps the draft as the figure's page: a new file, as pages never change, which the figure
  // then names, so undo brings the old one back. Its name follows its <title> if that changed.
  const save = async () => {
    if (!edit || saving) return;
    setSaving(true);
    try {
      const next = await prepareEditedFigure(edit.draft, edit.scripts);
      if (editor.isDestroyed) return;
      if (next.html !== html) {
        const id = newId();
        await saveFigure(id, next.html);
        heights.set(id, height);
        const named = next.title !== figureTitle(html ?? '') ? next.title || title : title;
        updateAttributes({ file: id, title: named });
        if (next.linked.length) {
          notify(`It loads scripts from ${hostsOf(next.linked).join(', ')} that couldn't be fetched, so it shows only while you're online.`);
        }
      }
      stopEditing();
    } catch (err) {
      const known = err instanceof FigureError;
      if (!known) console.error(err);
      notify(known ? err.message : "Couldn't save the figure.");
    } finally {
      setSaving(false);
    }
  };

  const exportPage = () => {
    if (html === null) return;
    exportFigure(html, title).catch((err) => {
      console.error(err);
      notify("Couldn't export the figure.");
    });
  };

  const onSourceKey = (e) => {
    const mod = MAC ? e.metaKey : e.ctrlKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save();
    } else if (mod && e.key === 'Enter') {
      e.preventDefault();
      showPreview();
    } else if (e.key === 'Escape' && edit && edit.draft === edit.source) {
      e.preventDefault();
      stopEditing();
    } else if (e.key === 'Tab' && !e.shiftKey && !mod && !e.altKey) {
      // Indents, as in a code editor (Shift+Tab still leaves the box). insertText keeps the
      // box's own undo.
      e.preventDefault();
      if (!document.execCommand('insertText', false, '  ')) e.currentTarget.setRangeText('  ', e.currentTarget.selectionStart, e.currentTarget.selectionEnd, 'end');
    }
  };

  const name = title || 'Figure';
  const changed = edit && edit.draft !== edit.source;
  return (
    <NodeViewWrapper className={`figure-block${selected ? ' selected' : ''}${edit ? ' editing' : ''}`}>
      <div className="figure-head" data-drag-handle title="Drag to move; click to select">
        <svg className="figure-icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 13.5V2.5M2 13.5h12M4.5 10.5l3-3.5 2.5 2 4-5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="figure-title">{name}</span>
        {preview !== null && <span className="figure-preview-note">Preview, not saved</span>}
        {html !== null && (
          <span className="figure-actions">
            {editor.isEditable && (
              <button
                type="button"
                className="figure-action"
                onClick={startEditing}
                aria-expanded={!!edit}
                aria-label={`Edit the HTML of ${name}`}
                title="Edit HTML"
                draggable={false}
              >
                <CodeIcon />
              </button>
            )}
            <button type="button" className="figure-action" onClick={exportPage} aria-label={`Export ${name} as an HTML file`} title="Export as .html" draggable={false}>
              <DownloadIcon />
            </button>
          </span>
        )}
      </div>
      {edit && (
        <div className="figure-editor">
          <textarea
            ref={sourceField}
            className="figure-source"
            value={edit.draft}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            aria-label={`HTML of ${name}`}
            onChange={(e) => setEdit({ ...edit, draft: e.target.value })}
            onKeyDown={onSourceKey}
          />
          <div className="figure-editor-bar">
            <span className="figure-editor-hint">
              {MOD}Enter to preview · {MOD}S to save
            </span>
            <button type="button" onClick={stopEditing}>
              {changed ? 'Discard' : 'Close'}
            </button>
            <button type="button" onClick={showPreview} disabled={!changed && preview === null}>
              Preview
            </button>
            <button type="button" className="primary" onClick={save} disabled={!changed || saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      )}
      {srcDoc === null ? (
        <span className="image-waiting figure-waiting" style={{ height }}>
          {title ? `“${title}” hasn't synced to this device yet` : "This figure hasn't synced to this device yet"}
        </span>
      ) : (
        <iframe
          ref={frame}
          className="figure-frame"
          title={name}
          sandbox={FRAME_SANDBOX}
          srcDoc={srcDoc}
          loading="lazy"
          onLoad={loaded}
          style={{ height, colorScheme: dark ? 'dark' : 'light' }}
        />
      )}
    </NodeViewWrapper>
  );
}
