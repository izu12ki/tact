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

/**
 * ブラウザの言語の一覧（好みの順）から表示言語を選ぶ。最初に対応しているもの（en-US は en）。
 * 一覧があってどれにも対応していなければ英語（日本語の読めない人の方が多いので）。一覧が空なら undefined（日本語）。
 * 画面（ブラウザ）は app.html のインラインスクリプトが navigator.languages で同じ決め方をする。変えるときは両方を直す
 */
export function pickLocale(languages: readonly string[]): Locale | undefined {
	for (const tag of languages) {
		const base = tag.trim().toLowerCase().split('-')[0];
		if (isLocale(base)) return base;
	}
	return languages.length > 0 ? 'en' : undefined;
}

/** Accept-Language ヘッダー（"en-US,en;q=0.9,ja;q=0.8" の形）から表示言語を選ぶ（pickLocale）。q=0 と * は数えない */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale | undefined {
	if (!header) return undefined;
	const tags = header
		.split(',')
		.map((part, i) => {
			const [tag, ...params] = part.trim().split(';');
			const q = params.map((p) => p.trim().match(/^q=([\d.]+)$/)?.[1]).find(Boolean);
			return { tag: tag.trim(), q: q === undefined ? 1 : Number(q), i };
		})
		.filter((t) => t.tag && t.tag !== '*' && t.q > 0)
		// q の大きい順。同じ q は書いた順（sort は安定）
		.sort((a, b) => b.q - a.q)
		.map((t) => t.tag);
	return pickLocale(tags);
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
