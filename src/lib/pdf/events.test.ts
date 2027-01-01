import { describe, expect, it } from 'vitest';
import { getEventLines } from './generator';

const events = (count: number) => Array.from({ length: count }, (_, i) => ({ title: `Event ${i + 1}` }));

describe('getEventLines', () => {
	it('lists every event when they fit', () => {
		expect(getEventLines([])).toEqual([]);
		expect(getEventLines(events(4))).toEqual(['o Event 1', 'o Event 2', 'o Event 3', 'o Event 4']);
		expect(getEventLines(events(10)).at(-1)).toBe('o Event 10');
	});

	it('says how many events are left out when they do not fit', () => {
		const lines = getEventLines(events(12));
		expect(lines.length).toBe(10);
		expect(lines.slice(-2)).toEqual(['o Event 9', '+3 more']);
	});
});
