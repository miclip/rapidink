import ICAL from 'ical.js';
import type { CalendarEvent } from './config';

export interface ICalRange {
	/** First date to include (YYYY-MM-DD) */
	from: string;
	/** Last date to include (YYYY-MM-DD) */
	to: string;
}

/** Safety limit per recurring event, in case a rule never reaches the end of the range */
const MAX_OCCURRENCES = 20000;

const pad = (n: number) => String(n).padStart(2, '0');

/** Wall-clock view of a time. UTC times are converted to the user's timezone. */
function toLocal(time: ICAL.Time): ICAL.Time {
	if (!time.isDate && time.zone === ICAL.Timezone.utcTimezone) {
		return ICAL.Time.fromJSDate(time.toJSDate(), false);
	}
	return time;
}

function toDateString(time: ICAL.Time): string {
	return `${String(time.year).padStart(4, '0')}-${pad(time.month)}-${pad(time.day)}`;
}

/** Every date an occurrence covers, clipped to the range */
function coveredDates(start: ICAL.Time, end: ICAL.Time | null, range: ICalRange): string[] {
	const first = toLocal(start);
	const last = end ? toLocal(end) : first;
	const firstDate = toDateString(first);
	let lastDate = toDateString(last);

	// DTEND is exclusive, so an end at midnight doesn't include that day
	const endsAtMidnight = last.isDate || (last.hour === 0 && last.minute === 0 && last.second === 0);
	if (lastDate > firstDate && endsAtMidnight) {
		const previous = last.clone();
		previous.adjust(-1, 0, 0, 0);
		lastDate = toDateString(previous);
	}
	if (lastDate < firstDate) lastDate = firstDate;

	const dates: string[] = [];
	const stop = lastDate < range.to ? lastDate : range.to;
	const cursor = new Date(`${firstDate > range.from ? firstDate : range.from}T00:00:00Z`);
	for (let d = cursor.toISOString().slice(0, 10); d <= stop; d = cursor.toISOString().slice(0, 10)) {
		dates.push(d);
		cursor.setUTCDate(cursor.getUTCDate() + 1);
	}
	return dates;
}

/**
 * Parse an iCalendar file into one entry per day.
 * Expands recurring events (RRULE, EXDATE, edited occurrences) and multi-day events.
 */
export function parseICalEvents(text: string, range: ICalRange): CalendarEvent[] {
	const calendar = new ICAL.Component(ICAL.parse(text));
	const events = new Map<string, CalendarEvent>();

	const add = (title: string | null, start: ICAL.Time, end: ICAL.Time | null) => {
		const trimmed = title?.trim();
		if (!trimmed) return;
		for (const date of coveredDates(start, end, range)) {
			events.set(`${date}|${trimmed}`, { date, title: trimmed, allDay: true });
		}
	};

	const isCancelled = (c: ICAL.Component) => c.getFirstPropertyValue('status') === 'CANCELLED';
	const components = calendar
		.getAllSubcomponents('vevent')
		.filter((c) => c.getFirstPropertyValue('dtstart'));
	const masters = components.filter((c) => !c.hasProperty('recurrence-id'));
	const exceptions = components.filter((c) => c.hasProperty('recurrence-id'));
	const masterUids = new Set(masters.map((c) => c.getFirstPropertyValue('uid')));

	for (const component of masters) {
		if (isCancelled(component)) continue;
		const uid = component.getFirstPropertyValue('uid');
		const event = new ICAL.Event(component, {
			exceptions: uid ? exceptions.filter((c) => c.getFirstPropertyValue('uid') === uid) : []
		});

		if (!event.isRecurring()) {
			add(event.summary, event.startDate, event.endDate);
			continue;
		}

		const iterator = event.iterator();
		for (let i = 0; i < MAX_OCCURRENCES; i++) {
			const next = iterator.next();
			if (!next || toDateString(toLocal(next)) > range.to) break;
			const occurrence = event.getOccurrenceDetails(next);
			if (isCancelled(occurrence.item.component)) continue;
			add(occurrence.item.summary, occurrence.startDate, occurrence.endDate);
		}
	}

	// Edited occurrences whose original event isn't in the file
	for (const component of exceptions) {
		if (masterUids.has(component.getFirstPropertyValue('uid')) || isCancelled(component)) continue;
		const event = new ICAL.Event(component);
		add(event.summary, event.startDate, event.endDate);
	}

	return [...events.values()].sort((a, b) => a.date.localeCompare(b.date));
}
