import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { BODY_FIELD, MAX_FIGURE_BYTES, figureTitle, fileIdsInDoc, hostsOf, inlineScripts, isFigureFile } from '../src/index.js';

const D3 = 'https://cdnjs.cloudflare.com/ajax/libs/d3/7.8.5/d3.min.js';

// Scripts by address, as a CDN would give them; any other address fails.
const cdn = (scripts) => async (url) => {
  if (!(url in scripts)) throw new Error('404');
  return scripts[url];
};

describe('figures', () => {
  it('writes the scripts a page loads from the web into it, and leaves the rest as they are', async () => {
    const page = [
      '<!doctype html><html><head><title>Kernels</title>',
      `<script src="${D3}" integrity="sha512-abc" crossorigin="anonymous" referrerpolicy="no-referrer" defer></script>`,
      '<script type="module" src="https://esm.sh/preact"></script>',
      '<script src="local.js"></script>',
      '<!-- <script src="https://cdn.example.org/commented.js"></script> -->',
      '</head><body>',
      `<script>document.write('<script src="https://cdn.example.org/written.js"><\\/script>');</script>`,
      '<script id="main" src="https://unpkg.com/missing.js"></script>',
      '</body></html>',
    ].join('\n');
    const { html, linked } = await inlineScripts(page, cdn({ [D3]: 'var d3 = { v: "</script>" };' }));
    // Its text is in place of the link, safe to sit in the element, its other attributes kept.
    expect(html).toContain('<script>var d3 = { v: "<\\/script>" };</script>');
    expect(html).not.toContain(D3);
    expect(html).toContain('<script id="main" src="https://unpkg.com/missing.js"></script>');
    expect(linked).toEqual(['https://unpkg.com/missing.js']);
    // A module, a script next to the page, one in a comment and one written by another script.
    for (const kept of ['<script type="module" src="https://esm.sh/preact"></script>', '<script src="local.js"></script>', 'commented.js', 'written.js']) {
      expect(html).toContain(kept);
    }
    expect(html.startsWith('<!doctype html><html><head><title>Kernels</title>\n<script>')).toBe(true);
  });

  it('leaves a script linked when writing it in would take the page over the limit', async () => {
    const page = `<script src="${D3}"></script><script src="https://cdn.example.org/small.js"></script>`;
    const big = 'x'.repeat(MAX_FIGURE_BYTES);
    const { html, linked } = await inlineScripts(page, cdn({ [D3]: big, 'https://cdn.example.org/small.js': 'small()' }));
    expect(linked).toEqual([D3]);
    expect(html).toBe(`<script src="${D3}"></script><script>small()</script>`);
    expect(hostsOf([D3, `${D3}?again`, 'https://unpkg.com/x.js'])).toEqual(['cdnjs.cloudflare.com', 'unpkg.com']);
  });

  it('names a figure by its page’s title, else its file', () => {
    expect(figureTitle('<html><head><title>\n  Latitude Band &amp; Kernels </title></head>', 'x.html')).toBe('Latitude Band & Kernels');
    expect(figureTitle('<p>No title</p>', 'light curve.html')).toBe('light curve');
    expect(figureTitle('<title></title>', 'fit.htm')).toBe('fit');
    expect([isFigureFile('a.html'), isFigureFile('A.HTM'), isFigureFile('page', 'text/html'), isFigureFile('a.png', 'image/png')]).toEqual([true, true, true, false]);
  });

  it('counts a figure’s page among the files a body shows, so it isn’t removed as unused', () => {
    const doc = new Y.Doc();
    const body = doc.getXmlFragment(BODY_FIELD);
    const box = new Y.XmlElement('noteBox');
    const figure = new Y.XmlElement('figure');
    const image = new Y.XmlElement('image');
    body.insert(0, [image, box]);
    box.insert(0, [figure]);
    figure.setAttribute('file', 'file-page');
    image.setAttribute('file', 'file-plot');
    expect(fileIdsInDoc(doc)).toEqual(['file-page', 'file-plot']);
  });
});
