import type { DevicePreset } from './devices';

export type CollectionNavPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface Collection {
	id: string;
	name: string;
	pages: number;
	template: 'blank' | 'dotgrid' | 'lined' | 'checklist' | 'grid' | 'pdf';
	// PDF template fields (only used when template === 'pdf')
	pdfData?: string; // Base64-encoded PDF data
	pdfFilename?: string; // Original filename for display
	pdfPageCount?: number; // Number of pages in original PDF
	pdfCopies?: number; // How many copies of the PDF to include (default: 1)
	pdfNavLinks?: string[]; // Nav link IDs to overlay, e.g. ['index', 'collections']
	pdfNavPosition?: CollectionNavPosition; // Where to overlay nav links
}

export interface Habit {
	id: string;
	name: string;
}

export interface CalendarEvent {
	date: string; // ISO date string
	title: string;
	allDay: boolean;
	startTime?: string;
	endTime?: string;
}

export interface HolidaySettings {
	enabled: boolean;
	country: string;
	state: string;
}

export interface NavigationLink {
	id: string;
	label: string;
	enabled: boolean; // Enabled on reference pages
	enabledOnCalendar: boolean; // Enabled on calendar pages
}

export interface CustomCode {
	id: string;
	code: string; // Short code like "G", "H", "GR"
	description: string; // Full description like "Garbage", "Hannah"
	type: 'task' | 'event'; // • for task, ○ for event
	schedule: {
		frequency: 'weekly' | 'biweekly';
		startDate: string; // ISO date string - anchor for pattern
		spanDays: number; // 1 for single day, 7 for week-long span
	};
}

export type DailyPageLayout = 'freeform' | 'timeblocked' | 'split' | 'schedule';
export type WeekStart = 'sunday' | 'monday';
export type DateFormat = 'short' | 'medium' | 'long' | 'numeric' | 'short-intl' | 'medium-intl' | 'long-intl';
export type DotStyle = 'dots' | 'grid' | 'lines' | 'blank';
export type FontChoice = 'helvetica' | 'times' | 'courier';

export interface RapidInkConfig {
	// Version for config migration
	version: number;

	// Cover page customization
	coverTitle?: string;
	coverSubtitle?: string;

	// Device settings
	device: string;
	customWidth?: number;
	customHeight?: number;
	customDpi?: number;
	customToolbarWidth?: number;
	orientation: 'portrait' | 'landscape';
	toolbarPosition: 'none' | 'left' | 'right' | 'top' | 'bottom';

	// Calendar settings
	year: number;
	startMonth: number; // 0-11 (January = 0)
	monthCount: number; // Planner length in months (12 = full year)
	weekStart: WeekStart;
	locale: string;
	dateFormat: DateFormat;

	// Page enables
	enableCover: boolean;
	enableIndex: boolean;
	enableGuide: boolean;
	enableIntention: boolean;
	enableGoals: boolean;
	enableFutureLog: boolean;
	enableMonthlyPages: boolean;
	enableWeeklyPages: boolean;
	enableDailyPages: boolean;
	enableHabitTracker: boolean;
	enableCollections: boolean;
	enableNotesPages: boolean;

	// For planners shorter than a year: whether to include the pages that aren't tied to
	// a month (cover, guide, intention, goals, future log, collections, notes)
	includeYearRoundPages: boolean;

	// Sample mode - limit pages for preview
	sampleMonthCount?: number; // 0 or undefined = the whole planner

	// Navigation
	navigationLinks: NavigationLink[];

	// Daily page settings
	dailyLayout: DailyPageLayout;
	dailyTimeStart: number; // 0-23
	dailyTimeEnd: number; // 0-23
	dailyTimeIncrement: 30 | 60; // minutes
	weekdayLayout?: DailyPageLayout;
	weekendLayout?: DailyPageLayout;

	// Habit tracker
	habits: Habit[];

	// Collections
	collections: Collection[];
	writeInCollectionSlots: number;
	writeInCollectionPages: number; // Pages per write-in collection slot

	// Notes pages at end
	notesPageCount: number;

	// Visual settings - global styling
	fontFamily: FontChoice;
	fontSize: number;
	textColor: string; // hex color for all text (#000000)
	lineColor: string; // hex color for all lines/borders (#666666)
	lineOpacity: number; // 0-1 for lines

	// Dot grid settings
	dotStyle: DotStyle;
	dotSpacing: number; // mm
	dotSize: number; // px
	dotOpacity: number; // 0-1

	// Holidays
	holidays: HolidaySettings;

	// Calendar events (from iCal import)
	events: CalendarEvent[];

	// Custom codes for recurring events/tasks
	customCodes: CustomCode[];

	// Reflection prompts
	weeklyReflectionEnabled: boolean;
	monthlyReflectionEnabled: boolean;
	reflectionPrompts: string[];
}

export const DEFAULT_NAVIGATION_LINKS: NavigationLink[] = [
	{ id: 'guide', label: 'Guide', enabled: true, enabledOnCalendar: false },
	{ id: 'index', label: 'Index', enabled: true, enabledOnCalendar: true },
	{ id: 'intention', label: 'Intention', enabled: true, enabledOnCalendar: false },
	{ id: 'goals', label: 'Goals', enabled: true, enabledOnCalendar: false },
	{ id: 'future-log', label: 'Future Log', enabled: true, enabledOnCalendar: false },
	{ id: 'monthly', label: 'Month', enabled: true, enabledOnCalendar: true },
	{ id: 'habits', label: 'Habits', enabled: true, enabledOnCalendar: true },
	{ id: 'weekly', label: 'Week', enabled: true, enabledOnCalendar: true },
	{ id: 'collections', label: 'Collections', enabled: true, enabledOnCalendar: true }
];

export const DEFAULT_CONFIG: RapidInkConfig = {
	version: 1,

	device: 'remarkable-paper-pro',
	orientation: 'portrait',
	toolbarPosition: 'left',

	year: new Date().getMonth() >= 9 ? new Date().getFullYear() + 1 : new Date().getFullYear(),
	startMonth: 0, // January
	monthCount: 12,
	includeYearRoundPages: true,
	weekStart: 'monday',
	locale: 'en-US',
	dateFormat: 'long',

	enableCover: true,
	enableIndex: true,
	enableGuide: true,
	enableIntention: true,
	enableGoals: true,
	enableFutureLog: true,
	enableMonthlyPages: true,
	enableWeeklyPages: true,
	enableDailyPages: true,
	enableHabitTracker: true,
	enableCollections: true,
	enableNotesPages: false,

	navigationLinks: DEFAULT_NAVIGATION_LINKS,

	dailyLayout: 'freeform',
	dailyTimeStart: 6,
	dailyTimeEnd: 22,
	dailyTimeIncrement: 60,

	habits: [
		{ id: '1', name: 'Exercise' },
		{ id: '2', name: 'Spanish' },
		{ id: '3', name: '' },
		{ id: '4', name: '' },
		{ id: '5', name: '' },
		{ id: '6', name: '' },
		{ id: '7', name: '' },
		{ id: '8', name: '' },
		{ id: '9', name: '' },
		{ id: '10', name: '' }
	],

	collections: [
		{ id: 'shopping', name: 'Shopping List', pages: 2, template: 'checklist' },
		{ id: 'food-log', name: 'Food Log', pages: 5, template: 'dotgrid' }
	],
	writeInCollectionSlots: 20,
	writeInCollectionPages: 2,

	notesPageCount: 30,

	fontFamily: 'helvetica',
	fontSize: 12,
	textColor: '#000000',
	lineColor: '#666666',
	lineOpacity: 0.8,
	dotStyle: 'dots',
	dotSpacing: 5,
	dotSize: 1,
	dotOpacity: 0.8,

	holidays: {
		enabled: true,
		country: 'US',
		state: ''
	},

	events: [],

	customCodes: [
		{
			id: 'garbage',
			code: 'G',
			description: 'Garbage',
			type: 'task',
			schedule: { frequency: 'biweekly', startDate: '2026-01-13', spanDays: 1 }
		},
		{
			id: 'recycling',
			code: 'GR',
			description: 'Garbage + Recycling',
			type: 'task',
			schedule: { frequency: 'biweekly', startDate: '2026-01-06', spanDays: 1 }
		}
	],

	weeklyReflectionEnabled: true,
	monthlyReflectionEnabled: true,
	reflectionPrompts: [
		'What moved you toward your goals this week?',
		'What moved you away from your goals?',
		'What will you do differently next week?'
	]
};

export function serializeConfig(config: RapidInkConfig): string {
	return JSON.stringify(config);
}

export function deserializeConfig(json: string): RapidInkConfig {
	const parsed = JSON.parse(json);
	// TODO: Add version migration logic here
	return { ...DEFAULT_CONFIG, ...parsed };
}
