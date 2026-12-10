import { useCallback, useEffect, useRef, useState } from 'react';
import { localDate } from '@almanac/shared';
import { Notices } from './components/Notices.jsx';
import { PANEL, Splitter } from './components/Splitter.jsx';
import { ViewSwitch } from './components/ViewSwitch.jsx';
import { DayPage } from './views/DayPage.jsx';
import { FocusPage } from './views/FocusPage.jsx';
import { LabelPage, pickLabel } from './views/LabelPage.jsx';
import { Overview } from './views/Overview.jsx';
import { SettingsPage } from './views/SettingsPage.jsx';
import { exitFocus } from './lib/focus.js';
import { navigate, useQuery, useRoute, useToday } from './lib/hooks.js';
import { startWidget } from './lib/widget.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// The left panel's width is this browser's own: kept in its storage, not synced.
const WIDTH_KEY = 'almanac.panelWidth';

function savedWidth() {
  try {
    const width = Number(localStorage.getItem(WIDTH_KEY));
    return width >= PANEL.min ? width : PANEL.initial;
  } catch {
    return PANEL.initial;
  }
}

const isTyping = (el) => el instanceof Element && el.closest('input, textarea, [contenteditable="true"]') !== null;

// Two panels: the calendar and open tasks on the left, the journal on the right, either one
// day (#/2026-10-20, or today without one) or one label's boxes across days (#/label/<id>, or
// the label used most recently without one); or the settings (#/settings) in its place. On a phone only the journal fits, and the left
// panel slides over it on demand. In focus mode (#/2026-10-20?focus=<box id>) one notes box has
// the whole window, the left panel put away.
export function App() {
  const today = useToday();
  const { parts, params } = useRoute();
  const view = { label: 'label', settings: 'settings' }[parts[0]] ?? 'day';
  const labels = useQuery('labels');
  const label = view === 'label' ? pickLabel(labels, parts[1] && decodeURIComponent(parts[1])) : null;
  const routeDay = DATE.test(parts[0] ?? '') ? parts[0] : today;
  // Where each side of the view switch goes back to.
  const [lastDay, setLastDay] = useState(routeDay);
  const [lastLabel, setLastLabel] = useState(null);
  if (view === 'day' && routeDay !== lastDay) setLastDay(routeDay);
  if (label && label.id !== lastLabel) setLastLabel(label.id);
  const day = view === 'day' ? routeDay : lastDay;
  // A link opens a day at a box, or a backlink at the link (#/2026-10-20?box=<id>, ?link=<id>).
  const focus = params.get('box') ? { box: params.get('box') } : params.get('link') ? { link: params.get('link') } : null;
  const focusBox = view === 'day' ? params.get('focus') : null;
  // For the keys: the box in focus mode, if any, and its page's day.
  const focusMode = useRef(null);
  focusMode.current = focusBox ? { day, id: focusBox } : null;
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [panelWidth, setPanelWidth] = useState(savedWidth);
  const addRef = useRef(null);
  const searchRef = useRef(null);

  const select = useCallback(
    (date) => {
      navigate(date === today ? '/' : `/${date}`);
      setOverviewOpen(false);
    },
    [today],
  );

  // Opens the left panel (a no-op on a wide screen) and focuses something in it.
  const showOverview = useCallback((focus) => {
    setOverviewOpen(true);
    requestAnimationFrame(() => focus()?.focus());
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      const focusing = focusMode.current;
      // In focus mode the left panel is put away, so its keys wait until Esc leaves it.
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        // Not one the notes took, to link the text selected in them.
        if (focusing || e.defaultPrevented) return;
        e.preventDefault();
        showOverview(() => addRef.current);
      } else if (e.key === '/' && !isTyping(e.target)) {
        if (focusing) return;
        e.preventDefault();
        showOverview(() => searchRef.current);
      } else if (e.key === 'Escape') {
        // Not an Esc that closes a picker or stops editing a formula, from that one's own field.
        // (ProseMirror marks every Esc in the notes as handled, so that can't tell.)
        if (focusing && !(e.target instanceof Element && e.target.closest('input, textarea, select'))) exitFocus(focusing.day, focusing.id);
        setOverviewOpen(false);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [showOverview]);

  // The Android app's Today widget: its + opens the task box, and a task in it opens its day.
  useEffect(
    () =>
      startWidget({
        onOpen: ({ place, date }) => {
          if (place === 'add') showOverview(() => addRef.current);
          else if (date) navigate(date === localDate() ? '/' : `/${date}`);
        },
      }),
    [showOverview],
  );

  const showCalendar = () => showOverview(() => document.querySelector('.heatmap .cell[aria-current]'));
  const views = (
    <ViewSwitch
      view={view}
      dayHref={day === today ? '#/' : `#/${day}`}
      labelHref={lastLabel ? `#/label/${encodeURIComponent(lastLabel)}` : '#/label'}
    />
  );

  const keepWidth = (width) => {
    setPanelWidth(width);
    try {
      localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      // Storage unavailable: the width lasts until the page reloads.
    }
  };

  return (
    <div className={`app${overviewOpen ? ' overview-open' : ''}${focusBox ? ' focus-mode' : ''}`} style={{ '--panel-width': `${panelWidth}px` }}>
      <Overview
        day={day}
        today={today}
        label={label}
        onSelect={select}
        onClose={() => setOverviewOpen(false)}
        addRef={addRef}
        searchRef={searchRef}
      />
      <Splitter width={panelWidth} onChange={setPanelWidth} onCommit={keepWidth} />
      <main>
        {view === 'settings' ? (
          <SettingsPage views={views} />
        ) : view === 'label' ? (
          <LabelPage
            key={label?.id}
            label={label}
            labels={labels}
            today={today}
            views={views}
            onSelect={select}
            onShowCalendar={showCalendar}
          />
        ) : focusBox ? (
          <FocusPage key={`${day}/${focusBox}`} day={day} today={today} id={focusBox} />
        ) : (
          <DayPage key={day} day={day} today={today} views={views} onSelect={select} onShowCalendar={showCalendar} focus={focus} />
        )}
      </main>
      <Notices />
    </div>
  );
}
