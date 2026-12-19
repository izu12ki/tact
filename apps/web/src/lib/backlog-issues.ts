// Backlog の課題 CSV の読み込み。ブラウザとサーバーの両方で使う（$lib/server を import しない）。
// 日時はタイムゾーンが書かれていないので、読み込む人の環境（ブラウザ）のタイムゾーンで解釈する。
import { columnIndex, parseCsv, restoreNewlines } from '#lib/csv.ts';
import { fieldLabel, type IssueChangeField } from '#lib/labels.ts';
import { m } from '#lib/paraglide/messages.js';

export const MAX_IMPORT_ISSUES = 500;
export const MAX_IMPORT_COMMENTS = 5000;
export const MAX_CSV_BYTES = 10 * 1024 * 1024;

export interface BacklogComment {
	/** epoch ミリ秒。日時が読めなければ null */
	at: number | null;
	author: string;
	/** 投稿者の Backlog のユーザー ID。CSV のコメントにはないので、サーバーが詳細の続きを登録者の名前で作るときだけ入れる */
	authorId?: string;
	body: string;
}

export interface BacklogIssueRow {
	/** ヘッダーを 1 とした行番号 */
	rowNumber: number;
	/** 大文字にしたもの */
	key: string;
	/** 「キーID」。空・不正ならキーの末尾の番号、それもなければ null */
	keyId: number | null;
	type: string;
	categories: string[];
	milestones: string[];
	version: string;
	title: string;
	description: string;
	status: string;
	priority: string;
	resolution: string;
	assignee: string;
	/** 「担当者ID」（Backlog のユーザー ID）。同じ名前の別人を見分けるのに使う。列がなければ '' */
	assigneeId: string;
	reporter: string;
	/** 「登録者ID」。列がなければ '' */
	reporterId: string;
	/** 大文字にしたもの */
	parentKey: string;
	createdAt: number | null;
	updatedAt: number | null;
	/** 'YYYY-MM-DD'。空は ''。形の違う値はそのまま（サーバーが行のエラーにする） */
	startDate: string;
	dueDate: string;
	estimatedHours: string;
	actualHours: string;
	/** 「添付」の件数 */
	attachments: number;
	/** 古い順。本文が空のコメントは除く */
	comments: BacklogComment[];
	/** 知らない列（カスタム属性など）の値。列の順で、値が空の列は除く */
	extra: { name: string; value: string }[];
}

const REQUIRED = ['キー', '件名', '詳細', '状態', '登録者', '登録日'] as const;
const OPTIONAL = [
	'キーID',
	'種別',
	'カテゴリー名',
	'発生バージョン',
	'優先度',
	'マイルストーン',
	'完了理由',
	'担当者',
	'担当者ID',
	'登録者ID',
	'親課題キー',
	'開始日',
	'期限日',
	'予定時間',
	'実績時間',
	'更新日',
	'添付'
] as const;
type Column = (typeof REQUIRED)[number] | (typeof OPTIONAL)[number];
/** 実物の CSV にあって使わない列。これ以外の知らない列は extra に読む */
const UNUSED = [
	'ID',
	'プロジェクトID',
	'プロジェクト名',
	'種別ID',
	'カテゴリーID',
	'バージョンID',
	'状態ID',
	'優先度ID',
	'マイルストーンID',
	'完了理由ID',
	'更新者ID',
	'更新者',
	'共有'
];
const COMMENT_COLUMN = /^コメント(\d+)$/;

/** 空白（全角・半角、前後と途中）をすべて除く。人の名前の突き合わせに使う */
export function personKey(name: string): string {
	return name.replace(/\s/g, '');
}

/**
 * 確認画面を作り直すときに、名前ごとに入れた値（人の対応先・リリース予定日）を引き継ぐ。
 * 今回の names にない名前も残す（書き方の切り替えで行が一時的に外れても、戻せば元の値になる）。
 * constructor などの名前で Object のプロパティを読まないよう、自分のプロパティだけを見る
 */
export function carryOver<T>(
	prev: Record<string, T>,
	names: string[],
	initial: (name: string) => T
): Record<string, T> {
	return {
		...prev,
		...Object.fromEntries(names.map((n) => [n, Object.hasOwn(prev, n) ? prev[n] : initial(n)]))
	};
}

const DATE_TIME = /^(\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/** 'YYYY/MM/DD HH:MM(:SS)' をローカル時刻の epoch ミリ秒にする。読めなければ null */
export function toEpoch(s: string): number | null {
	const match = s.trim().match(DATE_TIME);
	if (!match) return null;
	const [y, mo, d, h, mi, sec] = match.slice(1).map((x) => Number(x ?? 0));
	const date = new Date(y, mo - 1, d, h, mi, sec);
	// 2024/02/30 のような存在しない日時は繰り上がるので、読めないものとして扱う
	if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
	return date.getTime();
}

/** 'YYYY/MM/DD' → 'YYYY-MM-DD'。空は ''、形が違えば trim した元の値 */
export function toIsoDate(s: string): string {
	const t = s.trim();
	const match = t.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
	return match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : t;
}

/** 改行を戻したコメントのセル（`YYYY/MM/DD HH:MM 名前\n本文`）を読む。本文が空なら null */
export function parseBacklogComment(cell: string): BacklogComment | null {
	const [first, ...rest] = cell.split('\n');
	const match = first.match(/^(\d{4}\/\d{1,2}\/\d{1,2} \d{1,2}:\d{2}(?::\d{2})?) (.*)$/);
	const comment = match
		? { at: toEpoch(match[1]), author: match[2].trim(), body: rest.join('\n').trim() }
		: { at: null, author: '', body: cell.trim() };
	return comment.body === '' ? null : comment;
}

/** 新しい順に並んでいれば古い順にする（並べ替えはしない） */
function oldestFirst(comments: BacklogComment[]): BacklogComment[] {
	const dated = comments.filter((c) => c.at !== null);
	if (dated.length >= 2 && dated[0].at! > dated[dated.length - 1].at!) {
		return [...comments].reverse();
	}
	return comments;
}

const list = (s: string, upper = false) => [
	...new Set(
		s
			.split(',')
			.map((x) => (upper ? x.trim().toUpperCase() : x.trim()))
			.filter((x) => x !== '')
	)
];

export function readBacklogIssues(
	text: string
): { ok: true; rows: BacklogIssueRow[] } | { ok: false; message: string } {
	const [header = [], ...lines] = parseCsv(text);
	const required = columnIndex(header, REQUIRED);
	if (!required) {
		return { ok: false, message: m.import_issues_not_csv() };
	}
	const trimmed = header.map((h) => h.trim());
	const index = new Map<Column, number>(Object.entries(required) as [Column, number][]);
	for (const name of OPTIONAL) {
		const i = trimmed.indexOf(name);
		if (i >= 0) index.set(name, i);
	}
	// 「コメントN」の N の順に読む（列の並びには依存しない）
	const commentColumns = trimmed
		.map((h, i) => ({ n: Number(h.match(COMMENT_COLUMN)?.[1]), i }))
		.filter((c) => !Number.isNaN(c.n))
		.sort((a, b) => a.n - b.n)
		.map((c) => c.i);
	const known = new Set<string>([...REQUIRED, ...OPTIONAL, ...UNUSED]);
	const extraColumns = trimmed
		.map((name, i) => ({ name, i }))
		.filter(({ name }) => name !== '' && !known.has(name) && !COMMENT_COLUMN.test(name));

	// 表計算ソフトで保存し直すと、末尾に ",,,,," だけの行が付くことがある
	const body = lines.filter((cells) => cells.some((c) => c.trim() !== ''));
	if (body.length === 0) return { ok: false, message: m.import_issues_empty() };
	if (body.length > MAX_IMPORT_ISSUES) {
		return { ok: false, message: m.import_issues_too_many({ max: MAX_IMPORT_ISSUES }) };
	}
	const rows = body.map((cells, i): BacklogIssueRow => {
		const raw = (name: Column) => {
			const at = index.get(name);
			return at === undefined ? '' : (cells[at] ?? '');
		};
		const cell = (name: Column) => raw(name).trim();
		const key = cell('キー').toUpperCase();
		const keyIdCell = cell('キーID');
		const keyId = /^\d+$/.test(keyIdCell)
			? Number(keyIdCell)
			: /-(\d+)$/.test(key)
				? Number(key.match(/-(\d+)$/)![1])
				: null;
		const attachments = Number(cell('添付'));
		const comments = commentColumns
			.map((c) => parseBacklogComment(restoreNewlines(cells[c] ?? '')))
			.filter((c): c is BacklogComment => c !== null);
		return {
			rowNumber: i + 2,
			key,
			keyId,
			type: cell('種別'),
			categories: list(cell('カテゴリー名')),
			milestones: list(cell('マイルストーン')),
			version: cell('発生バージョン'),
			title: cell('件名'),
			description: restoreNewlines(raw('詳細')).trimEnd(),
			status: cell('状態'),
			priority: cell('優先度'),
			resolution: cell('完了理由'),
			assignee: cell('担当者'),
			// 担当者がいない課題の ID の列は空か 0 のことがあるので、名前があるときだけ読む
			assigneeId: cell('担当者') ? cell('担当者ID') : '',
			reporter: cell('登録者'),
			reporterId: cell('登録者') ? cell('登録者ID') : '',
			parentKey: cell('親課題キー').toUpperCase(),
			createdAt: toEpoch(cell('登録日')),
			updatedAt: toEpoch(cell('更新日')),
			startDate: toIsoDate(cell('開始日')),
			dueDate: toIsoDate(cell('期限日')),
			estimatedHours: cell('予定時間'),
			actualHours: cell('実績時間'),
			attachments: Number.isInteger(attachments) && attachments > 0 ? attachments : 0,
			comments: oldestFirst(comments),
			extra: extraColumns
				.map(({ name, i }) => ({ name, value: restoreNewlines(cells[i] ?? '').trim() }))
				.filter((x) => x.value !== '')
		};
	});
	const commentCount = rows.reduce((n, r) => n + r.comments.length, 0);
	if (commentCount > MAX_IMPORT_COMMENTS) {
		return {
			ok: false,
			message: m.import_issues_too_many_comments({
				max: MAX_IMPORT_COMMENTS.toLocaleString('en-US')
			})
		};
	}
	return { ok: true, rows };
}

export interface IssueImportResult {
	issues: number;
	comments: number;
	firstNumber: number;
	lastNumber: number;
	/** 行のエラーで取り込まなかった行の数 */
	skipped: number;
	created: { statuses: number; types: number; categories: number; milestones: number };
}

const CREATED_FIELD: [keyof IssueImportResult['created'], IssueChangeField][] = [
	['statuses', 'status'],
	['types', 'type'],
	['categories', 'category'],
	['milestones', 'milestone']
];

/** 課題の番号の範囲。1 件なら「#7」、複数なら「#1〜#6」 */
export function formatIssueRange(first: number, last: number): string {
	return first === last ? `#${first}` : m.import_range({ first, last });
}

export function formatIssueImportResult(r: IssueImportResult): string {
	const range = formatIssueRange(r.firstNumber, r.lastNumber);
	const created = CREATED_FIELD.filter(([k]) => r.created[k] > 0)
		.map(([k, field]) => m.import_created_item({ label: fieldLabel(field), count: r.created[k] }))
		.join(m.admin_list_sep());
	return [
		m.import_issues_result({ issues: r.issues, range, comments: r.comments }),
		r.skipped > 0 && m.import_issues_result_skipped({ count: r.skipped }),
		created && m.import_issues_result_created({ created })
	]
		.filter(Boolean)
		.join(m.admin_sentence_sep());
}
