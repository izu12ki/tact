import { eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { DB } from './db';
import { inList } from './db/limits';
import { rateLimit } from './db/schema';

export interface Limit {
	windowMs: number;
	max: number;
}

/**
 * ログイン失敗の上限。成功は数えない。IP+メール単位、メールアドレス単位（どの IP からでも）、IP 全体単位の 3 段。
 * メールアドレス単位は、IP を替えながら 1 人のパスワードを試すことへの対策（そのぶん、攻撃を受けている間は本人もログインできない）
 */
export const LOGIN_FAILURE_LIMIT: Limit = { windowMs: 15 * 60_000, max: 5 };
export const LOGIN_EMAIL_FAILURE_LIMIT: Limit = { windowMs: 15 * 60_000, max: 20 };
export const LOGIN_IP_FAILURE_LIMIT: Limit = { windowMs: 15 * 60_000, max: 30 };
/** パスワード再設定のメール。IP 単位と、宛先のメールアドレス単位（どの IP からでも。1 人に送り続けられないように） */
export const RESET_LIMIT: Limit = { windowMs: 15 * 60_000, max: 3 };
export const RESET_EMAIL_LIMIT: Limit = { windowMs: 60 * 60_000, max: 3 };
export const SIGNUP_LIMIT: Limit = { windowMs: 15 * 60_000, max: 10 };
/**
 * パスワード変更で「現在のパスワード」を間違えた回数の上限（ユーザー単位）。盗んだセッションでの総当たり対策。
 * 照合はサーバーでは SHA-256 だけで安く、上限が無いとブラウザの鍵導出の速さだけで試せてしまう
 */
export const PASSWORD_CHANGE_FAILURE_LIMIT: Limit = { windowMs: 15 * 60_000, max: 5 };

/**
 * IP 単位の回数のキーに使う、接続元のまとまり。IPv6 は /64 ごとにまとめる（ふつう 1 つの回線に /64 が割り当てられ、
 * アドレスを替えるだけで別のキーになってしまうため）。IPv4（と IPv4 射影アドレス）はそのまま。読めない値はそのまま返す
 */
export function clientBucket(ip: string): string {
	if (!ip.includes(':')) return ip;
	const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
	if (mapped) return mapped[1];
	const halves = ip.split('::');
	if (halves.length > 2) return ip;
	const groups = (s: string | undefined) => (s ? s.split(':') : []);
	// 末尾に IPv4 の形（a.b.c.d）があれば 2 グループ分
	const width = (g: string[]) => g.reduce((n, x) => n + (x.includes('.') ? 2 : 1), 0);
	const head = groups(halves[0]);
	const tail = groups(halves[1]);
	const full =
		halves.length === 2
			? [...head, ...Array<string>(Math.max(0, 8 - width(head) - width(tail))).fill('0'), ...tail]
			: head;
	const prefix = full.slice(0, 4);
	if (prefix.length < 4 || !prefix.every((g) => /^[\da-f]{1,4}$/i.test(g))) return ip;
	return `${prefix.map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

/**
 * key の回数を 1 増やし、窓の中の回数（この回を含む）を返す文。窓が過ぎていれば 1 から数え直す（lastRequest は窓の開始時刻）。
 * 読んでから書くと、同時に来たリクエストがどれも同じ回数を読んで通り、書き込みも互いに上書きして数え漏れるので、1 文で増やす。
 * 返した count が limit.max 以下なら許可（consumeRateLimit と同じ）。ほかの文と同じ db.batch で送るときに使う
 */
export function hitQuery(db: DB, key: string, limit: Limit, now: number = Date.now()) {
	const expired = sql`${now} - ${rateLimit.lastRequest} >= ${limit.windowMs}`;
	return db
		.insert(rateLimit)
		.values({ id: uuidv7(), key, count: 1, lastRequest: now })
		.onConflictDoUpdate({
			target: rateLimit.key,
			set: {
				count: sql`case when ${expired} then 1 else ${rateLimit.count} + 1 end`,
				lastRequest: sql`case when ${expired} then ${now} else ${rateLimit.lastRequest} end`
			}
		})
		.returning({ count: rateLimit.count });
}

/** 数えた分を 1 つ戻す文 */
function releaseQuery(db: DB, keys: string[]) {
	return db
		.update(rateLimit)
		.set({ count: sql`max(${rateLimit.count} - 1, 0)` })
		.where(inList(rateLimit.key, keys));
}

/**
 * 固定窓のレート制限。1 回分を数え、窓の中で max 回までなら true。キーは better-auth と衝突しないよう呼び出し側で `app:` を付ける。
 * IP 単位のキーには clientBucket を使う
 */
export async function consumeRateLimit(
	db: DB,
	key: string,
	limit: Limit,
	now: number = Date.now()
): Promise<boolean> {
	const [row] = await hitQuery(db, key, limit, now);
	return row.count <= limit.max;
}

function loginKeys(ip: string, email: string) {
	const bucket = clientBucket(ip);
	return {
		ipEmail: `app:login-fail:${bucket}:${email}`,
		email: `app:login-fail-email:${email}`,
		ip: `app:login-fail-ip:${bucket}`
	};
}

/**
 * パスワードを照合する前に、ログイン 1 回分を失敗として数える（成功したら recordLoginSuccess で戻す）。
 * 照合の後に数えると、同時に送った試行がどれも数える前の回数を見て通ってしまうため。
 * どれかの上限を超えたら false（その回は試させない）。そのときは上限を超えていない数えを戻す
 * （止めた試行で、同じ IP のほかの人や、ほかの IP からのその人の回数を増やさない）
 */
export async function reserveLoginAttempt(
	db: DB,
	ip: string,
	email: string,
	now: number = Date.now()
): Promise<boolean> {
	const keys = loginKeys(ip, email);
	const [[ipEmail], [byEmail], [byIp]] = await db.batch([
		hitQuery(db, keys.ipEmail, LOGIN_FAILURE_LIMIT, now),
		hitQuery(db, keys.email, LOGIN_EMAIL_FAILURE_LIMIT, now),
		hitQuery(db, keys.ip, LOGIN_IP_FAILURE_LIMIT, now)
	]);
	const counts = [
		[keys.ipEmail, ipEmail.count <= LOGIN_FAILURE_LIMIT.max],
		[keys.email, byEmail.count <= LOGIN_EMAIL_FAILURE_LIMIT.max],
		[keys.ip, byIp.count <= LOGIN_IP_FAILURE_LIMIT.max]
	] as const;
	if (counts.every(([, ok]) => ok)) return true;
	await releaseQuery(
		db,
		counts.filter(([, ok]) => ok).map(([key]) => key)
	);
	return false;
}

/**
 * 成功したら、その IP からのそのメールアドレスの失敗回数を消し、メールアドレス単位と IP 全体の数えは今回の分だけ戻す
 * （メールアドレス単位を消すと、ほかの IP から試している人の回数まで消えるため）
 */
export async function recordLoginSuccess(db: DB, ip: string, email: string): Promise<void> {
	const keys = loginKeys(ip, email);
	await db.batch([
		db.delete(rateLimit).where(eq(rateLimit.key, keys.ipEmail)),
		releaseQuery(db, [keys.email, keys.ip])
	]);
}

const passwordChangeKey = (userId: string) => `app:password-change-fail:${userId}`;

/** パスワード変更のロックが解けるまでの時間（ms）。ロックされていなければ 0 */
export async function passwordChangeLockedFor(
	db: DB,
	userId: string,
	now: number = Date.now()
): Promise<number> {
	const limit = PASSWORD_CHANGE_FAILURE_LIMIT;
	const [row] = await db
		.select()
		.from(rateLimit)
		.where(eq(rateLimit.key, passwordChangeKey(userId)));
	if (!row || row.count < limit.max) return 0;
	return Math.max(0, row.lastRequest + limit.windowMs - now);
}

export async function recordPasswordChangeFailure(
	db: DB,
	userId: string,
	now: number = Date.now()
): Promise<void> {
	await consumeRateLimit(db, passwordChangeKey(userId), PASSWORD_CHANGE_FAILURE_LIMIT, now);
}

export async function recordPasswordChangeSuccess(db: DB, userId: string): Promise<void> {
	await db.delete(rateLimit).where(eq(rateLimit.key, passwordChangeKey(userId)));
}
