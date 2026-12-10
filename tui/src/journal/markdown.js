import { localDate, shortDay } from '@almanac/shared';
import { readJournal } from './layout.js';

// A day's journal as Markdown, for reading it as text (the MCP server's read_day): its blocks
// as the terminal reads them (layout.js), each in the Markdown nearest it. A task block is a
// checklist item with its due date and category, a notes box is set off by lines naming its
// label, a formula is its LaTeX between $ signs, a link to a day or a box is [[its text]], and
// an image or a figure is a line naming it. `task(id)` and `label(id)` look tasks and labels up.
export function journalMarkdown(doc, { task = () => null, label = () => null, today = localDate() } = {}) {
  return blocksMarkdown(readJournal(doc), { task, label, today });
}

function blocksMarkdown(blocks, ctx) {
  let out = '';
  let lastList = false;
  for (const block of blocks) {
    const text = blockMarkdown(block, ctx);
    if (text === null) continue;
    // A list's items, task blocks among them, go line after line; anything else a line apart.
    const list = block.kind === 'task' || (block.kind === 'text' && Boolean(block.marker));
    if (out) out += list && lastList ? '\n' : '\n\n';
    out += text;
    lastList = list;
  }
  return out;
}

function blockMarkdown(block, ctx) {
  if (block.kind === 'box') {
    const name = (block.label && ctx.label(block.label)) || 'no label';
    const inside = blocksMarkdown(block.blocks, ctx);
    return `[notes box: ${name}]\n${inside ? `${inside}\n` : ''}[end of notes box]`;
  }
  if (block.kind === 'task') return taskLine(block.id && ctx.task(block.id), ctx.today);
  if (block.kind === 'image') return `[image${block.alt ? `: ${block.alt}` : ''}]`;
  if (block.kind === 'figure') return `[interactive figure: ${block.title || 'untitled'}]`;
  if (block.kind === 'math') return `$$${block.latex}$$`;
  if (block.kind === 'rule') return '---';
  const text = inlineMarkdown(block.inline);
  if (block.style === 'code') return `\`\`\`${block.language ?? ''}\n${text}\n\`\`\``;
  if (!text.trim()) return null;
  const quote = '> '.repeat(block.quote);
  const indent = '  '.repeat(block.indent);
  if (block.style === 'heading') return `${quote}${'#'.repeat(Math.min(6, block.level))} ${text}`;
  // A list item's first block carries its marker; the rest line up under its text.
  const marker = !block.marker ? '' : block.marker === '•' ? '- ' : block.marker.trim() ? `${block.marker} ` : `${block.marker}  `;
  return `${quote}${indent}${marker}${text}`;
}

// A task as a checklist item: "- [ ] submit abstract · due Fri, Oct 30 · paper · 2/5 subtasks",
// with the address it links to (its paper's, say) after its title.
export function taskLine(t, today = localDate()) {
  if (!t) return '- [ ] (a task that hasn’t synced to this machine yet)';
  const parts = [t.title || '(no title)', t.link, t.due && `due ${shortDay(t.due, today)}`, t.category, t.subtasks && `${t.subtasks_done}/${t.subtasks} subtasks`];
  return `- [${t.status === 'done' ? 'x' : ' '}] ${parts.filter(Boolean).join(' · ')}`;
}

function inlineMarkdown(parts) {
  return parts
    .map((part) => {
      if (part.math !== undefined) return `$${part.math}$`;
      if (part.link) return `[[${part.text}]]`;
      if (part.atom) return part.text;
      const marks = part.marks ?? {};
      let text = part.text;
      if (marks.code) text = `\`${text}\``;
      if (marks.bold) text = `**${text}**`;
      if (marks.italic) text = `*${text}*`;
      if (marks.strike) text = `~~${text}~~`;
      if (marks.link?.href) text = `[${text}](${marks.link.href})`;
      return text;
    })
    .join('');
}
