// The board's rules, matching the native app's WhiteboardCore package.
// A change to a rule there has to be made here too.

const pad = n => String(n).padStart(2, '0');

/** A calendar day as "yyyy-MM-dd", read in local time. */
export function dayKey(date) {
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local noon of a day key. Noon avoids midnights that do not exist on DST days. */
export function dayDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}

export function isDayKey(key) {
  return typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key) && dayKey(dayDate(key)) === key;
}

export function addDays(key, days) {
  const date = dayDate(key);
  date.setDate(date.getDate() + days);
  return dayKey(date);
}

export function addMonths(key, months) {
  const date = dayDate(key);
  return dayKey(new Date(date.getFullYear(), date.getMonth() + months, 1, 12));
}

/** Cells of the month, seven to a row; null pads up to the first weekday (0 = Sunday). */
export function monthGrid(key, firstWeekday) {
  const date = dayDate(key);
  const first = new Date(date.getFullYear(), date.getMonth(), 1, 12);
  const length = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  const padding = (first.getDay() - firstWeekday + 7) % 7;
  return [...Array(padding).fill(null),
    ...Array.from({ length }, (_, i) => addDays(dayKey(first), i))];
}

const isClock = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const isTime = s => s === 'allDay' || isClock(s);

export function timeDisplay(entry) {
  if (entry.time === 'allDay') return 'all day';
  return isClock(entry.endTime) ? `${entry.time}–${entry.endTime}` : entry.time;
}

export const covers = (entry, day) => entry.start <= day && day <= entry.end;

/** The lines an entry's text shows as: "a|b" gives ["a", "b"]. Spaces around items are trimmed and empty
 *  items dropped; text with no usable items comes back unchanged. */
export function listItems(text) {
  if (!text.includes('|')) return [text];
  const items = text.split('|').map(s => s.trim()).filter(Boolean);
  return items.length ? items : [text];
}

/** True once `now` reaches the cut-off on the entry's last day: its end time, else its start time,
 *  else (all day) the start of the next day. Past days are therefore always finished. */
export function isFinished(entry, now) {
  const [y, m, d] = entry.end.split('-').map(Number);
  const clock = isClock(entry.endTime) ? entry.endTime : entry.time;
  const cutoff = clock === 'allDay'
    ? new Date(y, m - 1, d + 1, 0, 0)
    : new Date(y, m - 1, d, Number(clock.slice(0, 2)), Number(clock.slice(3)));
  return now >= cutoff;
}

/** Order within a day: all-day, then by start time, then oldest first. */
function comesBefore(a, b) {
  const key = e => (e.time === 'allDay' ? '' : e.time);
  if (key(a) !== key(b)) return key(a) < key(b) ? -1 : 1;
  return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function sortedPeople(people) {
  return [...people].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/** Untagged entries show only in the "Everyone" group, first. It is left out on a day when it
 *  is empty, unless there are no people (then it is the only place entries can show). */
export function boardGroups(day, entries, people) {
  const today = entries.filter(e => covers(e, day)).sort(comesBefore);
  const everyone = { person: null, entries: today.filter(e => e.personIDs.length === 0) };
  if (!people.length) return [everyone];
  const perPerson = sortedPeople(people).map(person =>
    ({ person, entries: today.filter(e => e.personIDs.includes(person.id)) }));
  return everyone.entries.length ? [everyone, ...perPerson] : perPerson;
}

/** The day an entry is deleted: after it has been kept for 31 full days past its last day. */
export const expireDay = entry => addDays(entry.end, 32);
export const isExpired = (entry, today) => today >= expireDay(entry);
export function expireAt(entry) {
  const date = dayDate(expireDay(entry));
  date.setHours(0, 0, 0, 0);
  return date;
}

export function planRemoval(personID, entries) {
  const deleteEntryIDs = [];
  const updated = [];
  for (const entry of entries.filter(e => e.personIDs.includes(personID))) {
    const personIDs = entry.personIDs.filter(id => id !== personID);
    if (personIDs.length === 0) deleteEntryIDs.push(entry.id);
    else updated.push({ id: entry.id, personIDs });
  }
  return { personID, deleteEntryIDs, updated };
}

const length = text => [...new Intl.Segmenter().segment(text)].length;

/** The message to show for an unsaveable entry, or null when it is fine. */
export function entryError({ text, start, end, time, endTime }) {
  const trimmed = text.trim();
  if (!trimmed) return 'Please fill in "What\'s happening?" before saving.';
  if (length(trimmed) > 200) return 'Keep it to 200 characters or fewer.';
  if (!isDayKey(start) || !isDayKey(end)) return 'Pick a valid date.';
  if (end < start) return "The end date can't be before the start date.";
  if (!isTime(time)) return 'Pick a valid time.';
  if (endTime !== undefined) {
    if (time === 'allDay') return 'An end time needs a start time.';
    if (!isClock(endTime) || endTime <= time) return 'The end time must be after the start time.';
  }
  return null;
}

export function checkName(name, people) {
  const trimmed = name.trim();
  if (!trimmed) return { error: 'Type a name first.' };
  const same = p => p.name.localeCompare(trimmed, undefined, { sensitivity: 'accent' }) === 0;
  if (people.some(same)) return { error: 'That name is already on the list.' };
  return { name: trimmed };
}

/** The message of the day, trimmed; empty means no message. */
export function checkMOTD(text) {
  const trimmed = text.trim();
  if (trimmed.length > 200) return { error: 'Keep the message of the day to 200 characters or fewer.' };
  return { text: trimmed };
}

/** What a form should store: null if its box was not touched, so it can't overwrite a newer message. */
export const changedMOTD = (text, openedWith) => (text === openedWith ? null : checkMOTD(text));

export const decodeMOTD = data => (typeof data?.text === 'string' ? data.text : '');

/** At most six lines, so the message can't crowd out the board; extra items share the last. */
export function motdLines(text) {
  const items = listItems(text);
  return items.length > 6 ? [...items.slice(0, 5), items.slice(5).join(', ')] : items;
}

/** A form's message box now belongs to a day holding `stored`: untouched it shows that, typed text stays. */
export function moveBox(text, opened, stored) {
  const next = text === opened || !text.trim() ? stored : text;
  // unseen: the stored message is not the one on screen, so an emptied box must not delete it.
  return { text: next, opened: stored, unseen: next !== stored };
}

/** An emptied box hiding a message the user never saw shows it (this returns it), else null. */
export const revealedText = (text, opened, unseen) => (unseen && opened && !text.trim() ? opened : null);

export const changedBox = (text, opened, unseen) => (unseen && !text.trim() ? null : changedMOTD(text, opened));

/** The oldest day whose message is still kept. */
export const earliestMessageDay = today => addDays(today, -31);

/** Days whose message is as old as an expired entry. */
export const expiredMessageDays = (days, today) => days.filter(day => today >= addDays(day, 32));

/** Stored fields of an entry. endTime is left out when absent, so a whole write also clears it. */
export function encodeEntry(entry) {
  const { text, start, end, time, endTime, personIDs, createdAt } = entry;
  const fields = { text, start, end, time, personIDs, createdAt, expireAt: expireAt(entry) };
  if (endTime !== undefined) fields.endTime = endTime;
  if (entry.cancelled) fields.cancelled = true;
  return fields;
}

/** null for anything malformed. A missing personIDs is malformed, never "everyone". */
export function decodeEntry(id, f) {
  const ok = typeof f.text === 'string' && isDayKey(f.start) && isDayKey(f.end) && isTime(f.time)
    && Array.isArray(f.personIDs) && f.personIDs.every(p => typeof p === 'string')
    && f.createdAt instanceof Date && (f.endTime === undefined || isTime(f.endTime))
    && (f.cancelled === undefined || typeof f.cancelled === 'boolean');
  if (!ok) return null;
  const { text, start, end, time, endTime, personIDs, createdAt, cancelled } = f;
  return { id, text, start, end, time, ...(endTime === undefined ? {} : { endTime }), personIDs, createdAt,
    ...(cancelled ? { cancelled } : {}) };
}

export const decodePerson = (id, f) => (typeof f.name === 'string' ? { id, name: f.name } : null);

export function minuteChoices(current) {
  const steps = Array.from({ length: 12 }, (_, i) => i * 5);
  return steps.includes(current) ? steps : [...steps, current].sort((a, b) => a - b);
}

/** One hour after the start, capped at 23:55 (23:59 for a start that late). */
export function defaultEndTime(start) {
  const [hour, minute] = start.split(':').map(Number);
  return hour >= 23 ? `23:${pad(minute < 55 ? 55 : 59)}` : `${pad(hour + 1)}:${pad(minute)}`;
}

/** A person's items from today on, plus everyone's; null is the "Everyone" list. */
export function upcomingItems(personID, today, entries) {
  return entries
    .filter(e => e.end >= today && (e.personIDs.length === 0 || e.personIDs.includes(personID)))
    .map(entry => ({ entry, day: entry.start > today ? entry.start : today }))
    .sort((a, b) => (a.day === b.day ? comesBefore(a.entry, b.entry) : a.day < b.day ? -1 : 1));
}
