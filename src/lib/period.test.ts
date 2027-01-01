import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	getPlannerDays,
	getPlannerFilename,
	getPlannerLabel,
	getPlannerMonthIndex,
	getPlannerWeek,
	getPlannerWeeks,
	getPlannerYears
} from './period';

const config = (overrides = {}) => ({
	year: 2027,
	startMonth: 0,
	weekStart: 'monday' as 'monday' | 'sunday',
	...overrides
});
const iso = (d: { format(f: string): string }) => d.format('YYYY-MM-DD');

describe('planner period', () => {
	afterEach(() => vi.useRealTimers());

	it('covers the calendar year for a January start', () => {
		const days = getPlannerDays(config()).map(iso);
		expect([days.length, days[0], days.at(-1)]).toEqual([365, '2027-01-01', '2027-12-31']);
		expect(getPlannerLabel(config())).toBe('2027');
	});

	it('covers twelve months from a later start, including the leap day', () => {
		const july = config({ startMonth: 6 });
		const days = getPlannerDays(july).map(iso);
		expect([days.length, days[0], days.at(-1)]).toEqual([366, '2027-07-01', '2028-06-30']);
		expect(days).toContain('2028-02-29');
		expect(getPlannerYears(july)).toEqual([2027, 2028]);
		expect(getPlannerLabel(july)).toBe('2027-2028');
	});

	it('covers only the chosen month in sample mode', () => {
		const march = config({ startMonth: 2, sampleMonthCount: 1 });
		const days = getPlannerDays(march).map(iso);
		expect([days.length, days[0], days.at(-1)]).toEqual([31, '2027-03-01', '2027-03-31']);
		expect(getPlannerWeeks(march).map((w) => w.weekNumber)).toEqual([9, 10, 11, 12, 13]);
	});

	it('covers one month, including the days before the first ISO week in January', () => {
		const january = config({ monthCount: 1 });
		expect(getPlannerDays(january).length).toBe(31);
		expect(getPlannerWeeks(january).map((w) => w.anchor)).toEqual([
			'week-2026-53', 'week-1', 'week-2', 'week-3', 'week-4'
		]);
	});

	it('covers a quarter across New Year', () => {
		const days = getPlannerDays(config({ startMonth: 10, monthCount: 3 })).map(iso);
		expect([days.length, days[0], days.at(-1)]).toEqual([92, '2027-11-01', '2028-01-31']);
	});

	it.each([
		[{}, '2027', 'rapidink-2027'],
		[{ startMonth: 6 }, '2027-2028', 'rapidink-2027-2028'],
		[{ startMonth: 6, sampleMonthCount: 1 }, '2027-2028', 'rapidink-2027-2028-sample'],
		[{ startMonth: 2, monthCount: 1 }, 'March 2027', 'rapidink-2027-03'],
		[{ monthCount: 3 }, 'Jan-Mar 2027', 'rapidink-2027-01-to-2027-03'],
		[{ startMonth: 10, monthCount: 3 }, 'Nov 2027-Jan 2028', 'rapidink-2027-11-to-2028-01']
	])('labels %o', (overrides, label, filename) => {
		expect(getPlannerLabel(config(overrides))).toBe(label);
		expect(getPlannerFilename(config(overrides))).toBe(filename);
	});

	it('numbers months by planner position', () => {
		const july = config({ startMonth: 6 });
		const days = getPlannerDays(july);
		expect(getPlannerMonthIndex(july, days[0])).toBe(0);
		expect(getPlannerMonthIndex(july, days.at(-1)!)).toBe(11);
	});

	it('keeps the original anchors for January planners', () => {
		const weeks = getPlannerWeeks(config());
		expect(weeks.map((w) => w.anchor)).toEqual(Array.from({ length: 52 }, (_, i) => `week-${i + 1}`));
		expect(iso(weeks[0].start)).toBe('2027-01-04');
	});

	it.each([2024, 2025, 2026, 2027, 2028, 2029, 2030])('gives every week of %i a page', (year) => {
		for (const weekStart of ['monday', 'sunday'] as const) {
			for (let startMonth = 0; startMonth < 12; startMonth++) {
				const c = config({ year, startMonth, weekStart });
				const weeks = getPlannerWeeks(c);
				const anchors = new Set(weeks.map((w) => w.anchor));
				expect(anchors.size).toBe(weeks.length);
				expect(weeks.length).toBeGreaterThanOrEqual(52);

				const missing = getPlannerDays(c).filter((d) => !anchors.has(getPlannerWeek(c, d).anchor));
				// Only January days that belong to the previous year's last ISO week have no page
				expect(missing.every((d) => startMonth === 0 && d.month() === 0 && d.date() <= 3)).toBe(true);
			}
		}
	});

	it('does not depend on the date it is generated', () => {
		const starts = ['2026-06-15', '2026-12-30', '2027-01-01', '2027-12-31'].map((today) => {
			vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${today}T12:00:00`) });
			return getPlannerWeeks(config()).map((w) => iso(w.start)).join();
		});
		expect(new Set(starts).size).toBe(1);
	});
});
