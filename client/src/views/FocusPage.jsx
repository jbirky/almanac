import { BODY_FIELD, NOTE_BOX, fullDay, journalId, shortDay } from '@almanac/shared';
import { BoxEditor, useBoxesById } from '../components/editor/BoxEditor.jsx';
import { useBodyDoc } from '../components/editor/NoteEditor.jsx';
import { PinIcon } from '../components/icons.jsx';
import { colorProps } from '../lib/color.js';
import { exitFocus } from '../lib/focus.js';
import { useQuery } from '../lib/hooks.js';

// Focus mode (lib/focus.js): notes box `id` alone, to read and write in with nothing else in
// view; the left panel is put away too. The box is in `day`'s journal, or pinned to it from an
// earlier day's.
export function FocusPage({ day, today, id }) {
  const pins = useQuery('pinnedBoxes', [day]);
  const labels = useQuery('labels');
  if (!pins) return <article className="day-page focus-page" aria-busy="true" />;
  const from = pins.find((p) => p.box === id)?.date ?? null;
  return <FocusedBox key={from ?? day} date={from ?? day} pinned={from !== null} day={day} today={today} id={id} labels={labels ?? []} />;
}

function FocusedBox({ date, pinned, day, today, id, labels }) {
  const noteId = journalId(date);
  const doc = useBodyDoc(noteId);
  const [box] = useBoxesById(doc, [id]);
  // Read from the journal itself, so the box isn't called missing before useBoxesById has looked.
  const missing = doc && !box && !doc.getXmlFragment(BODY_FIELD).toArray().some((n) => n.nodeName === NOTE_BOX && n.getAttribute('id') === id);
  const label = labels.find((l) => l.id === box?.getAttribute('label')) ?? null;
  const name = label?.name ?? 'Notes';
  return (
    <article className="day-page focus-page" aria-label={`${name}, in focus`}>
      <header className="focus-header">
        <p className="kicker">{fullDay(day, today)}</p>
        <button className="focus-exit" onClick={() => exitFocus(day, id)} title="Show everything again (Esc)">
          Exit focus
        </button>
      </header>
      {box ? (
        <div className={`note-box in-focus${label ? '' : ' unlabeled'}`} data-box-id={id} {...colorProps(label?.color)}>
          {(label || pinned) && (
            <div className="note-box-header">
              {label && (
                <span className="label-chip">
                  <span className="label-dot" aria-hidden="true" />
                  {label.name}
                </span>
              )}
              {pinned && (
                <span className="pinned-from">
                  <PinIcon />
                  Pinned from {shortDay(date, today)}
                </span>
              )}
            </div>
          )}
          {/* Emptied here, it stays: Backspace takes a box out only in its day's journal. */}
          <BoxEditor box={box} noteId={noteId} day={date} label={`${name}, ${fullDay(date, today)}`} onRemove={() => {}} autoFocus />
        </div>
      ) : (
        missing && <p className="empty">That notes box isn’t on {fullDay(date, today)} any more.</p>
      )}
    </article>
  );
}
