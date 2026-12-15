/** 画面に出す人（名前とアイコン写真の ID）。写真がなければ名前の 1 文字目をアイコンにする（UserAvatar.svelte） */
export type UserChip = { name: string; image: string | null };

/** アイコン写真の上限（1MB）。ちょうどは可。画面では送る前に AVATAR_PX 四方に縮めるので、ふつうはずっと小さい */
export const MAX_AVATAR_BYTES = 1024 * 1024;

/** 送る前に縮める大きさ（px）。表示は最大 64px なので、高精細の画面でも足りる大きさ */
export const AVATAR_PX = 256;

/** アイコン写真の形式と、ID の末尾に付ける拡張子 */
const AVATAR_EXT: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/gif': 'gif',
	'image/webp': 'webp'
};
const TYPE_OF_EXT = Object.fromEntries(Object.entries(AVATAR_EXT).map(([t, e]) => [e, t]));

/**
 * アイコン写真の ID（`<uuid>.<拡張子>`）。拡張子で形式が分かるので、配るときに DB も R2 の属性も読まない。
 * 形式は送られた画像の Content-Type（PNG・JPEG・GIF・WebP のどれか）で決める
 */
export function avatarIdFor(uuid: string, contentType: string): string | null {
	const ext = AVATAR_EXT[contentType];
	return ext ? `${uuid}.${ext}` : null;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.([a-z]+)$/;

/** アイコン写真の ID の Content-Type。ID の形でなければ null（R2 のキーに使う前に確かめる） */
export function avatarContentType(id: string): string | null {
	const ext = ID.exec(id)?.[1];
	return (ext && TYPE_OF_EXT[ext]) || null;
}

/** 写真ごとに ID が変わるので、同じ URL の画像は変わらない */
export function avatarUrl(id: string): string {
	return `/avatars/${id}`;
}

/** 写真がないときのアイコンの文字（名前の 1 文字目。英字は大文字） */
export function avatarInitial(name: string): string {
	const [first] = name.trim();
	return first ? first.toUpperCase() : '?';
}

/** ふりがな（アルファベット）の上限の文字数 */
export const MAX_ROMAJI_LENGTH = 50;

/** ふりがな（アルファベット）に使える文字（英数字・空白・ハイフン・ピリオド・アポストロフィ） */
export const ROMAJI_RE = /^[A-Za-z0-9 .'-]*$/;

/**
 * ふりがな・メンションの入力を比べる形にする。全角の英数字は半角にし、英数字以外（空白・記号）を除いて小文字にする
 * （「Yamada Taro」は「yamadataro」。「@yamadat」でも「@taro」でも当たる）
 */
export function romajiKey(s: string): string {
	return s
		.normalize('NFKC')
		.toLowerCase()
		.replace(/[^a-z0-9]/g, '');
}

/**
 * 選んだ写真を AVATAR_PX 四方（短い辺に合わせて中央を切り抜く）の WebP にする（ブラウザが WebP を書き出せなければ JPEG）。
 * 読めない画像は null（そのまま送り、サーバーが形式と大きさを確かめる）
 */
export async function shrinkAvatar(file: File): Promise<File | null> {
	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(file);
	} catch {
		return null;
	}
	const side = Math.min(bitmap.width, bitmap.height);
	const px = Math.min(AVATAR_PX, side);
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = px;
	const g = canvas.getContext('2d');
	if (!g) return null;
	const draw = (background?: string) => {
		g.clearRect(0, 0, px, px);
		if (background) {
			g.fillStyle = background;
			g.fillRect(0, 0, px, px);
		}
		g.drawImage(
			bitmap,
			(bitmap.width - side) / 2,
			(bitmap.height - side) / 2,
			side,
			side,
			0,
			0,
			px,
			px
		);
	};
	const toBlob = (type: string) =>
		new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
	draw();
	let blob = await toBlob('image/webp');
	// WebP を書き出せないブラウザは PNG を返す。写真は PNG だと大きいので、白地の JPEG にする
	if (!blob || blob.type !== 'image/webp') {
		draw('#fff');
		blob = await toBlob('image/jpeg');
	}
	bitmap.close();
	if (!blob) return null;
	const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
	return new File([blob], `avatar.${ext}`, { type: blob.type });
}
