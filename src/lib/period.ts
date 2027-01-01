import dayjs from 'dayjs';
import weekOfYear from 'dayjs/plugin/weekOfYear';
import isoWeek from 'dayjs/plugin/isoWeek';
import type { RapidInkConfig } from './config';

dayjs.extend(weekOfYear);
dayjs.extend(isoWeek);

type PeriodConfig = Pick<RapidInkConfig, 'year' | 'startMonth' | 'sampleMonthCount' | 'weekStart'>;

export interface PlannerWeek {
	start: dayjs.Dayjs;
	weekNumber: number;
	/** Anchor prefix, e.g. `week-12`; pages append `-action` or `-reflection` */
	anchor: string;
}

/** First and last day the planner covers. */
export function getPlannerRange(config: PeriodConfig): { start: dayjs.Dayjs; end: dayjs.Dayjs } {
	const monthCount = config.sampleMonthCount && config.sampleMonthCount > 0 ? config.sampleMonthCount : 12;
	const start = dayjs(new Date(config.year, config.startMonth || 0, 1));
	return { start, end: start.add(monthCount - 1, 'month').endOf('month').startOf('day') };
}

export function isInPlanner(config: PeriodConfig, date: dayjs.Dayjs): boolean {
	const { start, end } = getPlannerRange(config);
	return !date.isBefore(start, 'day') && !date.isAfter(end, 'day');
}

/** Every calendar year the planner touches. */
export function getPlannerYears(config: PeriodConfig): number[] {
	const { start, end } = getPlannerRange(config);
	return start.year() === end.year() ? [start.year()] : [start.year(), end.year()];
}

/** Position of a date's month within the planner, as used in `month-N` anchors. */
export function getPlannerMonthIndex(config: PeriodConfig, date: dayjs.Dayjs): number {
	return (date.year() - config.year) * 12 + date.month() - (config.startMonth || 0);
}

/**
 * The week containing a date.
 * Week numbers repeat when a planner spans two years, so weeks belonging to any year
 * other than the configured one carry their year in the anchor (`week-2028-3`).
 */
export function getPlannerWeek(config: PeriodConfig, date: dayjs.Dayjs): PlannerWeek {
	const monday = config.weekStart === 'monday';
	const start = date.startOf(monday ? 'isoWeek' : 'week');
	const weekNumber = monday ? start.isoWeek() : start.week();
	// ISO weeks belong to their Thursday's year; Sunday weeks to their Saturday's (week 1 contains Jan 1)
	const weekYear = start.add(monday ? 3 : 6, 'day').year();
	const anchor = weekYear === config.year ? `week-${weekNumber}` : `week-${weekYear}-${weekNumber}`;
	return { start, weekNumber, anchor };
}

/** Every week with a page in the planner, in order. */
export function getPlannerWeeks(config: PeriodConfig): PlannerWeek[] {
	const range = getPlannerRange(config);
	let week = getPlannerWeek(config, range.start);
	// January planners begin at week 1, even if Jan 1 falls in the previous year's last ISO week
	if (!config.startMonth && week.weekNumber !== 1) {
		week = getPlannerWeek(config, week.start.add(7, 'day'));
	}

	const weeks: PlannerWeek[] = [];
	while (!week.start.isAfter(range.end, 'day')) {
		weeks.push(week);
		week = getPlannerWeek(config, week.start.add(7, 'day'));
	}
	return weeks;
}

/** Every day in the planner, in order. */
export function getPlannerDays(config: PeriodConfig): dayjs.Dayjs[] {
	const { start, end } = getPlannerRange(config);
	const days: dayjs.Dayjs[] = [];
	for (let date = start; !date.isAfter(end, 'day'); date = date.add(1, 'day')) {
		days.push(date);
	}
	return days;
}

/** "2027", or "2027-2028" when a full planner runs into the next year. */
export function getPlannerYearLabel(config: PeriodConfig): string {
	return getPlannerYears(config).join('-');
}
