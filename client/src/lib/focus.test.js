// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, localDate } from '@almanac/shared';
import { enterFocus, exitFocus } from './focus.js';

describe('focus mode', () => {
  beforeEach(() => {
    location.hash = '';
  });

  it('shows one box from a day’s page, and goes back to the day at the box', () => {
    const today = localDate();
    const before = addDays(today, -3);
    location.hash = `#/${before}`;
    enterFocus(before, 'box 1');
    expect(location.hash).toBe(`#/${before}?focus=box%201`);
    exitFocus(before, 'box 1');
    expect(location.hash).toBe(`#/${before}?box=box%201`);

    location.hash = '#/';
    enterFocus(today, 'b2');
    expect(location.hash).toBe(`#/${today}?focus=b2`);
    exitFocus(today, 'b2');
    expect(location.hash).toBe('#/?box=b2');
  });

  it('goes back to the label’s page it was opened from', () => {
    location.hash = '#/label/lab1';
    enterFocus('2026-10-20', 'b3');
    exitFocus('2026-10-20', 'b3');
    expect(location.hash).toBe('#/label/lab1');
    // Opened from an address, not from a page: back to the day.
    exitFocus('2026-10-20', 'b3');
    expect(location.hash).toBe('#/2026-10-20?box=b3');
  });
});
