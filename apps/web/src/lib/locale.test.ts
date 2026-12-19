import { describe, expect, it } from 'vitest';
import { parseLocaleCookie } from './locale.ts';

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
