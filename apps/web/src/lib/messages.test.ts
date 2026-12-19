import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 翻訳の文言（messages/<言語>.json）。どの言語にも同じキーがあり、同じ差し込み（{count} など）を使っていること
const dir = new URL('../../messages/', import.meta.url);
const read = (file: string): Record<string, string> => {
	const messages = JSON.parse(readFileSync(new URL(file, dir), 'utf8'));
	delete messages.$schema;
	return messages;
};
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();

const base = read('ja.json');
const others = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'ja.json');

describe('messages', () => {
	it('日本語のほかの言語がある', () => {
		expect(others).toContain('en.json');
	});

	it.each(others)('%s は日本語と同じキーを持つ', (file) => {
		expect(Object.keys(read(file)).sort()).toEqual(Object.keys(base).sort());
	});

	it.each(others)('%s は日本語と同じ差し込みを使う', (file) => {
		const messages = read(file);
		for (const [key, text] of Object.entries(base)) {
			expect({ key, vars: placeholders(messages[key] ?? '') }).toEqual({
				key,
				vars: placeholders(text)
			});
		}
	});

	it.each(['ja.json', ...others])('%s に空の文言がない', (file) => {
		for (const [key, text] of Object.entries(read(file)))
			expect({ key, text }).not.toEqual({ key, text: '' });
	});
});
