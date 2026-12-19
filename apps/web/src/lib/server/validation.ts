import * as v from 'valibot';
import { MAX_ROMAJI_LENGTH, ROMAJI_RE } from '#lib/avatar.ts';
import { m } from '#lib/paraglide/messages.js';
import { parseHours } from '../hours';
import { AppError } from './errors';

export function parse<S extends v.GenericSchema>(schema: S, input: unknown): v.InferOutput<S> {
	const r = v.safeParse(schema, input);
	if (r.success) return r.output;
	const flat = v.flatten<S>(r.issues);
	const nested = (flat.nested ?? {}) as Record<string, string[]>;
	const firstFieldMessage = Object.values(nested)[0]?.[0];
	throw new AppError(
		'validation',
		flat.root?.[0] ?? firstFieldMessage ?? m.error_check_input(),
		nested
	);
}

export function formObject(fd: FormData): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, val] of fd.entries()) if (typeof val === 'string') out[k] = val;
	return out;
}

/** 暦にある日付か（isoDate は形式だけを見るので 2027-02-29 や 2026-04-31 も通る） */
const isCalendarDate = (s: string) => {
	const d = new Date(`${s}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** 文言は検証するとき（リクエストの言語で）に作る。valibot は関数の文言をその場で呼ぶ */
const DATE_MESSAGE = () => m.error_date_format();

/** 'YYYY-MM-DD' の日付。'' は未設定 */
export const DateOrEmptySchema = v.union(
	[
		v.literal(''),
		v.pipe(v.string(), v.isoDate(DATE_MESSAGE), v.check(isCalendarDate, DATE_MESSAGE))
	],
	DATE_MESSAGE
);

/**
 * 予定時間・実績時間。画面のフォームは文字列、API は数で来る。'' だけが未設定（null）、
 * 読めない値（範囲外・小数 3 桁以上・空白だけなど）は m.error_hours。
 * 空白だけを未設定にすると、API に変な値を送ったときに保存済みの値が黙って消えるので、trim しない
 */
export const HoursOrEmptySchema = v.pipe(
	v.union([v.string(), v.number()], () => m.error_hours()),
	v.transform((x) => (typeof x === 'number' ? String(x) : x)),
	v.check(
		(s) => s === '' || parseHours(s) !== null,
		() => m.error_hours()
	),
	v.transform((s) => (s === '' ? null : parseHours(s)))
);

export function emptyToNull(s: string | undefined): string | null | undefined {
	if (s === undefined) return undefined;
	return s === '' ? null : s;
}

export const EmailSchema = v.pipe(
	v.string(),
	v.trim(),
	v.toLowerCase(),
	v.email(() => m.error_email_format())
);
export const NameSchema = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1, () => m.error_name_required()),
	v.maxLength(50, () => m.error_name_too_long())
);
/** ふりがな（アルファベット）。空なら null（未設定）。前後と連続の空白は 1 つにまとめる */
export const RomajiSchema = v.pipe(
	v.optional(v.string(), ''),
	v.transform((s) => s.trim().replace(/\s+/g, ' ')),
	v.maxLength(MAX_ROMAJI_LENGTH, () => m.error_romaji_too_long({ max: MAX_ROMAJI_LENGTH })),
	v.regex(ROMAJI_RE, () => m.error_romaji_format()),
	v.transform((s) => s || null)
);
/**
 * ブラウザで作ったパスワードの鍵（derivePasswordKey）。生のパスワードの長さ（10〜128 文字）はブラウザで確かめる
 */
export const PasswordKeySchema = v.pipe(
	v.string(() => m.error_no_password_key()),
	v.regex(/^[0-9a-f]{64}$/, () => m.error_no_password_key())
);
