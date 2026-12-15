// アカウントの表示名・ふりがな（アルファベット）・アイコン写真（アカウント設定）。
// アイコン写真は R2 の user-avatar/{id} に置き、ID（`<uuid>.<拡張子>`）を user.image に書く。
// user.image は better-auth の欄なので、書き換えは auth.api.updateUser に任せる（Cookie のセッションも書き直し、
// サイドバーの自分のアイコンがすぐ変わる）。担当者の候補（project_assignable）はトリガーが作り直す
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { isSafeImage } from '#lib/attachment-rules.ts';
import { avatarContentType, avatarIdFor, MAX_AVATAR_BYTES } from '#lib/avatar.ts';
import { authorize } from '../authz';
import type { AppContext } from '../context';
import { user } from '../db/schema';
import { AppError } from '../errors';
import { normalizeContentType } from './attachments';

const r2KeyOf = (id: string) => `user-avatar/${id}`;

/** user.image を書き換える（better-auth の updateUser。Cookie のセッションも書き直す） */
export type ImageWriter = (image: string | null) => Promise<void>;

/**
 * 表示名とふりがなを保存する。変わったものだけ書く（書くたびに、参加しているプロジェクトの担当者の候補を
 * トリガーが作り直すため）。表示名は Cookie のセッションにも入るので、better-auth の updateUser（writeName）で書く
 */
export async function saveProfile(
	ctx: AppContext,
	input: { name: string; romaji: string | null },
	writeName: (name: string) => Promise<void>
): Promise<void> {
	authorize(ctx.actor, 'account:modify');
	const [cur] = await ctx.db
		.select({ name: user.name, romaji: user.nameRomaji })
		.from(user)
		.where(eq(user.id, ctx.actor.id));
	if (!cur) throw new AppError('not_found', 'アカウントが見つかりません');
	if (cur.name !== input.name) await writeName(input.name);
	if (cur.romaji !== input.romaji) {
		await ctx.db.update(user).set({ nameRomaji: input.romaji }).where(eq(user.id, ctx.actor.id));
	}
}

/** 自分のアイコン写真の ID（Cookie のセッションは数分古いことがあるので DB を読む） */
async function currentImage(ctx: AppContext): Promise<string | null> {
	const [row] = await ctx.db
		.select({ image: user.image })
		.from(user)
		.where(eq(user.id, ctx.actor.id));
	return row?.image ?? null;
}

/** 自分のアイコン写真を差し替える。古い写真は後で消す */
export async function setAvatar(ctx: AppContext, file: unknown, write: ImageWriter): Promise<void> {
	authorize(ctx.actor, 'account:modify');
	if (!(file instanceof File) || file.size === 0)
		throw new AppError('validation', '画像を選択してください');
	const contentType = normalizeContentType(file.type);
	const id = isSafeImage(contentType) ? avatarIdFor(uuidv7(), contentType) : null;
	if (!id) throw new AppError('validation', 'PNG・JPEG・GIF・WebP の画像を選択してください');
	if (file.size > MAX_AVATAR_BYTES) throw new AppError('validation', '画像は1MB以下にしてください');

	const old = await currentImage(ctx);
	await ctx.bucket.put(r2KeyOf(id), file, { httpMetadata: { contentType } });
	try {
		await write(id);
	} catch (e) {
		await ctx.bucket.delete(r2KeyOf(id));
		throw e;
	}
	deleteLater(ctx, old);
}

/** 自分のアイコン写真を外す（名前の 1 文字目のアイコンに戻る） */
export async function removeAvatar(ctx: AppContext, write: ImageWriter): Promise<void> {
	authorize(ctx.actor, 'account:modify');
	const old = await currentImage(ctx);
	if (!old) return;
	await write(null);
	deleteLater(ctx, old);
}

/**
 * アイコン写真を開く。ログインしていれば誰の写真でも開ける（ID は推測できず、写真は担当者などを見られる画面で配る）。
 * 外した・差し替えた写真は R2 から消すので not_found
 */
export async function openAvatar(ctx: AppContext, id: string) {
	const contentType = avatarContentType(id);
	const obj = contentType && (await ctx.bucket.get(r2KeyOf(id)));
	if (!contentType || !obj) throw new AppError('not_found', '画像が見つかりません');
	return { contentType, body: obj.body };
}

function deleteLater(ctx: AppContext, id: string | null) {
	// ID の形でないもの（better-auth の image に外部の URL が入っているなど）は R2 に無いので消さない
	if (!id || !avatarContentType(id)) return;
	ctx.waitUntil(
		ctx.bucket.delete(r2KeyOf(id)).catch((e) => console.error('avatar delete failed', e))
	);
}
