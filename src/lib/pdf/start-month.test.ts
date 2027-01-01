import { expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { DEFAULT_CONFIG } from '../config';
import { extractPageAnchors, generatePDF } from './generator';

it('generates daily and weekly pages for the chosen start month', async () => {
	const pdf = await PDFDocument.load(
		await generatePDF({ ...DEFAULT_CONFIG, year: 2027, startMonth: 2, sampleMonthCount: 1 })
	);
	const anchors = extractPageAnchors(pdf).map((a) => a.anchor);
	const days = anchors.filter((a) => a.startsWith('day-'));

	expect([days.length, days[0], days.at(-1)]).toEqual([31, 'day-2027-03-01', 'day-2027-03-31']);
	// The first week's page carries the 'weekly' alias
	expect(anchors.filter((a) => /^week-.*-action$/.test(a))).toEqual(
		[10, 11, 12, 13].map((week) => `week-${week}-action`)
	);
});
