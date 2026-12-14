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
