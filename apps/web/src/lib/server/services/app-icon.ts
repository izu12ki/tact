// サイドバーの左上のアイコン（管理者の「設定」）。画像は R2 の app-icon/{id} に置き、ID（`<uuid>.<拡張子>`）を
// instance_setting.app_icon_id に書く。サイドバーはレイアウトの load で ID を読む（プロジェクト一覧と同じ D1 の 1 往復）
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { MAX_APP_ICON_BYTES } from '#lib/app-icon.ts';
import { isSafeImage } from '#lib/attachment-rules.ts';
import { avatarContentType, avatarIdFor } from '#lib/avatar.ts';
import { m } from '#lib/paraglide/messages.js';
import { authorize } from '../authz';
import type { AppContext, BaseContext } from '../context';
import { instanceSetting } from '../db/schema';
import { AppError } from '../errors';
import { normalizeContentType } from './attachments';
import { INSTANCE_SETTING_ID } from './instance-settings';

const r2KeyOf = (id: string) => `app-icon/${id}`;

/** アイコン画像の ID。設定していなければ null（Tact のロゴ） */
export async function getAppIconId(ctx: BaseContext): Promise<string | null> {
	const [[row]] = await ctx.readBatch([
		ctx.db
			.select({ appIconId: instanceSetting.appIconId })
			.from(instanceSetting)
			.where(eq(instanceSetting.id, INSTANCE_SETTING_ID))
	]);
	return row?.appIconId ?? null;
}

async function writeAppIconId(ctx: AppContext, appIconId: string | null): Promise<void> {
	await ctx.db
		.insert(instanceSetting)
		.values({ id: INSTANCE_SETTING_ID, appIconId })
		.onConflictDoUpdate({
			target: instanceSetting.id,
			set: { appIconId, updatedAt: new Date() }
		});
}

/** アイコン画像を差し替える。古い画像は後で消す */
export async function setAppIcon(ctx: AppContext, file: unknown): Promise<void> {
	authorize(ctx.actor, 'settings:manage');
	if (!(file instanceof File) || file.size === 0)
		throw new AppError('validation', m.error_app_icon_required());
	const contentType = normalizeContentType(file.type);
	const id = isSafeImage(contentType) ? avatarIdFor(uuidv7(), contentType) : null;
	if (!id) throw new AppError('validation', m.error_app_icon_type());
	if (file.size > MAX_APP_ICON_BYTES)
		throw new AppError('validation', m.error_app_icon_too_large());

	const old = await getAppIconId(ctx);
	await ctx.bucket.put(r2KeyOf(id), file, { httpMetadata: { contentType } });
	try {
		await writeAppIconId(ctx, id);
	} catch (e) {
		await ctx.bucket.delete(r2KeyOf(id));
		throw e;
	}
	deleteLater(ctx, old);
}

/** アイコン画像を外す（Tact のロゴに戻る） */
export async function removeAppIcon(ctx: AppContext): Promise<void> {
	authorize(ctx.actor, 'settings:manage');
	const old = await getAppIconId(ctx);
	if (!old) return;
	await writeAppIconId(ctx, null);
	deleteLater(ctx, old);
}

/**
 * アイコン画像を開く。ログインしていれば誰でも開ける（サイドバーに出すため）。DB は読まない。
 * 外した・差し替えた画像は R2 から消すので not_found
 */
export async function openAppIcon(ctx: AppContext, id: string) {
	const contentType = avatarContentType(id);
	const obj = contentType && (await ctx.bucket.get(r2KeyOf(id)));
	if (!contentType || !obj) throw new AppError('not_found', m.error_app_icon_not_found());
	return { contentType, body: obj.body };
}

function deleteLater(ctx: AppContext, id: string | null) {
	if (!id || !avatarContentType(id)) return;
	ctx.waitUntil(
		ctx.bucket.delete(r2KeyOf(id)).catch((e) => console.error('app icon delete failed', e))
	);
}
