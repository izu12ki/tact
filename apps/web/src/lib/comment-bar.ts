// 課題の詳細の下の欄（属性の変更とコメントを 1 回で登録する）の文言と項目。画面とサーバーで共有する。
// Svelte と $lib/server を import しない（ブラウザと Node のテストからも使う）
import { m } from '#lib/paraglide/messages.js';

/** 送った属性がどれも今の値と同じで、コメントも空のとき（文言は投げるとき・描くときに作る） */
export const EMPTY_BAR_MESSAGE = () => m.comment_bar_empty();

/** 下の欄で変えられる属性（担当者は配列なので別に扱う）。名前は右の属性カードと同じ */
export const BAR_FIELDS = [
	'status',
	'resolution',
	'milestoneId',
	'startDate',
	'dueDate',
	'estimatedHours',
	'actualHours'
] as const;

type BarField = (typeof BAR_FIELDS)[number];

/**
 * 下の欄の送信のうち、今の値と同じで送らない項目の name。変えた項目だけを送る（右の属性カードの dropUnchanged と同じ考え方。
 * 全項目を送ると、開いた後にボードやほかの人が変えた項目を、欄に残っていた古い値で上書きしてしまう）。
 * 担当者は、選んだ ID の集まり（全員外したときの空の値は除く）が今と同じなら含める。送っていない項目（権限がなく無効）は含めない
 */
export function unchangedBarNames(
	data: FormData,
	names: Record<BarField, string>,
	shown: Record<BarField, string>,
	assignee: { name: string; current: readonly string[] }
): string[] {
	const out = BAR_FIELDS.filter((f) => data.get(names[f]) === shown[f]).map((f) => names[f]);
	const ids = data.getAll(assignee.name).filter(Boolean);
	if (
		ids.length === assignee.current.length &&
		ids.every((id) => assignee.current.includes(id as string))
	) {
		out.push(assignee.name);
	}
	return out;
}
