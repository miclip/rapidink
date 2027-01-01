import { expect, it } from 'vitest';
import { DEFAULT_CONFIG, type DotStyle } from '../config';
import { generatePDF } from './generator';

it.each<DotStyle>(['dots', 'grid', 'lines'])('stores the %s background once, not on every page', async (dotStyle) => {
	const config = { ...DEFAULT_CONFIG, year: 2027, monthCount: 1 };
	const blank = await generatePDF({ ...config, dotStyle: 'blank' });
	const pdf = await generatePDF({ ...config, dotStyle });

	expect(pdf.length).toBeGreaterThan(blank.length);
	expect(pdf.length - blank.length).toBeLessThan(100_000);
});
