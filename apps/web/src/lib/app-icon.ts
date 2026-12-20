// サイドバーの左上のアイコン（管理者が「設定」で変える）。ID はアイコン写真と同じ形（`<uuid>.<拡張子>`。avatar.ts）で、
// 拡張子で形式が分かるので、配るときに DB を読まない。画面では送る前にアイコン写真と同じく縮める（avatar.ts の shrinkAvatar）

/** 画像の上限（1MB）。ちょうどは可 */
export const MAX_APP_ICON_BYTES = 1024 * 1024;

/** 画像ごとに ID が変わるので、同じ URL の画像は変わらない */
export function appIconUrl(id: string): string {
	return `/app-icon/${id}`;
}
