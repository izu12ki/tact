import { m } from '#lib/paraglide/messages.js';
import { locales, type Locale } from '#lib/paraglide/runtime.js';

/*
 * 画面に出す名前は、表示言語に合わせる関数（statusLabel・issueTypeLabel・priorityLabel など。messages/<言語>/common.json）を使う。
 * 大文字の *_LABEL は日本語のデータの名前（Backlog の CSV の値・取り込みの照合・保存する既定の名前）で、言語では変えない
 */

/** プロジェクト作成時に用意する既定のステータス。todo（起票時の初期値）と done（完了）は削除できない */
export const DEFAULT_STATUSES = ['todo', 'in_progress', 'in_review', 'done'] as const;
/** ステータスはプロジェクトごとに追加できるので、キーは任意の文字列 */
export type Status = string;
export const STATUS_LABEL: Record<string, string> = {
	todo: '未着手',
	in_progress: '進行中',
	in_review: 'レビュー',
	done: '完了'
};
const STATUS_MESSAGE: Record<string, typeof m.status_todo> = {
	todo: m.status_todo,
	in_progress: m.status_in_progress,
	in_review: m.status_in_review,
	done: m.status_done
};
export const INITIAL_STATUS = 'todo';
export const DONE_STATUS = 'done';
export const FIXED_STATUSES: readonly string[] = [INITIAL_STATUS, DONE_STATUS];

/** プロジェクトのステータス定義（表示順） */
export interface StatusDef {
	key: string;
	name: string;
	color: ColorName;
}

/** プロジェクト作成時に用意する既定の課題種別 */
export const DEFAULT_ISSUE_TYPES: { name: string; color: ColorName }[] = [
	{ name: 'タスク', color: 'blue' },
	{ name: 'バグ', color: 'pink' },
	{ name: '要望', color: 'teal' },
	{ name: 'その他', color: 'gray' }
];
const ISSUE_TYPE_MESSAGE: Record<string, typeof m.issue_type_task> = {
	タスク: m.issue_type_task,
	バグ: m.issue_type_bug,
	要望: m.issue_type_request,
	その他: m.issue_type_other
};

/*
 * 既定のステータス・種別の名前は、保存した日本語の名前（STATUS_LABEL・DEFAULT_ISSUE_TYPES）のままなら見る人の言語で出す。
 * 名前を変えたものは保存したまま出す。CSV・API・Webhook・取り込みの照合は保存した名前を使う
 */

/** ステータスの画面に出す名前。locale を省くと表示言語（通知のメールなどは受け取る人の言語を渡す） */
export function statusLabel(s: { key: string; name: string }, locale?: Locale): string {
	return STATUS_LABEL[s.key] === s.name ? STATUS_MESSAGE[s.key]({}, { locale }) : s.name;
}

/** 課題種別の画面に出す名前。locale を省くと表示言語 */
export function issueTypeLabel(name: string, locale?: Locale): string {
	return Object.hasOwn(ISSUE_TYPE_MESSAGE, name) ? ISSUE_TYPE_MESSAGE[name]({}, { locale }) : name;
}

/**
 * 設定で保存するステータスの名前。既定のステータスに、どれかの言語の既定の名前（英語の画面の「To do」など）を入れたら、
 * 既定の日本語の名前で保存する（色だけ変えても名前を変えたことにならず、ほかの言語の人には引き続きその言語で出る）
 */
export function storedStatusName(key: string, name: string): string {
	if (!Object.hasOwn(STATUS_MESSAGE, key)) return name;
	return locales.some((l) => STATUS_MESSAGE[key]({}, { locale: l }) === name)
		? STATUS_LABEL[key]
		: name;
}

/** 設定で保存する課題種別の名前。どれかの言語の既定の種別の名前（「Bug」など）は、既定の日本語の名前で保存する */
export function storedIssueTypeName(name: string): string {
	for (const [ja, message] of Object.entries(ISSUE_TYPE_MESSAGE)) {
		if (locales.some((l) => message({}, { locale: l }) === name)) return ja;
	}
	return name;
}

/** ステータスがどれかの言語で出る名前（同じ名前に見えるステータスを作らないための照合） */
export function statusAliases(s: { key: string; name: string }): string[] {
	return STATUS_LABEL[s.key] === s.name
		? [...new Set(locales.map((l) => statusLabel(s, l)))]
		: [s.name];
}

/** 課題種別がどれかの言語で出る名前 */
export function issueTypeAliases(name: string): string[] {
	return [...new Set(locales.map((l) => issueTypeLabel(name, l)))];
}

export const RESOLUTIONS = [
	'fixed',
	'wont_fix',
	'invalid',
	'duplicate',
	'cannot_reproduce'
] as const;
export type Resolution = (typeof RESOLUTIONS)[number];
const RESOLUTION_MESSAGE: Record<Resolution, () => string> = {
	fixed: m.resolution_fixed,
	wont_fix: m.resolution_wont_fix,
	invalid: m.resolution_invalid,
	duplicate: m.resolution_duplicate,
	cannot_reproduce: m.resolution_cannot_reproduce
};
/** 完了理由の画面に出す名前 */
export const resolutionLabel = (r: Resolution): string => RESOLUTION_MESSAGE[r]();
export const RESOLUTION_LABEL: Record<Resolution, string> = {
	fixed: '対応済み',
	wont_fix: '対応しない',
	invalid: '無効',
	duplicate: '重複',
	cannot_reproduce: '再現しない'
};

/** ステータス・課題種別・プロジェクトに設定できる色（layout.css の --c-*） */
export const COLORS = ['gray', 'blue', 'teal', 'green', 'amber', 'orange', 'pink'] as const;
export type ColorName = (typeof COLORS)[number];
const COLOR_MESSAGE: Record<ColorName, () => string> = {
	gray: m.color_gray,
	blue: m.color_blue,
	teal: m.color_teal,
	green: m.color_green,
	amber: m.color_amber,
	orange: m.color_orange,
	pink: m.color_pink
};
/** 色の画面に出す名前 */
export const colorLabel = (c: ColorName): string => COLOR_MESSAGE[c]();
export const colorVar = (c: string | null | undefined): string =>
	COLORS.includes(c as ColorName) ? `var(--c-${c})` : 'var(--c-gray)';

export const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];
const PRIORITY_MESSAGE: Record<Priority, typeof m.priority_none> = {
	none: m.priority_none,
	low: m.priority_low,
	medium: m.priority_medium,
	high: m.priority_high,
	urgent: m.priority_urgent
};
/** 優先度の画面に出す名前。locale を省くと表示言語（通知のメールなどは受け取る人の言語を渡す） */
export const priorityLabel = (p: Priority, locale?: Locale): string =>
	PRIORITY_MESSAGE[p]({}, { locale });
export const PRIORITY_LABEL: Record<Priority, string> = {
	none: 'なし',
	low: '低',
	medium: '中',
	high: '高',
	urgent: '緊急'
};

/** ロールの選択肢の並び（権限が弱い順） */
export const ROLES = ['viewer', 'guest', 'member', 'admin'] as const;

export const ROLE_LABEL = {
	admin: '管理者',
	member: 'メンバー',
	guest: 'ゲスト',
	viewer: '閲覧者'
} as const;
export type Role = keyof typeof ROLE_LABEL;
const ROLE_MESSAGE: Record<Role, () => string> = {
	admin: m.role_admin,
	member: m.role_member,
	guest: m.role_guest,
	viewer: m.role_viewer
};
/** ロールの画面に出す名前 */
export const roleLabel = (r: Role): string => ROLE_MESSAGE[r]();

export const DEFAULT_STATUS_COLOR: Record<(typeof DEFAULT_STATUSES)[number], ColorName> = {
	todo: 'gray',
	in_progress: 'blue',
	in_review: 'amber',
	done: 'green'
};

/**
 * キーからステータスの表示名を引く（statusLabel）。定義にないものは既定の名前（表示言語。通知のメールなどは受け取る人の
 * 言語を locale に渡す）で補う
 */
export function statusName(
	statuses: readonly StatusDef[] | undefined,
	key: string,
	locale?: Locale
): string {
	const def = statuses?.find((s) => s.key === key);
	if (def) return statusLabel(def, locale);
	return STATUS_MESSAGE[key]?.({}, { locale }) ?? m.status_deleted({}, { locale });
}

export function statusColor(statuses: readonly StatusDef[] | undefined, key: string): string {
	const c =
		statuses?.find((s) => s.key === key)?.color ??
		DEFAULT_STATUS_COLOR[key as keyof typeof DEFAULT_STATUS_COLOR];
	return colorVar(c);
}

export const PRIORITY_CLASS: Record<Priority, string> = {
	none: 'pill-outline',
	low: 'pill-outline',
	medium: 'pill-mid',
	high: 'pill-tint',
	urgent: 'pill-urgent'
};

export const ROLE_CLASS = {
	admin: 'pill-admin',
	member: 'pill-tint',
	guest: 'pill-tint',
	viewer: 'pill-tint'
} as const;

export const ROLE_COLOR = {
	admin: 'var(--primary)',
	member: 'var(--c-teal)',
	guest: 'var(--c-pink)',
	viewer: 'var(--c-blue)'
} as const;

const PALETTE = [
	'var(--c-blue)',
	'var(--c-pink)',
	'var(--c-teal)',
	'var(--c-orange)',
	'var(--c-green)',
	'var(--c-amber)'
];

/** プロジェクトアイコンの色。未設定ならキーから選ぶ */
export function projectColor(p: { key: string; color: string | null }): string {
	return p.color ? colorVar(p.color) : colorFor(p.key);
}

/** プロジェクトアイコンの文字。未設定ならキーの頭文字 */
export function projectIcon(p: { key: string; icon: string | null }): string {
	return p.icon || p.key[0];
}

/** 名前やキーから安定した色を選ぶ（アバター・プロジェクトアイコン用） */
export function colorFor(seed: string | null | undefined): string {
	if (!seed) return 'var(--c-gray)';
	let h = 0;
	for (const ch of seed) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
	return PALETTE[h % PALETTE.length];
}

// 日付の整形用オブジェクトは作るのが重い（一覧の 1 行ごとに作ると数十行で約 1ms）ので、モジュールで 1 つずつ作って使い回す
const YMD_JST = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' });
const DATE_TIME_JST = new Intl.DateTimeFormat('ja-JP', {
	timeZone: 'Asia/Tokyo',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit'
});
const DATE_JST = new Intl.DateTimeFormat('ja-JP', {
	timeZone: 'Asia/Tokyo',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit'
});

/** 'YYYY-MM-DD' の今日（Asia/Tokyo） */
export function todayJst(): string {
	return YMD_JST.format(new Date());
}

/** 期限 'YYYY-MM-DD' → 'MM/DD'（未設定は '—'） */
export function formatDue(due: string | null | undefined): string {
	return due ? due.slice(5).replace('-', '/') : '—';
}

/** マイルストーンの表示名。リリース日があれば「v1.0（11/30 リリース）」 */
export function milestoneLabel(ms: { name: string; releaseDate: string | null }): string {
	return ms.releaseDate
		? m.milestone_with_release({ name: ms.name, date: formatDue(ms.releaseDate) })
		: ms.name;
}

export function isDueAlert(due: string | null | undefined, status: Status): boolean {
	return !!due && status !== DONE_STATUS && due <= todayJst();
}

export function formatDateTime(d: Date): string {
	return DATE_TIME_JST.format(d);
}

export function formatDate(d: Date): string {
	return DATE_JST.format(d);
}

export const ISSUE_CHANGE_FIELDS = [
	'title',
	'description',
	'type',
	'status',
	'resolution',
	'priority',
	'assignee',
	'parent',
	'category',
	'milestone',
	'startDate',
	'dueDate',
	'estimatedHours',
	'actualHours',
	'customField'
] as const;
export type IssueChangeField = (typeof ISSUE_CHANGE_FIELDS)[number];
/** from / to は変更時点の表示名（後で名前が変わったり削除されたりしても当時のまま出す）。本文は変更前後の全文 */
export type IssueChangeItem = {
	field: IssueChangeField;
	from: string | null;
	to: string | null;
	/** field が 'customField' のとき、どの属性か（label は変更時点の属性名） */
	customFieldId?: string;
	label?: string;
};

const CHANGE_FIELD_MESSAGE: Record<IssueChangeField, () => string> = {
	title: m.field_title,
	description: m.field_description,
	type: m.field_type,
	status: m.field_status,
	resolution: m.field_resolution,
	priority: m.field_priority,
	assignee: m.field_assignee,
	parent: m.field_parent,
	category: m.field_category,
	milestone: m.field_milestone,
	startDate: m.field_start_date,
	dueDate: m.field_due_date,
	estimatedHours: m.field_estimated_hours,
	actualHours: m.field_actual_hours,
	customField: m.field_custom_field
};
/** 課題の項目の画面に出す名前（変更履歴・絞り込みなど） */
export const fieldLabel = (f: IssueChangeField): string => CHANGE_FIELD_MESSAGE[f]();

const PRIORITY_BY_LABEL = new Map(PRIORITIES.map((p) => [PRIORITY_LABEL[p], p]));
const STATUS_BY_LABEL = new Map(DEFAULT_STATUSES.map((s) => [STATUS_LABEL[s], s]));
const RESOLUTION_BY_LABEL = new Map(RESOLUTIONS.map((r) => [RESOLUTION_LABEL[r], r]));
/** 変更履歴に保存した時間（services/issue-input.ts の「2.5 時間」） */
const HOURS_VALUE = /^(\d+(?:\.\d+)?) 時間$/;

/**
 * 変更履歴の値（変更時点の日本語の名前で保存している）を表示言語で出す。優先度・完了理由・時間と、既定の名前のままの
 * ステータス・種別を置き換え、ほかの名前（名前を変えたステータス・担当者・カテゴリーなど、人が付けた名前）は保存したまま
 */
export function changeValueLabel(field: IssueChangeField, value: string): string {
	if (field === 'status') {
		const key = STATUS_BY_LABEL.get(value);
		return key ? statusLabel({ key, name: value }) : value;
	}
	if (field === 'type') return issueTypeLabel(value);
	if (field === 'priority') {
		const p = PRIORITY_BY_LABEL.get(value);
		return p ? priorityLabel(p) : value;
	}
	if (field === 'resolution') {
		const r = RESOLUTION_BY_LABEL.get(value);
		return r ? resolutionLabel(r) : value;
	}
	if (field === 'estimatedHours' || field === 'actualHours') {
		const hours = HOURS_VALUE.exec(value)?.[1];
		return hours ? m.change_hours_value({ hours }) : value;
	}
	return value;
}
