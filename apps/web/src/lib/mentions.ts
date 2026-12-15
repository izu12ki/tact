import { romajiKey } from './avatar';

export interface MentionCandidate {
	id: string;
	name: string;
	/** ふりがな（アルファベット）。@ の後にこの文字を打っても候補に出す */
	romaji?: string | null;
	/** アイコン写真の ID */
	image?: string | null;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** `@[表示名](user:<uuid>)`。キャプチャ 1 = 表示名、2 = userId */
export const MENTION_SOURCE = `@\\[([^\\]\\n]{1,100})\\]\\(user:(${UUID})\\)`;
const mentionRe = () => new RegExp(MENTION_SOURCE, 'g');

export function mentionToken(c: MentionCandidate): string {
	const name = c.name.replace(/[\]\n\r]/g, '').slice(0, 100) || '?';
	return `@[${name}](user:${c.id})`;
}

/** コードブロック（```）とインラインコード（`）を取り除く。描画と同じくコード内はメンションにしない */
function stripCode(text: string): string {
	return text.replace(/```[\s\S]*?(```|$)/g, '').replace(/`[^`\n]*`/g, '');
}

export function extractMentionIds(text: string): string[] {
	return [...new Set(Array.from(stripCode(text).matchAll(mentionRe()), (m) => m[2]))];
}

export function mentionsToPlain(text: string): string {
	return text.replace(mentionRe(), (_, name: string) => `@${name}`);
}

/** キャレット直前の `@xxx` を探す。`@` は行頭か空白の直後で、xxx に空白は含まない */
export function findMentionQuery(
	value: string,
	caret: number
): { start: number; query: string } | null {
	const m = value.slice(0, caret).match(/(?:^|\s)@([^\s@[\]()]{0,30})$/);
	if (!m) return null;
	return { start: caret - m[1].length - 1, query: m[1] };
}

/**
 * @ の後に打った文字に合う候補。名前（大文字・小文字は区別しない）か、ふりがな（アルファベット）に含まれれば出す。
 * ふりがなは空白・記号と大文字・小文字の違いを無視して比べる（「Yamada Taro」は @yamada・@taro・@yamadat で出る）。
 * 打った文字に英数字がなければ（@ だけ・日本語）、ふりがなでは探さない
 */
export function filterCandidates(
	cands: MentionCandidate[],
	query: string,
	limit = 8
): MentionCandidate[] {
	const q = query.toLowerCase();
	const qa = romajiKey(query);
	return cands
		.filter(
			(c) =>
				c.name.toLowerCase().includes(q) || (!!qa && !!c.romaji && romajiKey(c.romaji).includes(qa))
		)
		.slice(0, limit);
}

/** メンションの候補の幅と高さの上限（layout.css の .mention-menu と同じ） */
const MENU_WIDTH = 240;
const MENU_MAX_HEIGHT = 260;

/**
 * メンションの候補（画面に固定）の位置。キャレットの下に出し、下に入りきらず上のほうが広ければ上に出す
 * （画面の下に固定したコメント欄など）。上に出すときは下端（画面の下からの距離）で置き、候補の数で高さが変わっても
 * キャレットの上に付ける。横は画面の中に収める
 */
export function mentionMenuPlacement(
	caret: { left: number; top: number; bottom: number },
	viewport: { width: number; height: number }
): { left: number; top?: number; bottom?: number } {
	const left = Math.max(8, Math.min(caret.left, viewport.width - MENU_WIDTH - 8));
	const below = viewport.height - caret.bottom - 4;
	const above = caret.top - 4;
	if (below >= MENU_MAX_HEIGHT + 8 || below >= above) return { left, top: caret.bottom + 4 };
	return { left, bottom: viewport.height - caret.top + 4 };
}
