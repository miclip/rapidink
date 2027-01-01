import { expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { DEFAULT_CONFIG } from './config';
import { COUNTRIES, getHolidaysForYear } from './holidays';
import { generatePDF } from './pdf/generator';
import { toPrintable, truncateToWidth } from './text';

const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
const supported = new Set(font.getCharacterSet());

it.each([
	['Café – “ok” €5 ©', 'Café – “ok” €5 ©'],
	['Cafe\u0301', 'Café'],
	['🎉 Birthday 🎂 party', 'Birthday party'],
	['👨‍👩‍👧 Family ❤️ 🇨🇦', 'Family'],
	['Łukasz Dvořák', 'Lukasz Dvorák'],
	['Flight YYZ → DEN', 'Flight YYZ -> DEN'],
	['会議 with Ken', '?? with Ken'],
	['Line one\nline two\t', 'Line one line two'],
	['🎉', '?'],
	['', '']
])('makes %j printable', (input, expected) => {
	const result = toPrintable(input, supported);
	expect(result).toBe(expected);
	expect(() => font.encodeText(result)).not.toThrow();
});

it('shortens only text that is too wide', () => {
	const widthOf = (text: string) => text.length;
	expect(truncateToWidth('Short', 5, widthOf)).toBe('Short');
	expect(truncateToWidth('A long title', 9, widthOf)).toBe('A long...');
});

it('has printable holiday names for every country', () => {
	for (const country of Object.keys(COUNTRIES)) {
		for (const { name } of getHolidaysForYear(2027, country, undefined, (text) => toPrintable(text, supported))) {
			expect(() => font.encodeText(name)).not.toThrow();
			expect(name, country).not.toContain('?');
		}
	}
});

it('generates a planner when any text has unsupported characters', async () => {
	const pdf = await generatePDF({
		...DEFAULT_CONFIG,
		year: 2027,
		monthCount: 1,
		dotStyle: 'blank',
		coverTitle: '計画 🎉',
		coverSubtitle: 'Łódź',
		holidays: { enabled: true, country: 'JP', state: '' },
		events: [{ date: '2027-01-06', title: '🎉 会議', allDay: true }],
		habits: [{ id: 'a', name: '🏃 Running' }],
		collections: [{ ...DEFAULT_CONFIG.collections[0], name: '📚 Książki' }],
		customCodes: [{ ...DEFAULT_CONFIG.customCodes[0], code: '♻', description: '♻️ Recycling' }]
	});
	expect(pdf.length).toBeGreaterThan(0);
});
