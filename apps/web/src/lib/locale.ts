import type { Cookies } from '@sveltejs/kit';
import { getLocale, isLocale, type Locale } from '#lib/paraglide/runtime.js';

/** 表示言語を入れる Cookie（paraglide.config.ts）。app.html のインラインスクリプトも同じ名前で読む */
export const LOCALE_COOKIE = 'locale';
const MAX_AGE = 60 * 60 * 24 * 400;

/** 言語の選択肢の名前。今の表示言語に関係なく、その言語で書く（読めない言語の画面からでも自分の言語を見つけられるように） */
export const LOCALE_NAMES: Record<Locale, string> = { ja: '日本語', en: 'English' };

/** Intl（日付の書き方など）に渡す言語。日本語のときは今までどおり ja-JP */
export const intlLocale = (): string => (getLocale() === 'en' ? 'en-US' : 'ja-JP');

/** Cookie（document.cookie や Cookie ヘッダーの形）から表示言語を読む。無い・知らない値なら undefined */
export function parseLocaleCookie(cookie: string | null | undefined): Locale | undefined {
	const value = cookie?.match(/(?:^|;\s*)locale=([^;]*)/)?.[1];
	return value && isLocale(value) ? value : undefined;
}

/** 表示言語を Cookie に保存して、画面を読み込み直す（文言は描いたときの言語のままなので） */
export function saveLocale(locale: Locale) {
	const secure = location.protocol === 'https:' ? '; secure' : '';
	document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${MAX_AGE}; samesite=lax${secure}`;
	location.reload();
}

/** サーバーから表示言語の Cookie を書く（ログインしたとき）。画面の JS が読むので httpOnly にしない */
export function setLocaleCookie(cookies: Cookies, locale: Locale, url: URL) {
	cookies.set(LOCALE_COOKIE, locale, {
		path: '/',
		maxAge: MAX_AGE,
		sameSite: 'lax',
		httpOnly: false,
		secure: url.protocol === 'https:'
	});
}
