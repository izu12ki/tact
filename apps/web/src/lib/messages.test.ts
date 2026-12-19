import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 翻訳の文言（messages/<言語>/<画面のまとまり>.json）。どの言語にも同じキーがあり、同じ差し込み（{count} など）を使い、
// キーがファイルをまたいで重ならないこと
const root = new URL('../../', import.meta.url);
const settings = JSON.parse(readFileSync(new URL('project.inlang/settings.json', root), 'utf8'));
const locales: string[] = settings.locales;
const base: string = settings.baseLocale;
const patterns: string[] = settings['plugin.inlang.messageFormat'].pathPattern;

/** 文言。文字列か、数で形を変えるもの（variants。README.md の「数で形を変える」） */
type Message = string | { declarations?: string[]; match: Record<string, string> }[];

const read = (locale: string, pattern: string): Record<string, Message> => {
	const messages = JSON.parse(
		readFileSync(new URL(pattern.replace('{locale}', locale), root), 'utf8')
	);
	delete messages.$schema;
	return messages;
};
const all = (locale: string) => patterns.map((p) => read(locale, p));

/** 文言が使う差し込みの名前。variants は宣言した input と、どの形にも出てくる差し込み */
function placeholders(message: Message): string[] {
	const names = new Set<string>();
	const texts =
		typeof message === 'string'
			? [message]
			: message.flatMap((v) => {
					for (const d of v.declarations ?? []) {
						const input = d.match(/^input (\w+)$/)?.[1];
						if (input) names.add(input);
					}
					return Object.values(v.match);
				});
	for (const t of texts) for (const m of t.matchAll(/\{(\w+)\}/g)) names.add(m[1]);
	return [...names].sort();
}

const texts = (message: Message) =>
	typeof message === 'string' ? [message] : message.flatMap((v) => Object.values(v.match));

describe('messages', () => {
	it('日本語のほかに英語がある', () => {
		expect(base).toBe('ja');
		expect(locales).toContain('en');
	});

	it('キーがファイルをまたいで重ならない', () => {
		const keys = all(base).flatMap((m) => Object.keys(m));
		expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
	});

	it.each(locales.filter((l) => l !== base))(
		'%s は日本語と同じファイルに同じキーを持つ',
		(locale) => {
			for (const p of patterns) {
				expect({ file: p, keys: Object.keys(read(locale, p)).sort() }).toEqual({
					file: p,
					keys: Object.keys(read(base, p)).sort()
				});
			}
		}
	);

	it.each(locales.filter((l) => l !== base))('%s は日本語と同じ差し込みを使う', (locale) => {
		const messages = Object.assign({}, ...all(locale));
		for (const [key, message] of Object.entries(Object.assign({}, ...all(base)))) {
			expect({ key, vars: placeholders(messages[key] ?? '') }).toEqual({
				key,
				vars: placeholders(message as Message)
			});
		}
	});

	it.each(locales)('%s に空の文言がない', (locale) => {
		for (const [key, message] of Object.entries(Object.assign({}, ...all(locale)))) {
			for (const text of texts(message as Message))
				expect({ key, text }).not.toEqual({ key, text: '' });
		}
	});
});
