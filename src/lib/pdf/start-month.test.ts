import { expect, it } from 'vitest';
import { decodePDFRawStream, PDFDocument, PDFRawStream } from 'pdf-lib';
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

it('leaves year-round pages out of a monthly planner, but keeps them in the embedded config', async () => {
	const config = { ...DEFAULT_CONFIG, year: 2027, startMonth: 2, monthCount: 1, includeYearRoundPages: false };
	const pdf = await PDFDocument.load(await generatePDF(config));
	const anchors = extractPageAnchors(pdf).map((a) => a.anchor);

	expect(anchors.filter((a) => !/^(index|monthly|month-|habits|weekly|week-|day-)/.test(a))).toEqual([]);
	expect(anchors.filter((a) => a.startsWith('day-')).length).toBe(31);

	const embedded = pdf.context
		.enumerateIndirectObjects()
		.map(([, object]) => object)
		.filter((object) => object instanceof PDFRawStream)
		.map((stream) => new TextDecoder().decode(decodePDFRawStream(stream).decode()))
		.find((text) => text.includes('"includeYearRoundPages"'));
	expect(JSON.parse(embedded!)).toMatchObject({ enableCover: true, monthCount: 1, startMonth: 2 });
});
