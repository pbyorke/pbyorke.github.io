import * as core from './core.js';
import { openStore } from './store.js';

const $ = id => document.getElementById(id);

/** Builds an element. Text from the database only ever goes in as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c !== null && c !== false));
  return node;
}
const button = (label, onclick, props = {}, ...more) => el('button', { type: 'button', onclick, ...props }, label, ...more);

const today = () => core.dayKey(new Date());
const state = { day: today(), followsToday: true, entries: [], people: [], motd: '', dayMOTDs: {}, loaded: false };
let store;
/** Redraws the open panel when live data changes, if that panel shows any. */
let refreshPanel = null;

// ---- Board ----

function show(day) {
  state.day = day;
  state.followsToday = day === today();
  render();
}

function refreshClock() {
  if (state.day === today()) state.followsToday = true;
  if (state.followsToday) state.day = today();
  render();
}

function render() {
  $('date').textContent = core.dayDate(state.day)
    .toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  for (const [id, message] of [['daymotd', dayMOTD(state.day)], ['motd', state.motd]]) {
    $(id).textContent = core.motdLines(message).join('\n');
    $(id).hidden = !message;
  }
  const now = today();
  const live = state.entries.filter(e => !core.isExpired(e, now));
  $('board').replaceChildren(...core.boardGroups(state.day, live, state.people).map(group =>
    el('section', {},
      el('h2', {}, button(group.person?.name ?? 'Everyone', () => openUpcoming(group.person), { className: 'link' })),
      ...group.entries.map(entry => button('', () => openEntry(entry), { className: rowClass(entry) }, ...rowContent(entry, shownText(entry)))))));
}

// Cancelled keeps its red line even when it is also finished.
const rowClass = entry => (entry.cancelled ? 'row cancelled'
  : core.isFinished(entry, new Date()) ? 'row finished' : 'row');

/** "a|b" shows as two lines (.text keeps newlines). */
const shownText = entry => core.listItems(entry.text).join('\n');

const rowContent = (entry, text) => [
  el('span', { className: 'time' }, core.timeDisplay(entry)),
  el('span', { className: 'text' }, text),
];

const dayMOTD = day => state.dayMOTDs[day] ?? '';

// ---- Panels ----

function openPanel(...content) {
  refreshPanel = null;
  $('panel').replaceChildren(...content);
  if (!$('panel').open) $('panel').showModal();
  $('panel').scrollTop = 0;
}
const closePanel = () => $('panel').close();

/** A question on top of the panel. Resolves true when confirmed. */
function confirmAction(title, message, action) {
  const box = $('confirm');
  return new Promise(resolve => {
    box.returnValue = '';
    box.onclose = () => resolve(box.returnValue === 'yes');
    box.replaceChildren(
      el('h2', {}, title),
      message ? el('p', {}, message) : null,
      el('div', { className: 'actions' },
        button('Cancel', () => box.close()),
        button(action, () => box.close('yes'), { className: 'danger' })));
    box.showModal();
  });
}

function timeSelects(label, value, onChange) {
  const [hour, minute] = value.split(':').map(Number);
  const pad = n => String(n).padStart(2, '0');
  const select = (name, values, current) => {
    const node = el('select', { ariaLabel: `${label} ${name}` },
      ...values.map(v => el('option', { value: pad(v), selected: v === current }, pad(v))));
    node.onchange = () => onChange(`${hours.value}:${minutes.value}`);
    return node;
  };
  const hours = select('hour', Array.from({ length: 24 }, (_, i) => i), hour);
  const minutes = select('minute', core.minuteChoices(minute), minute);
  return el('div', { className: 'field' }, el('span', {}, label), el('span', {}, hours, ' : ', minutes));
}

function check(label, checked, onChange) {
  const box = el('input', { type: 'checkbox', checked });
  box.onchange = () => onChange(box.checked);
  return el('label', { className: 'check' }, box, label);
}

function dateField(label, value, onChange) {
  const input = el('input', { type: 'date', value, required: true });
  input.onchange = () => onChange(input.value);
  return el('label', { className: 'field' }, el('span', {}, label), input);
}

/** Opens the form for an entry, a new one (null), or a new copy of the given draft. */
function openEntry(entry, copyOf, carried) {
  const draft = copyOf ? { ...copyOf, personIDs: [...copyOf.personIDs], cancelled: false } : {
    text: entry?.text ?? '',
    start: entry?.start ?? state.day,
    end: entry?.end ?? state.day,
    several: !!entry && entry.start !== entry.end,
    time: entry?.time ?? 'allDay',
    endTime: entry?.endTime,
    personIDs: [...(entry?.personIDs ?? [])],
    cancelled: !!entry?.cancelled,
  };
  const text = el('textarea', { rows: 2, value: draft.text, placeholder: "What's happening?", ariaLabel: "What's happening?" });
  text.oninput = () => { draft.text = text.value; };
  const when = el('div', { className: 'group' });
  // Each box remembers what it was filled with, so only a changed one is written.
  const staying = { opened: carried?.staying.opened ?? state.motd };
  staying.box = motdBox(carried?.staying.text ?? staying.opened, 'Message that stays');
  const note = { opened: carried?.note.opened ?? dayMOTD(draft.start) };
  note.box = motdBox(carried?.note.text ?? note.opened, 'Message for this date');
  note.unseen = carried?.note.unseen ?? false;
  const noteHeading = el('h3', { className: 'daymessage' });
  const nameNote = () => {
    noteHeading.textContent = `Message for ${core.dayDate(draft.start)
      .toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}`;
  };
  nameNote();
  const moveNote = () => {
    if (!core.isDayKey(draft.start)) return;
    const moved = core.moveBox(note.box.value, note.opened, dayMOTD(draft.start));
    note.box.value = moved.text;
    note.opened = moved.opened;
    note.unseen = moved.unseen;
    nameNote();
  };
  const error = el('p', { className: 'error', role: 'alert' });

  // Only the date and time rows change shape, so only they are redrawn.
  const drawWhen = () => when.replaceChildren(...[
    dateField('Date', draft.start, v => { draft.start = v; moveNote(); drawWhen(); }),
    check('Several days', draft.several, on => { draft.several = on; if (draft.end < draft.start) draft.end = draft.start; drawWhen(); }),
    draft.several && dateField('Until', draft.end < draft.start ? draft.start : draft.end, v => { draft.end = v; }),
    check('All day', draft.time === 'allDay', on => { draft.time = on ? 'allDay' : '09:00'; drawWhen(); }),
    draft.time !== 'allDay' && timeSelects('Starts', draft.time, v => { draft.time = v; }),
    draft.time !== 'allDay' && check('End time', draft.endTime !== undefined,
      on => { draft.endTime = on ? core.defaultEndTime(draft.time) : undefined; drawWhen(); }),
    draft.time !== 'allDay' && draft.endTime !== undefined && timeSelects('Ends', draft.endTime, v => { draft.endTime = v; }),
  ].filter(Boolean));
  drawWhen();

  const save = event => {
    event.preventDefault();
    const made = {
      id: entry?.id ?? crypto.randomUUID().toUpperCase(),
      text: draft.text.trim(),
      start: draft.start,
      end: draft.several ? (draft.end < draft.start ? draft.start : draft.end) : draft.start,
      time: draft.time,
      ...(draft.time !== 'allDay' && draft.endTime !== undefined ? { endTime: draft.endTime } : {}),
      personIDs: draft.personIDs,
      createdAt: entry?.createdAt ?? new Date(),
      ...(draft.cancelled ? { cancelled: true } : {}),
    };
    const newStaying = core.changedMOTD(staying.box.value, staying.opened);
    const newNote = core.changedBox(note.box.value, note.opened, note.unseen);
    const problem = core.entryError(made) ?? newStaying?.error ?? newNote?.error;
    if (problem) { error.textContent = problem; error.scrollIntoView({ block: 'nearest' }); return; }
    store.save(made);
    if (newStaying) store.setMOTD(newStaying.text);
    if (newNote) store.setDayMOTD(made.start, newNote.text);
    closePanel();
    // If it is not on the day being viewed, show its first day so you see it landed.
    if (!core.covers(made, state.day)) show(made.start);
  };

  openPanel(el('form', { onsubmit: save, noValidate: true },
    el('h2', {}, copyOf ? 'Copy of entry' : entry ? 'Edit entry' : 'New entry'),
    text,
    entry ? check('Cancelled', draft.cancelled, on => { draft.cancelled = on; }) : null,
    when,
    el('div', { className: 'group' },
      el('h3', {}, 'People'),
      ...core.sortedPeople(state.people).map(person => check(person.name, draft.personIDs.includes(person.id), on => {
        draft.personIDs = draft.personIDs.filter(id => id !== person.id);
        if (on) draft.personIDs.push(person.id);
      })),
      el('p', { className: 'hint' }, 'No one checked means everyone.')),
    el('div', { className: 'group' },
      noteHeading,
      note.box,
      el('h3', { className: 'staying' }, 'Message that stays'),
      staying.box,
      el('p', { className: 'hint' }, 'Messages show at the top. Use | for a new line.')),
    error,
    el('div', { className: 'actions' },
      entry ? button('Delete', async () => {
        if (await confirmAction('Are you sure?', null, 'Delete entry')) { store.remove(entry.id); closePanel(); }
      }, { className: 'danger' }) : null,
      entry ? button('Duplicate', () => openEntry(null, draft, {
        staying: { text: staying.box.value, opened: staying.opened },
        note: { text: note.box.value, opened: note.opened, unseen: note.unseen },
      }), { className: 'first' }) : null,
      button('Cancel', closePanel),
      el('button', { type: 'submit', className: 'primary' }, 'Save'))));
}

const motdBox = (value, label) => el('textarea', { rows: 2, value, placeholder: label, ariaLabel: label });

/** Changes or clears the viewed day's message and the staying one, without needing an entry. */
function openMOTD() {
  const day = state.day;
  const openedNote = dayMOTD(day);
  const openedStaying = state.motd;
  const note = motdBox(openedNote, 'Message for this date');
  const staying = motdBox(openedStaying, 'Message that stays');
  const error = el('p', { className: 'error', role: 'alert' });
  const save = event => {
    event.preventDefault();
    // Untouched boxes write nothing, so they can't overwrite a newer message.
    const newNote = core.changedMOTD(note.value, openedNote);
    const newStaying = core.changedMOTD(staying.value, openedStaying);
    const problem = newNote?.error ?? newStaying?.error;
    if (problem) { error.textContent = problem; return; }
    if (newNote) store.setDayMOTD(day, newNote.text);
    if (newStaying) store.setMOTD(newStaying.text);
    closePanel();
  };
  const title = core.dayDate(day).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const section = (heading, className, box) => el('div', { className: 'group' },
    el('h3', { className }, heading), box, button('Clear', () => { box.value = ''; }, { className: 'danger' }));
  openPanel(el('form', { onsubmit: save },
    el('h2', {}, 'Messages'),
    section(`Only ${title}`, 'daymessage', note),
    section('Stays until cleared', 'staying', staying),
    el('p', { className: 'hint' }, 'Use | for a new line.'),
    error,
    el('div', { className: 'actions' },
      button('Cancel', closePanel),
      el('button', { type: 'submit', className: 'primary' }, 'Save'))));
}

function openPeople() {
  const list = el('div', { className: 'group' });
  const name = el('input', { placeholder: 'Add a name', ariaLabel: 'Add a name', autocomplete: 'off' });
  const error = el('p', { className: 'error', role: 'alert' });

  const drawList = () => list.replaceChildren(...core.sortedPeople(state.people).map(person =>
    el('div', { className: 'field' },
      button(person.name, () => openUpcoming(person, openPeople), { className: 'link' }),
      button('Remove', async () => {
        const count = core.planRemoval(person.id, state.entries).deleteEntryIDs.length;
        const message = count === 0 ? 'No entries will be deleted.'
          : `${count} ${count === 1 ? 'entry' : 'entries'} only for ${person.name} will be deleted. This can't be undone.`;
        // Planned again after the answer, in case something changed meanwhile.
        if (await confirmAction(`Remove ${person.name}?`, message, `Remove ${person.name}`)) {
          store.removePerson(core.planRemoval(person.id, state.entries));
        }
      }, { className: 'danger' }))));

  const add = event => {
    event.preventDefault();
    const result = core.checkName(name.value, state.people);
    error.textContent = result.error ?? '';
    if (result.error) return;
    store.addPerson(result.name);
    name.value = '';
  };

  openPanel(
    el('h2', {}, 'People'),
    list,
    el('form', { onsubmit: add, className: 'field' }, name, el('button', { type: 'submit' }, 'Add')),
    error,
    el('div', { className: 'actions' }, button('Done', closePanel)));
  drawList();
  refreshPanel = drawList;
}

function openUpcoming(person, back) {
  const list = el('div', { className: 'group' });
  const dayText = key => core.dayDate(key)
    .toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

  const drawList = () => {
    const items = core.upcomingItems(person?.id ?? null, today(), state.entries);
    if (!items.length) { list.replaceChildren(el('p', {}, 'Nothing coming up.')); return; }
    list.replaceChildren(...items.map(({ entry, day }) => {
      const when = entry.end === entry.start ? dayText(entry.start) : `${dayText(entry.start)} – ${dayText(entry.end)}`;
      return button('', () => { show(day); closePanel(); }, { className: 'upcoming' },
        el('strong', {}, when),
        el('span', { className: rowClass(entry) }, ...rowContent(entry,
          person && entry.personIDs.length === 0 ? `${shownText(entry)} (everyone)` : shownText(entry))));
    }));
  };

  openPanel(
    el('h2', {}, `${person?.name ?? 'Everyone'}: coming up`),
    list,
    el('div', { className: 'actions' },
      back ? button('‹ Back', back, { className: 'first' }) : null,
      button('Close', closePanel)));
  drawList();
  refreshPanel = drawList;
}

/** 0 = Sunday, from the browser's region where it says. */
function firstWeekday() {
  try {
    const locale = new Intl.Locale(navigator.language);
    return ((locale.getWeekInfo?.() ?? locale.weekInfo).firstDay) % 7;
  } catch { return 0; }
}

function openCalendar() {
  let month = state.day;
  const body = el('div', {});
  const first = firstWeekday();
  const draw = () => {
    const names = Array.from({ length: 7 }, (_, i) =>
      new Date(2026, 0, 4 + ((first + i) % 7)).toLocaleDateString(undefined, { weekday: 'narrow' }));
    body.replaceChildren(
      el('div', { className: 'month' },
        button('‹', () => { month = core.addMonths(month, -1); draw(); }, { ariaLabel: 'Previous month' }),
        el('h2', {}, core.dayDate(month).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })),
        button('›', () => { month = core.addMonths(month, 1); draw(); }, { ariaLabel: 'Next month' })),
      el('div', { className: 'grid' },
        ...names.map(n => el('span', { className: 'weekday' }, n)),
        ...core.monthGrid(month, first).map(day => day === null ? el('span') :
          button(String(core.dayDate(day).getDate()), () => { show(day); closePanel(); },
            { className: [day === today() && 'today', day === state.day && 'shown'].filter(Boolean).join(' ') }))));
  };
  draw();
  openPanel(el('div', { className: 'actions spread' },
    button('Today', () => { show(today()); closePanel(); }), button('Close', closePanel)), body);
}

// ---- Wiring ----

$('date').onclick = openCalendar;
$('today').onclick = () => show(today());
$('previous').onclick = () => show(core.addDays(state.day, -1));
$('next').onclick = () => show(core.addDays(state.day, 1));
$('add').onclick = () => openEntry(null);
$('people').onclick = openPeople;
$('motd').onclick = openMOTD;
$('daymotd').onclick = openMOTD;
// The close event arrives late, so the panel may already be open again.
$('panel').addEventListener('close', () => {
  if ($('panel').open) return;
  refreshPanel = null;
  $('panel').replaceChildren();
});

document.addEventListener('keydown', event => {
  if ($('panel').open || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === 'ArrowLeft') show(core.addDays(state.day, -1));
  if (event.key === 'ArrowRight') show(core.addDays(state.day, 1));
});

let touch = null;
document.addEventListener('touchstart', e => {
  touch = e.touches.length === 1 && !$('panel').open ? e.touches[0] : null;
}, { passive: true });
document.addEventListener('touchend', e => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.clientX;
  const dy = e.changedTouches[0].clientY - touch.clientY;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 2) show(core.addDays(state.day, dx < 0 ? 1 : -1));
}, { passive: true });

const cleanUp = () => store.deleteExpired(today()).catch(e => console.error('Cleanup failed', e));
let hiddenSince = null;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenSince = Date.now(); return; }
  if (!store) return;
  // Coming back opens on today; a quick glance at another tab keeps your place.
  if (hiddenSince && Date.now() - hiddenSince > 60_000) show(today()); else refreshClock();
  cleanUp();
});

render();
try {
  store = openStore();
  store.watchEntries(entries => {
    state.entries = entries; state.loaded = true; $('status').textContent = '';
    render(); refreshPanel?.();
  });
  store.watchMOTD(motd => { state.motd = motd; render(); });
  store.watchDayMOTDs(messages => { state.dayMOTDs = messages; render(); });
  store.watchPeople(people => { state.people = people; render(); refreshPanel?.(); });
  cleanUp();
  setInterval(refreshClock, 30_000);
  setTimeout(() => { if (!state.loaded) $('status').textContent = 'offline'; }, 5000);
} catch (error) {
  $('status').textContent = error.message;
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('Offline copy unavailable', e));
