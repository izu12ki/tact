import { describe, expect, it } from 'vitest';
import { localeFromAcceptLanguage, parseLocaleCookie, pickLocale } from './locale.ts';

describe('parseLocaleCookie', () => {
	it('locale の値を読む', () => {
		expect(parseLocaleCookie('locale=en')).toBe('en');
		expect(parseLocaleCookie('a=1; locale=ja; b=2')).toBe('ja');
	});

	it('無い・知らない言語・似た名前の Cookie は読まない', () => {
		expect(parseLocaleCookie('')).toBeUndefined();
		expect(parseLocaleCookie(null)).toBeUndefined();
		expect(parseLocaleCookie('locale=fr')).toBeUndefined();
		expect(parseLocaleCookie('xlocale=en')).toBeUndefined();
	});
});

describe('pickLocale', () => {
	it('好みの順で最初に対応している言語。地域の付いた名前は言語だけで見る', () => {
		expect(pickLocale(['en-US', 'ja'])).toBe('en');
		expect(pickLocale(['ja-JP', 'en-US'])).toBe('ja');
		expect(pickLocale(['fr-FR', 'ja', 'en'])).toBe('ja');
		expect(pickLocale(['EN-GB'])).toBe('en');
	});

	it('どれにも対応していなければ英語、一覧が空なら決めない（日本語）', () => {
		expect(pickLocale(['fr-FR', 'de'])).toBe('en');
		expect(pickLocale(['zh-CN'])).toBe('en');
		expect(pickLocale([])).toBeUndefined();
	});
});

describe('localeFromAcceptLanguage', () => {
	it('q の大きい順に見る（書いた順ではない）', () => {
		expect(localeFromAcceptLanguage('en-US,en;q=0.9,ja;q=0.8')).toBe('en');
		expect(localeFromAcceptLanguage('ja,en-US;q=0.9')).toBe('ja');
		expect(localeFromAcceptLanguage('en;q=0.5, ja;q=0.8')).toBe('ja');
		expect(localeFromAcceptLanguage('fr-FR, fr;q=0.9, en;q=0.1')).toBe('en');
	});

	it('q=0 と * は数えない。対応している言語が無ければ英語', () => {
		expect(localeFromAcceptLanguage('en;q=0, ja;q=0.5')).toBe('ja');
		expect(localeFromAcceptLanguage('de-DE')).toBe('en');
	});

	it('ヘッダーが無い・空・* だけなら決めない（日本語）', () => {
		expect(localeFromAcceptLanguage(null)).toBeUndefined();
		expect(localeFromAcceptLanguage('')).toBeUndefined();
		expect(localeFromAcceptLanguage('*')).toBeUndefined();
	});
});
