import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../js/core.js';

const entry = (o = {}) => ({ id: 'a', text: 'x', start: '2026-12-14', end: '2026-12-14',
  time: 'allDay', personIDs: [], createdAt: new Date(0), ...o });
const people = [{ id: 'm', name: 'Mom' }, { id: 'a', name: 'aiden' }, { id: 'd', name: 'Dad' }];

test('day keys', () => {
  assert.equal(c.dayKey(new Date(2026, 11, 14, 23, 59)), '2026-12-14');
  assert.equal(c.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(c.addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(c.isDayKey('2026-02-29'), false);
  assert.equal(c.isDayKey('2026-2-09'), false);
});

test('groups: people A-Z, all headings kept, Everyone only when it has entries', () => {
  const tagged = c.boardGroups('2026-12-14', [entry({ personIDs: ['m', 'd'] })], people);
  assert.deepEqual(tagged.map(g => g.person?.name), ['aiden', 'Dad', 'Mom']);
  assert.deepEqual(tagged.map(g => g.entries.length), [0, 1, 1]);
  const withFamily = c.boardGroups('2026-12-14', [entry({ id: 'x' })], people);
  assert.deepEqual(withFamily.map(g => g.person?.name), [undefined, 'aiden', 'Dad', 'Mom']);
  assert.deepEqual(withFamily.map(g => g.entries.length), [1, 0, 0, 0]);
});

test('order: all day, then start time, then oldest', () => {
  const list = [entry({ id: '1', time: '14:00' }), entry({ id: '2', time: '09:00', createdAt: new Date(5) }),
    entry({ id: '3' }), entry({ id: '4', time: '09:00' })];
  assert.deepEqual(c.boardGroups('2026-12-14', list, [])[0].entries.map(e => e.id), ['3', '4', '2', '1']);
});

test('ranges cover every day; an entry is kept 31 days after the end', () => {
  const e = entry({ start: '2026-12-10', end: '2026-12-12' });
  assert.equal(c.covers(e, '2026-12-11'), true);
  assert.equal(c.covers(e, '2026-12-13'), false);
  assert.equal(c.isExpired(e, '2027-01-12'), false);
  assert.equal(c.isExpired(e, '2027-01-13'), true);
  assert.deepEqual(c.expireAt(e), new Date(2027, 0, 13));
});

test('removing a person deletes sole entries and untags shared ones', () => {
  const plan = c.planRemoval('m', [entry({ id: '1', personIDs: ['m'] }),
    entry({ id: '2', personIDs: ['m', 'd'] }), entry({ id: '3' })]);
  assert.deepEqual(plan.deleteEntryIDs, ['1']);
  assert.deepEqual(plan.updated, [{ id: '2', personIDs: ['d'] }]);
});

test('entry validation', () => {
  const ok = entry({ text: '  Dentist ' });
  assert.equal(c.entryError(ok), null);
  assert.match(c.entryError(entry({ text: '  ' })), /What's happening/);
  assert.match(c.entryError(entry({ text: 'y'.repeat(201) })), /200/);
  assert.match(c.entryError(entry({ end: '2026-12-13' })), /end date/);
  assert.match(c.entryError(entry({ time: '10:00', endTime: '10:00' })), /after the start/);
  assert.match(c.entryError(entry({ endTime: '10:00' })), /needs a start/);
});

test('person names', () => {
  assert.deepEqual(c.checkName(' Gran ', people), { name: 'Gran' });
  assert.ok(c.checkName('  ', people).error);
  assert.ok(c.checkName('MOM', people).error);
});

test('stored form round-trips and rejects malformed documents', () => {
  const e = entry({ time: '09:00', endTime: '10:30' });
  const fields = c.encodeEntry(e);
  assert.equal(fields.id, undefined);
  assert.deepEqual(c.decodeEntry('a', fields), e);
  assert.equal('endTime' in c.encodeEntry(entry()), false);
  for (const bad of [{ personIDs: undefined }, { time: '9:00' }, { start: 'soon' }, { endTime: 'late' }, { createdAt: null }]) {
    assert.equal(c.decodeEntry('a', { ...fields, ...bad }), null);
  }
});

test('end time defaults to an hour later, capped late in the day', () => {
  assert.equal(c.defaultEndTime('09:05'), '10:05');
  assert.equal(c.defaultEndTime('23:10'), '23:55');
  assert.equal(c.defaultEndTime('23:55'), '23:59');
  assert.equal(c.minuteChoices(7).includes(7), true);
  assert.equal(c.minuteChoices(5).length, 12);
});

test('coming up: own plus everyone items, from today, soonest first', () => {
  const list = [entry({ id: 'old', end: '2026-12-13', start: '2026-12-13' }),
    entry({ id: 'running', start: '2026-12-10', end: '2026-12-20', personIDs: ['m'] }),
    entry({ id: 'later', start: '2026-12-16', end: '2026-12-16' }),
    entry({ id: 'dad', personIDs: ['d'] })];
  const mine = c.upcomingItems('m', '2026-12-14', list);
  assert.deepEqual(mine.map(i => [i.entry.id, i.day]), [['running', '2026-12-14'], ['later', '2026-12-16']]);
  assert.deepEqual(c.upcomingItems(null, '2026-12-14', list).map(i => i.entry.id), ['later']);
});

test('month grid pads to the first weekday', () => {
  const sunday = c.monthGrid('2026-12-14', 0);
  assert.equal(sunday.indexOf('2026-12-01'), 2);
  assert.equal(sunday.length, 2 + 31);
  assert.equal(c.monthGrid('2026-12-14', 1).indexOf('2026-12-01'), 1);
  assert.equal(c.addMonths('2026-12-31', 2), '2027-02-01');
});

test('cancelled: stored only when true, a missing field means not, a non-boolean is malformed', () => {
  assert.equal('cancelled' in c.encodeEntry(entry()), false);
  assert.equal(c.encodeEntry(entry({ cancelled: true })).cancelled, true);
  const stored = c.encodeEntry(entry({ cancelled: true }));
  assert.equal(c.decodeEntry('a', stored).cancelled, true);
  assert.equal(c.decodeEntry('a', c.encodeEntry(entry())).cancelled, undefined);
  assert.equal(c.decodeEntry('a', { ...stored, cancelled: 'yes' }), null);
});

test('finished: all day ends with its last day', () => {
  const e = entry({ start: '2026-12-15', end: '2026-12-15' });
  assert.equal(c.isFinished(e, new Date(2026, 11, 15, 23, 59)), false);
  assert.equal(c.isFinished(e, new Date(2026, 11, 16, 0, 0)), true);
});

test('finished: timed with an end time finishes at the end', () => {
  const e = entry({ start: '2026-12-15', end: '2026-12-15', time: '09:00', endTime: '10:30' });
  assert.equal(c.isFinished(e, new Date(2026, 11, 15, 10, 29)), false);
  assert.equal(c.isFinished(e, new Date(2026, 11, 15, 10, 30)), true);
});

test('finished: timed without an end time finishes at the start', () => {
  const e = entry({ start: '2026-12-15', end: '2026-12-15', time: '16:00' });
  assert.equal(c.isFinished(e, new Date(2026, 11, 15, 15, 59)), false);
  assert.equal(c.isFinished(e, new Date(2026, 11, 15, 16, 0)), true);
});

test('finished: a range is judged on its last day only', () => {
  const e = entry({ start: '2026-12-14', end: '2026-12-16' });
  assert.equal(c.isFinished(e, new Date(2026, 11, 15, 12, 0)), false);
  assert.equal(c.isFinished(e, new Date(2026, 11, 17, 0, 0)), true);
});

test('finished: past days are finished', () => {
  assert.equal(c.isFinished(entry({ start: '2026-12-01', end: '2026-12-01' }), new Date(2026, 11, 15, 12, 0)), true);
});

test('list items: pipes split, spaces trimmed, empties dropped', () => {
  assert.deepEqual(c.listItems('a|b'), ['a', 'b']);
  assert.deepEqual(c.listItems('a | b'), ['a', 'b']);
  assert.deepEqual(c.listItems('a||b|'), ['a', 'b']);
  assert.deepEqual(c.listItems('|'), ['|']);
  assert.deepEqual(c.listItems('plain'), ['plain']);
  assert.deepEqual(c.listItems('  plain '), ['  plain ']);
});

test('Everyone uses one time order and is not repeated under people', () => {
  const list = [entry({ id: 'late', time: '15:00' }), entry({ id: 'noon', time: '12:00' }),
    entry({ id: 'early', time: '09:00' }), entry({ id: 'allday' }), entry({ id: 'mine', personIDs: ['d'] })];
  const groups = c.boardGroups('2026-12-14', list, people);
  assert.equal(groups[0].person, null);
  assert.deepEqual(groups[0].entries.map(e => e.id), ['allday', 'early', 'noon', 'late']);
  assert.deepEqual(groups.find(g => g.person?.name === 'Dad').entries.map(e => e.id), ['mine']);
});

test('with no people Everyone shows even when empty', () => {
  assert.deepEqual(c.boardGroups('2026-12-14', [], []).map(g => [g.person, g.entries.length]), [[null, 0]]);
});

test('with no people Everyone still shows; removed-person entries stay hidden', () => {
  const none = c.boardGroups('2026-12-14', [entry({ id: '1' })], []);
  assert.deepEqual(none.map(g => [g.person, g.entries.length]), [[null, 1]]);
  const gone = c.boardGroups('2026-12-14', [entry({ personIDs: ['gone'] })], people);
  assert.ok(gone.every(g => g.entries.length === 0));
});

test('message of the day: trimmed, 200 at most, written only when the box changed', () => {
  assert.deepEqual(c.checkMOTD('  Hi \n'), { text: 'Hi' });
  assert.deepEqual(c.checkMOTD('   '), { text: '' });
  assert.equal(c.checkMOTD('a'.repeat(200)).text.length, 200);
  assert.match(c.checkMOTD('a'.repeat(201)).error, /200/);
  assert.equal(c.changedMOTD('Hi', 'Hi'), null);
  assert.deepEqual(c.changedMOTD('Bye', 'Hi'), { text: 'Bye' });
  assert.deepEqual(c.changedMOTD('', 'Hi'), { text: '' });
  assert.equal(c.decodeMOTD({ text: 'Hi' }), 'Hi');
  assert.equal(c.decodeMOTD({ text: 5 }), '');
  assert.equal(c.decodeMOTD(undefined), '');
});

test('message of the day shows six lines at most, losing nothing', () => {
  assert.deepEqual(c.motdLines('a|b'), ['a', 'b']);
  assert.deepEqual(c.motdLines('a|b|c|d|e|f|g|h'), ['a', 'b', 'c', 'd', 'e', 'f, g, h']);
});

test('a message box follows its date unless typed in', () => {
  assert.equal(c.changedMOTD('Monday', 'Monday'), null);
  assert.deepEqual(c.moveBox('Monday', 'Monday', 'Tuesday'), { text: 'Tuesday', opened: 'Tuesday', unseen: false });
  assert.deepEqual(c.moveBox('Typed', 'Monday', 'Tuesday'), { text: 'Typed', opened: 'Tuesday', unseen: true });
});

test('day messages are kept 31 days', () => {
  assert.deepEqual(c.expiredMessageDays(['2026-11-09', '2026-11-10', '2026-12-20'], '2026-12-11'), ['2026-11-09']);
});

test('an emptied box never deletes a message that was not seen', () => {
  assert.deepEqual(c.moveBox('', 'Dentist', 'Trash day'), { text: 'Trash day', opened: 'Trash day', unseen: false });
  const moved = c.moveBox('Note', '', 'Trash day');
  assert.equal(c.changedBox('', moved.opened, moved.unseen), null);
  assert.deepEqual(c.changedBox('', 'Trash day', false), { text: '' });
  assert.deepEqual(c.changedBox('Note', 'Trash day', true), { text: 'Note' });
});

test('the oldest pickable message day is still kept', () => {
  assert.equal(c.earliestMessageDay('2026-12-11'), '2026-11-10');
  assert.deepEqual(c.expiredMessageDays(['2026-11-10'], '2026-12-11'), []);
});

test('an emptied box shows the message it has not shown yet', () => {
  assert.equal(c.revealedText('', 'Trash day', true), 'Trash day');
  assert.equal(c.revealedText('', 'Trash day', false), null);
  assert.equal(c.revealedText('Note', 'Trash day', true), null);
  assert.equal(c.revealedText('', '', true), null);
});
