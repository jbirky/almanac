import { describe, expect, it } from 'vitest';
import { FRAME_SANDBOX, MAX_HEIGHT, MIN_HEIGHT, frameDoc, heightKeeper } from './figure-frame.js';

describe('figure frames', () => {
  it('puts its script first in the page’s head, after the doctype, marked with the theme', () => {
    const shown = frameDoc('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fit</title></head><body>x</body></html>', { dark: true });
    expect(shown.startsWith('<!doctype html><html lang="en"><head><meta name="referrer" content="no-referrer"><script>')).toBe(true);
    expect(shown).toContain('root.dataset.theme = "dark";');
    expect(shown).toContain('parent.postMessage({ almanacFigure: \'height\', height }');
    expect(shown.endsWith('<meta charset="utf-8"><title>Fit</title></head><body>x</body></html>')).toBe(true);
    // With no <head>, after <html>; with neither, after the doctype; else first.
    expect(frameDoc('<!DOCTYPE html><html><p>x</p>', { dark: false })).toMatch(/^<!DOCTYPE html><html><meta name="referrer"[^]*"light";[^]*<\/script><p>x<\/p>$/);
    expect(frameDoc('<!doctype html><p>x</p>', { dark: false })).toMatch(/^<!doctype html><meta name="referrer"/);
    expect(frameDoc('<p>x</p>', { dark: false })).toMatch(/^<meta name="referrer"[^]*<p>x<\/p>$/);
    // A <header> isn't a <head>.
    expect(frameDoc('<html><body><header>h</header></body></html>', { dark: false })).toMatch(/^<html><meta name="referrer"/);
  });

  it('never gives the page the app’s origin', () => {
    expect(FRAME_SANDBOX.split(' ')).toContain('allow-scripts');
    expect(FRAME_SANDBOX).not.toContain('allow-same-origin');
    expect(FRAME_SANDBOX).not.toContain('allow-top-navigation');
  });

  it('fits the frame to its page, and holds it once the page grows each time the frame does', () => {
    const keep = heightKeeper({ steps: 5 });
    expect(keep(820.4)).toBe(821);
    expect(keep(400)).toBe(400);
    expect(keep(1e9)).toBe(MAX_HEIGHT);
    expect(keep(3)).toBe(MIN_HEIGHT);
    expect(keep(Number.NaN)).toBe(MIN_HEIGHT);
    // Growing as it lays out, by different amounts: followed.
    expect([600, 650, 900, 1200].map(keep)).toEqual([600, 650, 900, 1200]);
    // min-height: 100vh and a margin: 16 pixels more each time, held after five.
    const loop = [1216, 1232, 1248, 1264, 1280, 1296, 1312, 1328].map(keep);
    expect(loop.slice(0, 5)).toEqual([1216, 1232, 1248, 1264, 1280]);
    expect(new Set(loop.slice(5))).toEqual(new Set([1280]));
    expect(keep(500)).toBe(1280);
  });
});
