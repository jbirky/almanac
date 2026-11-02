import { useEffect, useMemo, useRef, useState } from 'react';
import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { FIGURE_NODE } from '@almanac/shared';
import { FIGURE_MESSAGE, FRAME_SANDBOX, frameDoc, heightKeeper } from '../../lib/figure-frame.js';
import { useFigureHtml } from '../../lib/figures.js';
import { useDark } from '../../lib/settings.js';

const FIRST_HEIGHT = 360;

// A figure in a note: an HTML page, such as an interactive chart saved from a Claude artifact,
// shown in place in a sandboxed frame (lib/figure-frame.js). A block of its own that names its
// page (a file, lib/figures.js) by id, as an image names its picture. .html files dropped on a
// note or pasted into it are added by the image block's handlers (Image.jsx). Its title bar
// selects it (Backspace then removes it) and drags it to move it; the page itself takes the
// pointer inside the frame.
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

function FigureView({ node, selected }) {
  const { file, title } = node.attrs;
  const html = useFigureHtml(file);
  const dark = useDark();
  const frame = useRef(null);
  const listening = useRef(null);
  const [height, setHeight] = useState(() => heights.get(file) ?? FIRST_HEIGHT);

  // The theme the page starts in; after that, changes are sent to it, so it isn't reloaded.
  const darkNow = useRef(dark);
  darkNow.current = dark;
  const srcDoc = useMemo(() => (html === null ? null : frameDoc(html, { dark: darkNow.current })), [html]);
  const sendTheme = (win) => win?.postMessage({ [FIGURE_MESSAGE]: 'theme', theme: darkNow.current ? 'dark' : 'light' }, '*');

  // Listens to the page once it has loaded (the frame's window is there for certain then), and
  // sends it the theme, which has it report its height again.
  const loaded = (event) => {
    const win = event.currentTarget.contentWindow;
    if (!win) return;
    const keep = heightKeeper();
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

  const name = title || 'Figure';
  return (
    <NodeViewWrapper className={`figure-block${selected ? ' selected' : ''}`}>
      <div className="figure-head" data-drag-handle title="Drag to move; click to select">
        <svg className="figure-icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 13.5V2.5M2 13.5h12M4.5 10.5l3-3.5 2.5 2 4-5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="figure-title">{name}</span>
      </div>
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
