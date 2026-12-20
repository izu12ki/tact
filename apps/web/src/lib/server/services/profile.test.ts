import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { avatarContentType, avatarUrl, MAX_AVATAR_BYTES } from '#lib/avatar.ts';
import { createMemoryStore } from '../attachment-store';
import type { Actor } from '../authz';
import type { DB } from '../db';
import { user } from '../db/schema';
import { createTestBase, createTestDb, ctxOf, seedProject, seedUser } from '../test-utils';
import { assignableUsersQuery } from './projects';
import { ofProject } from './project-access';
import { openAvatar, removeAvatar, saveFirstLocale, saveProfile, setAvatar } from './profile';

const file = (type: string, size = 8) => new File([new Uint8Array(size)], 'me', { type });

describe('profile', () => {
	let db: DB;
	let base: ReturnType<typeof createTestBase>;
	let store: ReturnType<typeof createMemoryStore>;
	let member: Actor, other: Actor, viewer: Actor;
	const as = (a: Actor) => ctxOf(base, a);
	/** better-auth の updateUser の代わりに、user.image を直接書く */
	const writer = (a: Actor) => async (image: string | null) => {
		await db.update(user).set({ image }).where(eq(user.id, a.id));
	};
	const imageOf = async (a: Actor) =>
		(await db.select({ image: user.image }).from(user).where(eq(user.id, a.id)))[0].image;

	beforeEach(async () => {
		db = await createTestDb();
		store = createMemoryStore();
		base = createTestBase(db, { bucket: store });
		member = await seedUser(db, 'member', 'member');
		other = await seedUser(db, 'member', 'other');
		viewer = await seedUser(db, 'viewer', 'viewer');
		await seedProject(db, { key: 'ACME', members: [member, other] });
	});

	it('写真を設定すると、ID（拡張子付き）を user.image に書き、ログインした人なら誰でも開ける', async () => {
		await setAvatar(as(member), file('image/webp'), writer(member));
		const id = await imageOf(member);
		expect(id).toMatch(/^[0-9a-f-]{36}\.webp$/);
		expect(avatarUrl(id!)).toBe(`/avatars/${id}`);
		expect([...store.objects.keys()]).toEqual([`user-avatar/${id}`]);
		expect((await openAvatar(as(other), id!)).contentType).toBe('image/webp');
		expect((await openAvatar(as(viewer), id!)).contentType).toBe('image/webp');
		// 担当者の候補にも入る（トリガー）
		const [cand] = (await assignableUsersQuery(db, ofProject(db, 'ACME'))).filter(
			(u) => u.id === member.id
		);
		expect(cand.image).toBe(id);
	});

	it('形式ごとに拡張子を付け、ID の形でないものは開けない', async () => {
		for (const [type, ext] of [
			['image/png', 'png'],
			['image/jpeg', 'jpg'],
			['image/gif', 'gif']
		]) {
			await setAvatar(as(member), file(type), writer(member));
			const id = (await imageOf(member))!;
			expect(id.endsWith(`.${ext}`)).toBe(true);
			expect(avatarContentType(id)).toBe(type);
		}
		for (const bad of ['x', '../x.png', `${'0'.repeat(36)}.png`, 'abc.svg']) {
			await expect(openAvatar(as(member), bad)).rejects.toMatchObject({ code: 'not_found' });
		}
	});

	it('差し替えると古い写真を消し、外すと写真も消す', async () => {
		await setAvatar(as(member), file('image/png'), writer(member));
		const first = await imageOf(member);
		await setAvatar(as(member), file('image/png', 16), writer(member));
		await Promise.all(base.pending);
		const second = await imageOf(member);
		expect(second).not.toBe(first);
		expect([...store.objects.keys()]).toEqual([`user-avatar/${second}`]);
		await expect(openAvatar(as(member), first!)).rejects.toMatchObject({ code: 'not_found' });

		await removeAvatar(as(member), writer(member));
		await Promise.all(base.pending);
		expect(await imageOf(member)).toBeNull();
		expect(store.objects.size).toBe(0);
	});

	it('画像でない・大きすぎる・空のファイルは断り、何も残さない', async () => {
		await expect(
			setAvatar(as(member), file('image/svg+xml'), writer(member))
		).rejects.toMatchObject({ code: 'validation' });
		await expect(
			setAvatar(as(member), file('image/png', MAX_AVATAR_BYTES + 1), writer(member))
		).rejects.toMatchObject({ code: 'validation' });
		await expect(setAvatar(as(member), file('image/png', 0), writer(member))).rejects.toMatchObject(
			{
				code: 'validation'
			}
		);
		await expect(setAvatar(as(member), 'x', writer(member))).rejects.toMatchObject({
			code: 'validation'
		});
		// ちょうど上限は可
		await setAvatar(as(member), file('image/png', MAX_AVATAR_BYTES), writer(member));
		expect(store.objects.size).toBe(1);
	});

	it('書き込みに失敗したら、置いた写真を消す', async () => {
		const failing = async () => {
			throw new Error('db down');
		};
		await expect(setAvatar(as(member), file('image/png'), failing)).rejects.toThrow('db down');
		expect(store.objects.size).toBe(0);
	});

	it('閲覧者は写真もふりがなも変えられない', async () => {
		await expect(setAvatar(as(viewer), file('image/png'), writer(viewer))).rejects.toMatchObject({
			code: 'forbidden'
		});
		await expect(removeAvatar(as(viewer), writer(viewer))).rejects.toMatchObject({
			code: 'forbidden'
		});
		await expect(
			saveProfile(as(viewer), { name: 'v', romaji: 'v' }, async () => {})
		).rejects.toMatchObject({ code: 'forbidden' });
	});

	it('表示名とふりがなは、変わったものだけ書く', async () => {
		const names: string[] = [];
		const writeName = async (name: string) => {
			names.push(name);
			await db.update(user).set({ name }).where(eq(user.id, member.id));
		};
		await saveProfile(as(member), { name: 'member', romaji: 'Mem Ber' }, writeName);
		expect(names).toEqual([]);
		const row = async () =>
			(
				await db
					.select({ name: user.name, romaji: user.nameRomaji })
					.from(user)
					.where(eq(user.id, member.id))
			)[0];
		expect(await row()).toEqual({ name: 'member', romaji: 'Mem Ber' });

		await saveProfile(as(member), { name: 'メンバー', romaji: 'Mem Ber' }, writeName);
		expect(names).toEqual(['メンバー']);
		await saveProfile(as(member), { name: 'メンバー', romaji: null }, writeName);
		expect(await row()).toEqual({ name: 'メンバー', romaji: null });
		expect(names).toEqual(['メンバー']);
	});
	it('saveFirstLocale はアカウントに言語が無いときだけ保存し、閲覧者は保存しない', async () => {
		const localeOf = async (a: Actor) =>
			(await db.select({ locale: user.locale }).from(user).where(eq(user.id, a.id)))[0].locale;
		await saveFirstLocale(db, member, 'en');
		expect(await localeOf(member)).toBe('en');
		// 選んだ言語は上書きしない
		await saveFirstLocale(db, member, 'ja');
		expect(await localeOf(member)).toBe('en');
		await saveFirstLocale(db, viewer, 'en');
		expect(await localeOf(viewer)).toBeNull();
	});
});
