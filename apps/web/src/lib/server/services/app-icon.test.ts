import { beforeEach, describe, expect, it } from 'vitest';
import { appIconUrl, MAX_APP_ICON_BYTES } from '#lib/app-icon.ts';
import { createMemoryStore } from '../attachment-store';
import { type Actor, DEFAULT_HEAVY_OPS_POLICY } from '../authz';
import type { DB } from '../db';
import { createTestBase, createTestDb, ctxOf, seedUser } from '../test-utils';
import { getAppIconId, openAppIcon, removeAppIcon, setAppIcon } from './app-icon';
import { getHeavyOpsPolicy, updateHeavyOpsPolicy } from './instance-settings';

const png = (size = 8) => new File([new Uint8Array(size)], 'logo.png', { type: 'image/png' });

describe('sidebar icon', () => {
	let db: DB;
	let base: ReturnType<typeof createTestBase>;
	let store: ReturnType<typeof createMemoryStore>;
	let admin: Actor, member: Actor;
	const as = (a: Actor) => ctxOf(base, a);

	beforeEach(async () => {
		db = await createTestDb();
		store = createMemoryStore();
		base = createTestBase(db, { bucket: store });
		admin = await seedUser(db, 'admin');
		member = await seedUser(db, 'member');
	});

	it('設定していなければ null。管理者が設定すると、ログインしている人は誰でも開ける', async () => {
		expect(await getAppIconId(base)).toBeNull();
		await setAppIcon(as(admin), png());
		const id = await getAppIconId(base);
		expect(id).toMatch(/^[0-9a-f-]{36}\.png$/);
		expect(appIconUrl(id!)).toBe(`/app-icon/${id}`);
		expect([...store.objects.keys()]).toEqual([`app-icon/${id}`]);
		expect((await openAppIcon(as(member), id!)).contentType).toBe('image/png');
		// ID の形でないもの（R2 のほかのキーを指そうとするもの）は開かない
		await expect(openAppIcon(as(member), 'missing')).rejects.toMatchObject({
			code: 'not_found'
		});
		// 設定の行が無いところから作っても、重い操作の設定は既定値のまま
		expect(await getHeavyOpsPolicy(base)).toEqual(DEFAULT_HEAVY_OPS_POLICY);
	});

	it('差し替えると古い画像を消し、外すと画像も消す。重い操作の設定を保存してもアイコンは残る', async () => {
		await setAppIcon(as(admin), png());
		const first = await getAppIconId(base);
		await setAppIcon(as(admin), png(16));
		await Promise.all(base.pending);
		const second = await getAppIconId(base);
		expect(second).not.toBe(first);
		expect([...store.objects.keys()]).toEqual([`app-icon/${second}`]);

		await updateHeavyOpsPolicy(as(admin), { api: 'admin', export: 'admin', bulkEdit: 'admin' });
		expect(await getAppIconId(base)).toBe(second);

		await removeAppIcon(as(admin));
		await Promise.all(base.pending);
		expect(await getAppIconId(base)).toBeNull();
		expect(store.objects.size).toBe(0);
		await expect(openAppIcon(as(member), second!)).rejects.toMatchObject({ code: 'not_found' });
		expect((await getHeavyOpsPolicy(base)).api).toBe('admin');
	});

	it('画像でないもの・大きすぎる画像は設定できない。管理者以外は変えられない', async () => {
		const cases: [unknown, string][] = [
			[null, '画像を選択してください'],
			[new File([], 'empty.png', { type: 'image/png' }), '画像を選択してください'],
			[
				new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }),
				'PNG・JPEG・GIF・WebP の画像を選択してください'
			],
			[png(MAX_APP_ICON_BYTES + 1), '画像は1MB以下にしてください']
		];
		for (const [file, message] of cases) {
			await expect(setAppIcon(as(admin), file)).rejects.toMatchObject({
				code: 'validation',
				message
			});
		}
		await setAppIcon(as(admin), png(MAX_APP_ICON_BYTES));
		await expect(setAppIcon(as(member), png())).rejects.toMatchObject({ code: 'forbidden' });
		await expect(removeAppIcon(as(member))).rejects.toMatchObject({ code: 'forbidden' });
		expect(store.objects.size).toBe(1);
	});
});
