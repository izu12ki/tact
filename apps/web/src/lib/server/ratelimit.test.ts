import { describe, expect, it } from 'vitest';
import { rateLimit } from './db/schema';
import {
	clientBucket,
	consumeRateLimit,
	passwordChangeLockedFor,
	recordLoginSuccess,
	recordPasswordChangeFailure,
	recordPasswordChangeSuccess,
	reserveLoginAttempt
} from './ratelimit';
import { createTestDb } from './test-utils';

describe('consumeRateLimit', () => {
	it('窓の中で max 回までは許可し、それを超えたら拒否、窓が過ぎたらリセット', async () => {
		const db = await createTestDb();
		const limit = { windowMs: 1000, max: 2 };
		expect(await consumeRateLimit(db, 'k', limit, 0)).toBe(true);
		expect(await consumeRateLimit(db, 'k', limit, 10)).toBe(true);
		expect(await consumeRateLimit(db, 'k', limit, 20)).toBe(false);
		expect(await consumeRateLimit(db, 'other', limit, 20)).toBe(true);
		expect(await consumeRateLimit(db, 'k', limit, 1001)).toBe(true);
		expect(await consumeRateLimit(db, 'k', limit, 1002)).toBe(true);
		expect(await consumeRateLimit(db, 'k', limit, 1003)).toBe(false);
	});

	it('同時に来ても数え漏れず、max 回だけ通す', async () => {
		const db = await createTestDb();
		const limit = { windowMs: 60_000, max: 3 };
		const results = await Promise.all(
			Array.from({ length: 20 }, () => consumeRateLimit(db, 'k', limit, 0))
		);
		expect(results.filter(Boolean)).toHaveLength(3);
		const [row] = await db.select().from(rateLimit);
		expect(row.count).toBe(20);
	});
});

describe('clientBucket', () => {
	it('IPv4 はそのまま、IPv4 射影アドレスは IPv4 にする', () => {
		expect(clientBucket('203.0.113.5')).toBe('203.0.113.5');
		expect(clientBucket('::ffff:203.0.113.5')).toBe('203.0.113.5');
	});

	it('IPv6 は /64 にまとめる（省略・大文字・先頭の 0 の違いをそろえる）', () => {
		const bucket = '2001:db8:1:2::/64';
		expect(clientBucket('2001:db8:1:2::a')).toBe(bucket);
		expect(clientBucket('2001:0DB8:0001:0002:ffff:1:2:3')).toBe(bucket);
		expect(clientBucket('2001:db8:1:2:0:0:0:1')).toBe(bucket);
		expect(clientBucket('2001:db8:1:3::a')).toBe('2001:db8:1:3::/64');
		expect(clientBucket('2001:db8::1')).toBe('2001:db8:0:0::/64');
		expect(clientBucket('::1')).toBe('0:0:0:0::/64');
		expect(clientBucket('64:ff9b::192.0.2.1')).toBe('64:ff9b:0:0::/64');
	});

	it('読めない値はそのまま', () => {
		expect(clientBucket('unknown')).toBe('unknown');
		expect(clientBucket('1::2::3')).toBe('1::2::3');
		expect(clientBucket('zz:1:2:3::')).toBe('zz:1:2:3::');
	});
});

describe('login attempt limits', () => {
	const ip = '1.2.3.4';
	/** 失敗した試行（数えたまま戻さない） */
	const fail = (
		db: Awaited<ReturnType<typeof createTestDb>>,
		email: string,
		at: number,
		from = ip
	) => reserveLoginAttempt(db, from, email, at);
	/** 成功した試行 */
	const succeed = async (
		db: Awaited<ReturnType<typeof createTestDb>>,
		email: string,
		from = ip
	) => {
		const ok = await reserveLoginAttempt(db, from, email, 0);
		if (ok) await recordLoginSuccess(db, from, email);
		return ok;
	};

	it('成功したログインは数えず、失敗だけで IP+メール単位に 5 回で止める', async () => {
		const db = await createTestDb();
		for (let i = 0; i < 40; i++) expect(await succeed(db, 'a@example.com')).toBe(true);

		for (let i = 0; i < 5; i++) expect(await fail(db, 'a@example.com', i)).toBe(true);
		expect(await fail(db, 'a@example.com', 10)).toBe(false);
		// 同じ IP の別ユーザーは影響を受けない（社内 NAT 想定）
		expect(await fail(db, 'b@example.com', 10)).toBe(true);
		// 15 分経てば解除
		expect(await fail(db, 'a@example.com', 15 * 60_000)).toBe(true);
	});

	it('成功するとそのメールアドレスの失敗回数はリセットされる', async () => {
		const db = await createTestDb();
		for (let i = 0; i < 4; i++) await fail(db, 'a@example.com', i);
		expect(await succeed(db, 'a@example.com')).toBe(true);
		for (let i = 0; i < 5; i++) expect(await fail(db, 'a@example.com', 10 + i)).toBe(true);
		expect(await fail(db, 'a@example.com', 20)).toBe(false);
	});

	it('同時に送った試行も 1 回ずつ数え、5 回分だけ通す', async () => {
		const db = await createTestDb();
		const results = await Promise.all(
			Array.from({ length: 30 }, () => fail(db, 'a@example.com', 0))
		);
		expect(results.filter(Boolean)).toHaveLength(5);
	});

	it('IP 全体の失敗は 30 回で止める（総当たり対策）', async () => {
		const db = await createTestDb();
		for (let i = 0; i < 30; i++) expect(await fail(db, `u${i}@example.com`, i)).toBe(true);
		expect(await fail(db, 'new@example.com', 40)).toBe(false);
		expect(await fail(db, 'new@example.com', 40, '5.6.7.8')).toBe(true);
	});

	it('IPv6 は /64 ごとに数える（アドレスを替えても同じ回数）', async () => {
		const db = await createTestDb();
		for (let i = 0; i < 5; i++)
			expect(await fail(db, 'a@example.com', i, `2001:db8:1:2::${i + 1}`)).toBe(true);
		expect(await fail(db, 'a@example.com', 10, '2001:db8:1:2:ffff::9')).toBe(false);
		expect(await fail(db, 'a@example.com', 10, '2001:db8:1:3::1')).toBe(true);
	});

	it('メールアドレス単位の失敗は、IP をまたいで 20 回で止める', async () => {
		const db = await createTestDb();
		for (let i = 0; i < 20; i++)
			expect(await fail(db, 'a@example.com', i, `10.0.${i}.1`)).toBe(true);
		expect(await fail(db, 'a@example.com', 30, '10.0.99.1')).toBe(false);
		expect(await fail(db, 'b@example.com', 30, '10.0.99.1')).toBe(true);
		expect(await fail(db, 'a@example.com', 15 * 60_000, '10.0.99.1')).toBe(true);
	});

	it('止めた試行は、ほかの数え（同じ IP のほかの人・ほかの IP からのその人）を増やさない', async () => {
		const db = await createTestDb();
		for (let i = 0; i < 5; i++) await fail(db, 'a@example.com', i);
		for (let i = 0; i < 50; i++) expect(await fail(db, 'a@example.com', 10)).toBe(false);
		// IP 全体は a の 5 回だけ。あと 25 人分は失敗できる
		for (let i = 0; i < 25; i++) expect(await fail(db, `u${i}@example.com`, 20)).toBe(true);
		expect(await fail(db, 'x@example.com', 20)).toBe(false);
		// a のメールアドレス単位も 5 回だけ。ほかの IP からはまだ試せる
		expect(await fail(db, 'a@example.com', 20, '5.6.7.8')).toBe(true);
	});
});

describe('password change failure limits', () => {
	it('現在のパスワードの間違いはユーザー単位に 5 回でロックし、ロックの残り時間を返す', async () => {
		const db = await createTestDb();
		for (let i = 0; i < 5; i++) {
			expect(await passwordChangeLockedFor(db, 'u1', i)).toBe(0);
			await recordPasswordChangeFailure(db, 'u1', i);
		}
		// 窓は 1 回目の失敗（時刻 0）から 15 分
		expect(await passwordChangeLockedFor(db, 'u1', 4)).toBe(15 * 60_000 - 4);
		expect(await passwordChangeLockedFor(db, 'u1', 10 * 60_000)).toBe(5 * 60_000);
		expect(await passwordChangeLockedFor(db, 'u2', 10)).toBe(0);
		expect(await passwordChangeLockedFor(db, 'u1', 15 * 60_000)).toBe(0);
	});

	it('変更できたら失敗回数はリセットされる', async () => {
		const db = await createTestDb();
		for (let i = 0; i < 4; i++) await recordPasswordChangeFailure(db, 'u1', i);
		await recordPasswordChangeSuccess(db, 'u1');
		await recordPasswordChangeFailure(db, 'u1', 10);
		expect(await passwordChangeLockedFor(db, 'u1', 11)).toBe(0);
	});
});
