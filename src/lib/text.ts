import type { RapidInkConfig } from './config';

// Letters and symbols with a plain equivalent that Unicode decomposition doesn't provide
const REPLACEMENTS: Record<string, string> = {
	Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', Ħ: 'H', ħ: 'h', Ŧ: 'T', ŧ: 't', ı: 'i',
	'\u2010': '-', '\u2011': '-', '\u2212': '-', '→': '->', '←': '<-'
};

/**
 * Reduce text to characters the PDF's built-in fonts can draw; anything else makes pdf-lib throw.
 * Emoji are dropped, accented letters lose unsupported accents, and other characters become "?".
 */
export function toPrintable(text: string, supported: Set<number>): string {
	let result = '';
	for (const char of text.normalize('NFC').replace(/\s+/g, ' ')) {
		if (supported.has(char.codePointAt(0)!)) {
			result += char;
		} else if (REPLACEMENTS[char]) {
			result += REPLACEMENTS[char];
		} else if (!/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\p{M}\p{C}]/u.test(char)) {
			const plain = [...char.normalize('NFKD')].filter((c) => supported.has(c.codePointAt(0)!)).join('');
			result += plain || '?';
		}
	}
	// Dropped emoji can leave stray spaces behind
	return result.replace(/ +/g, ' ').trim() || (text.trim() ? '?' : '');
}

/** A copy of the config with all user-entered text made printable. */
export function withPrintableText(config: RapidInkConfig, supported: Set<number>): RapidInkConfig {
	const clean = (text: string) => toPrintable(text, supported);
	return {
		...config,
		coverTitle: config.coverTitle && clean(config.coverTitle),
		coverSubtitle: config.coverSubtitle && clean(config.coverSubtitle),
		events: config.events.map((event) => ({ ...event, title: clean(event.title) })),
		habits: config.habits.map((habit) => ({ ...habit, name: clean(habit.name) })),
		collections: config.collections.map((collection) => ({ ...collection, name: clean(collection.name) })),
		customCodes: config.customCodes?.map((code) => ({
			...code,
			code: clean(code.code),
			description: clean(code.description)
		}))
	};
}

/** Shorten text with "..." so that it fits the width. */
export function truncateToWidth(text: string, maxWidth: number, widthOf: (text: string) => number): string {
	if (widthOf(text) <= maxWidth) return text;
	const chars = [...text];
	while (chars.length > 0 && widthOf(`${chars.join('').trimEnd()}...`) > maxWidth) {
		chars.pop();
	}
	return `${chars.join('').trimEnd()}...`;
}
