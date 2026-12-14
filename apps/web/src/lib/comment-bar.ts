// 課題の詳細の下の欄（属性の変更とコメントを 1 回で登録する）の文言と項目。画面とサーバーで共有する。
// Svelte と $lib/server を import しない（ブラウザと Node のテストからも使う）

/** 送った属性がどれも今の値と同じで、コメントも空のとき */
export const EMPTY_BAR_MESSAGE = 'コメントを入力するか、属性を変更してください';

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
 * 送った入力に下の欄の属性（BAR_FIELDS と担当者）の項目が 1 つでもあるか。値が今と同じでも、キーがあれば true。
 * 画面は変えていない属性を送らないので、false ならコメントだけの送信（コメントの投稿と同じ読み取りで済ませる）
 */
export function hasBarAttributes(input: Record<string, unknown>): boolean {
	return [...BAR_FIELDS, 'assigneeIds'].some((k) => input[k] !== undefined);
}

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
