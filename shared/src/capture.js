import * as chrono from 'chrono-node';
import { isLinkWord } from './papers.js';
import { localDate } from './util.js';

// Stands in for a link while a line is read, so nothing in it is taken for a date or a category.
const HELD = '';

// Parses a quick-capture line such as "submit abstract due fri #paper". The first #word is
// the category. The first date in the line becomes the due date and is taken out of the
// title, along with a "due", "by" or "before" just ahead of it. Web addresses and papers'
// names (arXiv:2401.12345, a DOI) stay as they are, the "20" in an ADS link included.
export function parseCapture(text, ref = new Date()) {
  const held = [];
  let title = text.replaceAll(HELD, '').replace(/\S+/g, (word) => {
    if (!isLinkWord(word)) return word;
    held.push(word);
    return HELD;
  });
  let category = null;
  title = title.replace(/(^|\s)#([\p{L}\p{N}_-]+)/u, (_, space, name) => {
    category = name;
    return space;
  });
  let due = null;
  const [match] = chrono.parse(title, ref, { forwardDate: true });
  if (match) {
    const keyword = /\b(due|by|before)\s*$/i.exec(title.slice(0, match.index));
    const start = keyword ? keyword.index : match.index;
    due = localDate(match.start.date());
    title = title.slice(0, start) + title.slice(match.index + match.text.length);
  }
  title = title.replace(new RegExp(HELD, 'g'), () => held.shift());
  return { title: title.replace(/\s+/g, ' ').trim(), due, category };
}
