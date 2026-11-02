import { Node } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import { dropPoint } from '@tiptap/pm/transform';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { FIGURE_NODE, hostsOf, isFigureFile, newId } from '@almanac/shared';
import { FigureError, prepareFigure, saveFigure } from '../../lib/figures.js';
import { ImageError, fetchImage, prepareImage, saveImage, useImageUrl } from '../../lib/images.js';
import { imageUrlIn } from '../../lib/web-images.js';
import { notify } from '../Notices.jsx';

const number = (value) => Number(value) || null;

// An image in a note: a block of its own that names its file (lib/images.js) by id. Image
// files dropped on a note or pasted into it are added, and so are images copied or dragged from
// web pages and pasted links to them (a GIF on Giphy or Tenor too); an image can be dragged to
// move it. .html files dropped or pasted with them go in as figures (Figure.jsx).
export const ImageBlock = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      file: { default: null, parseHTML: (el) => el.dataset.file, renderHTML: ({ file }) => ({ 'data-file': file }) },
      alt: { default: '' },
      // Its size in pixels, so the page keeps its place before it loads.
      width: { default: null, parseHTML: (el) => number(el.getAttribute('width')) },
      height: { default: null, parseHTML: (el) => number(el.getAttribute('height')) },
    };
  },

  // Only images copied from a note; pictures pasted from web pages aren't fetched.
  parseHTML() {
    return [{ tag: 'img[data-file]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['img', HTMLAttributes];
  },

  renderText: ({ node }) => (node.attrs.alt ? `[${node.attrs.alt}]` : '[image]'),

  addNodeView() {
    return ReactNodeViewRenderer(ImageView);
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleDrop(view, event, slice, moved) {
            const data = event.dataTransfer;
            if (moved || !data) return false;
            const url = imageUrlIn(data);
            if (!url && !data.files.length) return false;
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.from;
            if (url) addFromWeb(view, url, { files: [...data.files], text: null }, at);
            else addFiles(view, data.files, at);
            return true;
          },
          // An image on the clipboard, such as a screenshot, or one copied from a web page or
          // linked to. Copied text that comes with a picture of itself (as from a spreadsheet) is
          // pasted as text.
          handlePaste(view, event) {
            const data = event.clipboardData;
            if (!data) return false;
            const url = imageUrlIn(data);
            if (url) {
              addFromWeb(view, url, { files: [...data.files], text: data.files.length ? null : data.getData('text/plain') }, null);
              return true;
            }
            if (!data.files.length || data.getData('text/plain').trim()) return false;
            addFiles(view, data.files, null);
            return true;
          },
        },
      }),
    ];
  },
});

// Puts the image at web address `url` into the note, as addFiles does a file: the original,
// fetched by the server, since the copy a browser puts on the clipboard is a still PNG, even of a
// GIF. If it can't be fetched, that copy goes in (`files`), or else the pasted link as text.
async function addFromWeb(view, url, { files, text }, pos) {
  let file;
  try {
    file = await fetchImage(url);
  } catch (err) {
    if (files.length) {
      notify(`${err.message} Your browser's copy of it is added instead; if it's a GIF, it may not move.`);
      return addFiles(view, files, pos);
    }
    notify(err.message);
    if (text && !view.isDestroyed) view.dispatch(view.state.tr.insertText(text).scrollIntoView());
    return;
  }
  return addFiles(view, [file], pos);
}

const isImage = (file) => file.type.startsWith('image/');
const isFigure = (file) => !isImage(file) && isFigureFile(file.name, file.type);

// Puts image files, and .html files as figures, into the note at `pos` (where they were dropped)
// or, with null, in place of the selection. Other files are left out, with a note saying so.
async function addFiles(view, fileList, pos) {
  const files = [...fileList].filter((f) => isImage(f) || isFigure(f));
  if (files.length < fileList.length) {
    notify(files.length ? 'Only images and HTML figures can go in notes; the other files were left out.' : 'Only images and HTML figures can go in notes.');
  }
  const prepared = [];
  for (const file of files) {
    try {
      prepared.push(isImage(file) ? { file, image: await prepareImage(file) } : { file, figure: await prepareFigure(file) });
    } catch (err) {
      const known = err instanceof ImageError || err instanceof FigureError;
      if (!known) console.error(err);
      notify(known ? err.message : `Couldn't add “${file.name}”.`);
    }
  }
  if (!prepared.length || view.isDestroyed) return;

  const { nodes: types } = view.state.schema;
  const nodes = [];
  for (const { file, image, figure } of prepared) {
    const id = newId();
    if (image) {
      await saveImage(id, image);
      nodes.push(types.image.create({ file: id, alt: altText(file.name), width: image.width, height: image.height }));
      continue;
    }
    await saveFigure(id, figure.html);
    nodes.push(types[FIGURE_NODE].create({ file: id, title: figure.title }));
    if (figure.linked.length) {
      const hosts = hostsOf(figure.linked).join(', ');
      notify(`“${figure.title || file.name}” loads scripts from ${hosts} that couldn't be fetched, so it shows only while you're online.`);
    }
  }
  if (view.isDestroyed) return;
  const { state } = view;
  const { tr } = state;
  const slice = new Slice(Fragment.from(nodes), 0, 0);
  if (pos !== null) {
    // The note may have changed while the files were read; the nearest place a block fits.
    const at = Math.min(pos, state.doc.content.size);
    const point = dropPoint(state.doc, at, slice) ?? at;
    tr.replaceRange(point, point, slice);
  } else {
    // Pasted: the images (and figures) go at the cursor, splitting its line, and the cursor goes
    // on below them (on a new line if none follows), so typing doesn't replace them.
    const { $from, empty } = tr.selection;
    const emptyLine = empty && $from.parent.isTextblock && !$from.parent.content.size && $from.depth > 0;
    if (emptyLine && $from.node(-1).canReplace($from.index(-1), $from.indexAfter(-1), slice.content)) {
      tr.replaceWith($from.before(), $from.after(), slice.content);
    } else {
      tr.replaceSelection(slice);
    }
    const last = nodes.at(-1).attrs.file;
    let end = null;
    tr.doc.descendants((node, at) => {
      if (node.attrs.file === last) end = at + node.nodeSize;
      return end === null;
    });
    if (end !== null) {
      if (!tr.doc.resolve(end).nodeAfter?.isTextblock) tr.insert(end, state.schema.nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, end + 1));
    }
  }
  view.dispatch(tr.scrollIntoView());
}

// "light curve fit.png" -> "light curve fit". A pasted screenshot is just "image".
function altText(name) {
  const stem = name.replace(/\.[^.]+$/, '').trim();
  return stem.toLowerCase() === 'image' ? '' : stem;
}

function ImageView({ node, selected }) {
  const { file, alt, width, height } = node.attrs;
  const url = useImageUrl(file);
  return (
    <NodeViewWrapper className={`image-block${selected ? ' selected' : ''}`} data-drag-handle>
      {url ? (
        <img src={url} alt={alt} width={width ?? undefined} height={height ?? undefined} draggable={false} />
      ) : (
        // Until it syncs here, a box its size.
        <span className="image-waiting" style={width && height ? { aspectRatio: `${width} / ${height}` } : undefined}>
          {alt ? `“${alt}” hasn't synced to this device yet` : "This image hasn't synced to this device yet"}
        </span>
      )}
    </NodeViewWrapper>
  );
}
