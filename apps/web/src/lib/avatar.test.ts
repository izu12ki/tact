import { describe, expect, it } from 'vitest';
import { avatarContentType, avatarIdFor, avatarInitial, romajiKey } from './avatar';

const UUID = '0193a5b0-0000-7000-8000-000000000001';

describe('avatar', () => {
	it('写真がないときのアイコンの文字は名前の 1 文字目（英字は大文字）', () => {
		expect(avatarInitial('山田 太郎')).toBe('山');
		expect(avatarInitial('  taro')).toBe('T');
		expect(avatarInitial('😀 smile')).toBe('😀');
		expect(avatarInitial('')).toBe('?');
	});

	it('ID は形式の拡張子付きで、拡張子から形式が分かる', () => {
		expect(avatarIdFor(UUID, 'image/webp')).toBe(`${UUID}.webp`);
		expect(avatarIdFor(UUID, 'image/jpeg')).toBe(`${UUID}.jpg`);
		expect(avatarIdFor(UUID, 'image/svg+xml')).toBeNull();
		expect(avatarContentType(`${UUID}.jpg`)).toBe('image/jpeg');
		expect(avatarContentType(`${UUID}.svg`)).toBeNull();
		expect(avatarContentType(UUID)).toBeNull();
		expect(avatarContentType(`https://example.com/${UUID}.png`)).toBeNull();
	});

	it('ふりがなの比べる形は、全角を半角にし、英数字以外を除いて小文字にする', () => {
		expect(romajiKey("Sato O'Hana-ko")).toBe('satoohanako');
		expect(romajiKey('ＴＡＲＯ 2')).toBe('taro2');
		expect(romajiKey('太郎')).toBe('');
	});
});
