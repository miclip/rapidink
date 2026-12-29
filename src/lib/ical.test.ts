import { describe, it, expect } from 'vitest';
import { parseICalEvents } from './ical';

const range = { from: '2027-01-01', to: '2027-12-31' };
const cal = (...events: string[]) =>
	['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.map((e) => `BEGIN:VEVENT\n${e}\nEND:VEVENT`), 'END:VCALENDAR']
		.join('\n')
		.replace(/\n/g, '\r\n');
const dates = (text: string, r = range) => parseICalEvents(text, r).map((e) => e.date);

describe('parseICalEvents', () => {
	it('imports a single all-day event once', () => {
		const text = cal('UID:1\nDTSTART;VALUE=DATE:20270104\nDTEND;VALUE=DATE:20270105\nSUMMARY:No School');
		expect(parseICalEvents(text, range)).toEqual([{ date: '2027-01-04', title: 'No School', allDay: true }]);
	});

	it('expands a daily recurring break', () => {
		const text = cal(
			'UID:1\nDTSTART;VALUE=DATE:20270315\nDTEND;VALUE=DATE:20270316\nRRULE:FREQ=DAILY;UNTIL=20270319\nSUMMARY:Spring Break'
		);
		expect(dates(text)).toEqual(['2027-03-15', '2027-03-16', '2027-03-17', '2027-03-18', '2027-03-19']);
	});

	it('expands multi-day events with an exclusive end date', () => {
		const text = cal('UID:1\nDTSTART;VALUE=DATE:20270426\nDTEND;VALUE=DATE:20270428\nSUMMARY:No School');
		expect(dates(text)).toEqual(['2027-04-26', '2027-04-27']);
	});

	it('includes days in range from events that began before it', () => {
		const recurring = cal('UID:1\nDTSTART;VALUE=DATE:20261221\nRRULE:FREQ=DAILY;UNTIL=20270101\nSUMMARY:Winter Break');
		const spanning = cal('UID:1\nDTSTART;VALUE=DATE:20261221\nDTEND;VALUE=DATE:20270102\nSUMMARY:Winter Break');
		expect(dates(recurring)).toEqual(['2027-01-01']);
		expect(dates(spanning)).toEqual(['2027-01-01']);
	});

	it('skips excluded, cancelled and out-of-range events', () => {
		const text = cal(
			'UID:1\nDTSTART;VALUE=DATE:20270201\nRRULE:FREQ=DAILY;COUNT=3\nEXDATE;VALUE=DATE:20270202\nSUMMARY:Conference',
			'UID:2\nDTSTART;VALUE=DATE:20270301\nSTATUS:CANCELLED\nSUMMARY:Cancelled',
			'UID:3\nDTSTART;VALUE=DATE:20230301\nSUMMARY:Old'
		);
		expect(dates(text)).toEqual(['2027-02-01', '2027-02-03']);
	});

	it('moves edited occurrences', () => {
		const text = cal(
			'UID:1\nDTSTART;VALUE=DATE:20270201\nRRULE:FREQ=WEEKLY;COUNT=2\nSUMMARY:Club',
			'UID:1\nRECURRENCE-ID;VALUE=DATE:20270208\nDTSTART;VALUE=DATE:20270209\nSUMMARY:Club (moved)'
		);
		expect(parseICalEvents(text, range).map((e) => [e.date, e.title])).toEqual([
			['2027-02-01', 'Club'],
			['2027-02-09', 'Club (moved)']
		]);
	});

	it('stops never-ending rules at the end of the range', () => {
		const text = cal('UID:1\nDTSTART;VALUE=DATE:20200106\nRRULE:FREQ=WEEKLY\nSUMMARY:Weekly');
		expect(dates(text)).toHaveLength(52);
	});

	it('converts UTC times to the local date', () => {
		const text = cal('UID:1\nDTSTART:20270506T010000Z\nDTEND:20270506T020000Z\nSUMMARY:Concert');
		const local = new Date('2027-05-06T01:00:00Z');
		expect(dates(text)).toEqual([`2027-05-${String(local.getDate()).padStart(2, '0')}`]);
	});

	it('unescapes and unfolds titles', () => {
		const text = cal('UID:1\nDTSTART;VALUE=DATE:20270101\nSUMMARY:Ready\\, Set\\, \n Go');
		expect(parseICalEvents(text, range)[0].title).toBe('Ready, Set, Go');
	});
});
