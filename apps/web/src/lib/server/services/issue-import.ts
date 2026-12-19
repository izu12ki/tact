// Backlog の課題 CSV の取り込み。ブラウザで読んだ行を受け取り、確認画面の「計画」を作る（planIssueImport）。
// 実行（importIssues）は送られた行・人の対応表・新しいマイルストーンのリリース予定日から計画を作り直し、1 回の db.batch で全件成功か全件失敗にする。
// 通知・編集履歴は作らない。DB への問い合わせ回数は件数によらず一定にする。
import { and, asc, eq, gte, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { inList, insertChunks } from '../db/limits';
import { uuidv7 } from 'uuidv7';
import * as v from 'valibot';
import {
	MAX_IMPORT_COMMENTS,
	MAX_IMPORT_ISSUES,
	personKey,
	type BacklogComment,
	type BacklogIssueRow,
	type IssueImportResult
} from '#lib/backlog-issues.ts';
import { appliesTo, parseCustomValueCsv, type CustomValues } from '#lib/custom-fields.ts';
import { PROJECT_STATUS_MAX, statusMaxMessage } from '#lib/board-limits.ts';
import { parseHours } from '#lib/hours.ts';
import { INITIAL_STATUS, RESOLUTION_LABEL, type Resolution } from '#lib/labels.ts';
import { m } from '#lib/paraglide/messages.js';
import { authorize, type Role } from '../authz';
import type { AppContext } from '../context';
import {
	category,
	comment,
	invitation,
	issue,
	issueStatus,
	issueType,
	milestone,
	project,
	projectMember,
	user
} from '../db/schema';
import { AppError } from '../errors';
import { DateOrEmptySchema, parse } from '../validation';
import { customFieldsQuery, toCustomFieldDef } from './custom-fields';
import { tailPositions } from './issue-bulk';
import { categoryIdsValue } from './issue-input';
import { byProjectId } from './project-access';
import { assertWritable, forgetProject, requireProject, type ProjectRow } from './projects';
import { UNKNOWN_USER_ID, unknownUserInsert } from './users';

export interface IssueImportPerson {
	/**
	 * 人を見分けるキー。Backlog のユーザー ID（担当者ID・登録者ID）があれば `id:<ID>`、なければ `name:<空白を除いた名前>`。
	 * 実行時の対応表はこのキーで送る
	 */
	key: string;
	/** CSV の表記（キー ID 順で最初に出たもの） */
	name: string;
	uses: { reporter: number; assignee: number; comment: number };
	/** 出てくる課題のキー（キー ID 順に PERSON_SAMPLES 件まで）。同じ名前の人を見分けるのに出す */
	samples: string[];
	/** 同じ名前（空白を除く）の別の人がいる。自動では選ばない */
	sameName: boolean;
	/** 自動で選んだ人。match が 'auto' 以外は null */
	userId: string | null;
	/** same_name: CSV に同じ名前の別の人がいる（担当者ID・登録者ID が違う、または ID のないコメントの投稿者） */
	match: 'auto' | 'ambiguous' | 'pending' | 'none' | 'same_name';
}

/** 人ごとに出す課題のキーの数 */
const PERSON_SAMPLES = 3;

export interface IssueImportUser {
	id: string;
	name: string;
	email: string;
	role: Role;
	/** プロジェクトの参加者か（管理者は true） */
	member: boolean;
}

export interface IssueImportPlan {
	issues: number;
	comments: number;
	/** 振る番号の最小と最大（Backlog の番号のままの課題があるので、連番とは限らない） */
	firstNumber: number;
	lastNumber: number;
	/**
	 * Backlog と違う番号になる課題（キー ID 順）。続きの番号を振る。
	 * key: キーの接頭辞がプロジェクトのキーと違う、taken: その番号の課題が既にある
	 */
	renumbered: { key: string; number: number; reason: 'key' | 'taken' }[];
	/** キーの接頭辞（昇順） */
	backlogProjects: string[];
	created: { statuses: string[]; types: string[]; categories: string[]; milestones: string[] };
	people: IssueImportPerson[];
	/** 対応先の候補。名前順 */
	users: IssueImportUser[];
	rowErrors: { rowNumber: number; key: string; reason: string }[];
	/**
	 * そのままでは入らない値を直して取り込む課題（キー ID 順）と、直すこと。長い件名・名前は切り詰め、
	 * 開始日が期限日より後・形式が違う日付は入れず（元の値は本文の末尾に残す）、長い詳細・コメントは分けてコメントにする
	 */
	adjusted: { key: string; notes: string[] }[];
	/** このプロジェクトに取り込み済みのキー（削除済みを含む）。1 つでもあれば取り込めない */
	alreadyImported: string[];
	/** 値を本文末尾に残す知らない列（カスタム属性など）の名前。取り込む行で最初に出た順 */
	extraColumns: string[];
	/** 同じ名前のカスタム属性がある列の名前（値のある列だけ。取り込む行で最初に出た順）。入らない値があった列は extraColumns にも出る */
	customFieldColumns: string[];
}

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 50_000;
const COMMENT_MAX = 20_000;
const NAME_MAX = 50;

/** Backlog 既定の状態。同名のステータスがなければ、このキーのステータスへ */
const BACKLOG_STATUS: Record<string, string> = {
	未対応: 'todo',
	処理中: 'in_progress',
	処理済み: 'in_review',
	完了: 'done'
};
const BACKLOG_PRIORITY: Record<string, 'high' | 'medium' | 'low'> = {
	高: 'high',
	中: 'medium',
	低: 'low'
};
const RESOLUTION_BY_LABEL = new Map(
	Object.entries(RESOLUTION_LABEL).map(([k, label]) => [label, k as Resolution])
);

const issuesMessage = () => m.import_issues_too_many({ max: MAX_IMPORT_ISSUES });
const commentsMessage = () =>
	m.import_issues_too_many_comments({ max: MAX_IMPORT_COMMENTS.toLocaleString('en-US') });

const Text = (max: number) => v.pipe(v.string(), v.maxLength(max));
const Short = Text(1000);
const Long = Text(100_000);
const At = v.nullable(v.number());
const RowSchema = v.object({
	rowNumber: v.number(),
	key: Short,
	keyId: v.nullable(v.number()),
	type: Short,
	categories: v.pipe(v.array(Short), v.maxLength(100)),
	milestones: v.pipe(v.array(Short), v.maxLength(100)),
	version: Short,
	title: Short,
	description: Long,
	status: Short,
	priority: Short,
	resolution: Short,
	assignee: Short,
	assigneeId: v.optional(Short, ''),
	reporter: Short,
	reporterId: v.optional(Short, ''),
	parentKey: Short,
	createdAt: At,
	updatedAt: At,
	startDate: Short,
	dueDate: Short,
	estimatedHours: Short,
	actualHours: Short,
	attachments: v.number(),
	comments: v.array(v.object({ at: At, author: Short, body: Long })),
	extra: v.pipe(v.array(v.object({ name: Short, value: Long })), v.maxLength(200))
});
const Rows = v.pipe(
	v.array(RowSchema),
	v.maxLength(MAX_IMPORT_ISSUES, issuesMessage),
	v.check(
		(rows) => rows.reduce((n, r) => n + r.comments.length, 0) <= MAX_IMPORT_COMMENTS,
		commentsMessage
	)
);
const PlanInput = v.object({ rows: Rows });
const ImportInput = v.object({
	rows: Rows,
	people: v.pipe(
		v.array(v.object({ key: Short, userId: v.nullable(Short) })),
		v.maxLength(MAX_IMPORT_ISSUES * 2 + MAX_IMPORT_COMMENTS)
	),
	/**
	 * 新しく作るマイルストーンのリリース予定日（CSV に日付がないので確認画面で入れる）。
	 * 作り直した計画で新しく作るものにだけ使い、既にあるマイルストーンの日付は変えない
	 */
	milestones: v.optional(
		v.pipe(
			v.array(v.object({ name: Short, releaseDate: DateOrEmptySchema })),
			v.maxLength(MAX_IMPORT_ISSUES)
		),
		[]
	)
});

/** 1 文のパラメーターが 999 を超えないように、複数行の insert を分ける */

const KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
/** 課題番号の上限（検索で番号として読む桁数に合わせる） */
const MAX_NUMBER = 999_999_999;

/** 形式を検査済みのキー（PROJ-12）を接頭辞と番号に分ける */
function splitKey(key: string): { prefix: string; number: number } {
	const at = key.lastIndexOf('-');
	return { prefix: key.slice(0, at), number: Number(key.slice(at + 1)) };
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

/** text を max 文字に収める。超える分は「…」にし、絵文字などのサロゲートペアの途中では切らない */
function clip(text: string, max: number): string {
	if (text.length <= max) return text;
	let end = max - 1;
	if (isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;
	return `${text.slice(0, end)}…`;
}

/** 件名を TITLE_MAX 文字に収める。元の件名は composeDescription が本文の末尾に残す */
export const clipTitle = (title: string) => clip(title, TITLE_MAX);

/**
 * 種別・状態・カテゴリー・マイルストーンの名前を NAME_MAX 文字に収める。作るときも探すときもこの名前を使うので、
 * 次の取り込みでも同じものに入る。元の名前は composeDescription が本文の末尾に残す
 */
const clipName = (name: string) => clip(name, NAME_MAX);

/** 長い詳細・コメントを分けるとき、この文字数の範囲に改行があれば、その直後で切る（行の途中で切らない） */
const BREAK_WINDOW = 2000;

/** text を max 文字以内ずつに分ける。つなぐと元に戻る。改行の直後で切り、なければ max で（サロゲートペアの途中では切らない） */
export function splitText(text: string, max: number): string[] {
	const parts: string[] = [];
	let rest = text;
	while (rest.length > max) {
		const nl = rest.lastIndexOf('\n', max - 1);
		let at = nl >= 0 && nl + 1 > max - BREAK_WINDOW ? nl + 1 : max;
		// 1 文字ずつしか入らないときだけは、サロゲートペアの途中でも切る（進まなくならないように）
		if (at === max && at > 1 && isHighSurrogate(rest.charCodeAt(max - 1))) at -= 1;
		parts.push(rest.slice(0, at));
		rest = rest.slice(at);
	}
	parts.push(rest);
	return parts;
}

/** 開始日・期限日のうち入れる値と、入れない理由（形式が違う、開始日が期限日より後） */
function datesOf(r: BacklogIssueRow) {
	const bad = (d: string) => !v.is(DateOrEmptySchema, d);
	const due = bad(r.dueDate) ? '' : r.dueDate;
	const startReason = bad(r.startDate)
		? ('format' as const)
		: r.startDate && due && r.startDate > due
			? ('order' as const)
			: null;
	return {
		startDate: startReason ? '' : r.startDate,
		dueDate: due,
		startReason,
		dueReason: bad(r.dueDate) ? ('format' as const) : null
	};
}

const DATE_DROPPED = {
	format: '日付として読めないため入れていません',
	order: '期限日より後のため入れていません'
};

/** 移行情報の 1 項目。複数行の値は、空でない 2 行目以降を字下げしてリストの続きにする */
const noteItem = (label: string, value: string) =>
	`- ${label}: ${value.replace(/\n(?=[^\n])/g, '\n  ')}`;

/** 本文・コメントの先頭に残す元の名前 */
export const originalName = (name: string) => `（Backlog: ${name}）`;

/** 値があるのに予定・実績時間として読めない（項目に入らない）か */
const unreadHours = (s: string) => s !== '' && parseHours(s) === null;

/** 取り込んだ課題の本文。登録者を対応付けられなかったときは先頭に元の名前、末尾に移行情報を残す */
export function composeDescription(
	r: BacklogIssueRow,
	o: { reporterName: string | null; assigneeName: string | null; parentKey: string | null }
): string {
	const resolutionNote = r.resolution && !RESOLUTION_BY_LABEL.has(r.resolution);
	const dates = datesOf(r);
	const long = (name: string) => name.length > NAME_MAX;
	const clippedCategories = r.categories.filter(long);
	// マイルストーンは 1 つ目だけ入る。切り詰めた 1 つ目と 2 つ目以降の元の名前を残す
	const otherMilestones = r.milestones.filter((name, i) => i > 0 || long(name));
	const lines = [
		`- Backlog から移行: ${r.key}`,
		r.title.length > TITLE_MAX && `- 件名（Backlog）: ${r.title}`,
		dates.startReason &&
			`- 開始日（Backlog）: ${r.startDate}（${DATE_DROPPED[dates.startReason]}）`,
		dates.dueReason && `- 期限日（Backlog）: ${r.dueDate}（${DATE_DROPPED[dates.dueReason]}）`,
		long(r.type) && `- 種別（Backlog）: ${r.type}`,
		long(r.status) && `- 状態（Backlog）: ${r.status}`,
		clippedCategories.length > 0 && `- カテゴリー（Backlog）: ${clippedCategories.join('、')}`,
		o.assigneeName && `- 担当者（Backlog）: ${o.assigneeName}`,
		o.parentKey && `- 親課題（Backlog）: ${o.parentKey}`,
		otherMilestones.length > 0 && `- マイルストーン（Backlog）: ${otherMilestones.join('、')}`,
		r.version && `- 発生バージョン: ${r.version}`,
		// 時間は項目に入れる。数として読めない値だけ文字で残す
		unreadHours(r.estimatedHours) && `- 予定時間: ${r.estimatedHours}`,
		unreadHours(r.actualHours) && `- 実績時間: ${r.actualHours}`,
		resolutionNote && `- 完了理由（Backlog）: ${r.resolution}`,
		r.attachments > 0 && `- 添付ファイル: ${r.attachments} 件（移行していません）`,
		...r.extra.map((x) => noteItem(x.name, x.value))
	].filter(Boolean);
	return [o.reporterName && originalName(o.reporterName), r.description, '---', lines.join('\n')]
		.filter(Boolean)
		.join('\n\n');
}

/** コメントの本文。投稿者を対応付けられなかったときは先頭に元の名前を残す */
export const composeComment = (body: string, authorName: string | null) =>
	authorName ? `${originalName(authorName)}\n\n${body}` : body;

/** 詳細を分けたとき、本文に残す頭の後ろに付ける一文 */
export const DESCRIPTION_CONTINUED = '\n\n（詳細の続きはコメントに分けました）';
const restHeader = (i: number, n: number) => `（詳細の続き ${i}/${n}）\n\n`;
const partHeader = (i: number, n: number) => `（分けて登録したコメント ${i}/${n}）\n\n`;
/** 見出しの長さの上限（分ける数は 99 までとして数える。本文・コメントは 10 万文字までなので足りる） */
const HEADER_ROOM = Math.max(restHeader(99, 99).length, partHeader(99, 99).length);

/** 行のエラー（直せないもの） */
function rowError(r: BacklogIssueRow, seen: Set<string>): string | null {
	if (!KEY.test(r.key) || r.keyId === null) return m.error_import_row_key();
	if (seen.has(r.key)) return m.error_import_row_duplicate_key();
	seen.add(r.key);
	if (r.title === '') return m.error_import_row_no_title();
	if (r.createdAt === null) return m.error_import_row_created_at();
	return null;
}

/**
 * 長い詳細・コメントを分けた結果。長さは元の名前を足した場合で数える（対応付けで分け方が変わらないように）。
 * 本文の移行情報だけで上限を超えるときは null（行のエラー）。詳細の続きは comments の先頭
 */
type LongSplit = { description: string; comments: BacklogComment[]; split: boolean };
function splitLong(r: BacklogIssueRow): LongSplit | null {
	// 知らない列はカスタム属性に入る分も含めて数える（属性に入れば本文は短くなるので、上限は超えない）
	const full = composeDescription(r, {
		reporterName: r.reporter || null,
		assigneeName: r.assignee || null,
		parentKey: r.parentKey || null
	});
	let description = r.description;
	const comments: BacklogComment[] = [];
	const room = (author: string) =>
		COMMENT_MAX - composeComment('', author || null).length - HEADER_ROOM;
	if (full.length > DESCRIPTION_MAX) {
		const headMax =
			DESCRIPTION_MAX - (full.length - r.description.length) - DESCRIPTION_CONTINUED.length;
		if (headMax <= 0) return null;
		const [head] = splitText(r.description, headMax);
		const rest = splitText(r.description.slice(head.length), room(r.reporter));
		description = head + DESCRIPTION_CONTINUED;
		comments.push(
			...rest.map((body, i) => ({
				at: r.createdAt,
				author: r.reporter,
				authorId: r.reporterId,
				body: restHeader(i + 1, rest.length) + body
			}))
		);
	}
	let split = false;
	for (const c of r.comments) {
		if (composeComment(c.body, c.author || null).length <= COMMENT_MAX) {
			comments.push(c);
			continue;
		}
		split = true;
		const parts = splitText(c.body, room(c.author));
		comments.push(
			...parts.map((body, i) => ({ ...c, body: partHeader(i + 1, parts.length) + body }))
		);
	}
	return { description, comments, split };
}

/** 確認画面に出す、直して取り込むこと */
function adjustNotes(r: BacklogIssueRow, s: { description: string; split: boolean }): string[] {
	const dates = datesOf(r);
	const clipped = (note: () => string, names: string[]) =>
		names.some((n) => n.length > NAME_MAX) && note();
	return [
		r.title.length > TITLE_MAX && m.import_adjust_title(),
		dates.startReason === 'order' && m.import_adjust_start_after_due(),
		dates.startReason === 'format' && m.import_adjust_start_format(),
		dates.dueReason && m.import_adjust_due_format(),
		clipped(m.import_adjust_type_name, [r.type]),
		clipped(m.import_adjust_status_name, [r.status]),
		clipped(m.import_adjust_category_name, r.categories),
		clipped(m.import_adjust_milestone_name, r.milestones.slice(0, 1)),
		s.description !== r.description && m.import_adjust_description_split(),
		s.split && m.import_adjust_comment_split()
	].filter((x) => typeof x === 'string');
}

/** 取り込む 1 件。分類項目は ID（新しく作るものは作る予定の ID）に解決済み */
export interface PreparedIssue {
	id: string;
	row: BacklogIssueRow;
	statusKey: string;
	typeId: string | null;
	categoryIds: string[];
	milestoneId: string | null;
	priority: 'none' | 'high' | 'medium' | 'low';
	resolution: Resolution | null;
	/** 親。CSV 内の課題（id は PreparedIssue の id）か、取り込み済みの課題 */
	parentId: string | null;
	/** 親にできなかった親課題キー（本文末尾に残す） */
	parentNote: string | null;
	/** Backlog の番号をそのまま使うときの番号。null は続きの番号を振る */
	number: number | null;
	/** カスタム属性に入れる値（キーは属性の ID） */
	customValues: CustomValues;
	/** 属性に入らず、本文の移行情報に残す知らない列 */
	extra: BacklogIssueRow['extra'];
	/** 本文に入れる詳細（長いときは頭だけ。続きは comments の先頭） */
	description: string;
	/** 登録するコメント（古い順）。詳細の続きと、長いコメントを分けたもの */
	comments: BacklogComment[];
	/** 確認画面に出す、直して取り込むこと */
	notes: string[];
}

export interface BuiltImport {
	plan: IssueImportPlan;
	project: ProjectRow;
	/** キー ID 順 */
	issues: PreparedIssue[];
	newStatuses: { key: string; name: string }[];
	newTypes: { id: string; name: string }[];
	newCategories: { id: string; name: string }[];
	newMilestones: { id: string; name: string }[];
	/** 新しいステータスを入れる位置（「完了」の位置。なければ末尾） */
	statusInsertAt: number;
	typeNextPosition: number;
	/** 続きの番号は、プロジェクトの次の番号とこの値の大きいほうから振る（Backlog の番号のままの課題の最大 + 1） */
	renumberFrom: number;
	/** CSV の名前と Backlog のユーザー ID から、人のキー（IssueImportPerson.key）を返す。名前が空なら null */
	personKeyOf: (name: string, id: string) => string | null;
}

/** 計画と実行で共通の組み立て（人の対応付けは除く） */
export async function buildImport(
	ctx: AppContext,
	key: string,
	rows: BacklogIssueRow[]
): Promise<BuiltImport> {
	authorize(ctx.actor, 'project:manage');
	const p = await requireProject(ctx, key);
	assertWritable(p);

	const seen = new Set<string>();
	const rowErrors: IssueImportPlan['rowErrors'] = [];
	const valid: BacklogIssueRow[] = [];
	const splits = new Map<BacklogIssueRow, LongSplit>();
	for (const r of rows) {
		const error = rowError(r, seen);
		const split = error ? null : splitLong(r);
		if (split) {
			valid.push(r);
			splits.set(r, split);
		} else {
			const reason = error ?? m.error_import_row_note_too_long();
			rowErrors.push({ rowNumber: r.rowNumber, key: r.key, reason });
		}
	}
	valid.sort((a, b) => a.keyId! - b.keyId!);
	const lookupKeys = [
		...new Set(valid.flatMap((r) => (r.parentKey ? [r.key, r.parentKey] : [r.key])))
	];
	/** Backlog の番号のままにできるか確かめる番号（キーの接頭辞がプロジェクトのキーと同じもの） */
	const ownNumber = (r: BacklogIssueRow): number | null => {
		const k = splitKey(r.key);
		return k.prefix === p.key && k.number >= 1 && k.number <= MAX_NUMBER ? k.number : null;
	};
	const wantedNumbers = valid.map(ownNumber).filter((x) => x !== null);

	const [
		statuses,
		types,
		categories,
		milestones,
		users,
		members,
		pending,
		imported,
		taken,
		fieldRows
	] = await Promise.all([
		ctx.db
			.select({ key: issueStatus.key, name: issueStatus.name, position: issueStatus.position })
			.from(issueStatus)
			.where(eq(issueStatus.projectId, p.id)),
		ctx.db
			.select({ id: issueType.id, name: issueType.name, position: issueType.position })
			.from(issueType)
			.where(eq(issueType.projectId, p.id)),
		ctx.db
			.select({ id: category.id, name: category.name })
			.from(category)
			.where(eq(category.projectId, p.id))
			.orderBy(asc(category.createdAt), asc(category.id)),
		ctx.db
			.select({ id: milestone.id, name: milestone.name })
			.from(milestone)
			.where(eq(milestone.projectId, p.id)),
		ctx.db
			.select({ id: user.id, name: user.name, email: user.email, role: user.role })
			.from(user)
			.where(and(isNull(user.disabledAt), ne(user.id, UNKNOWN_USER_ID)))
			.orderBy(asc(user.name), asc(user.email)),
		ctx.db
			.select({ userId: projectMember.userId })
			.from(projectMember)
			.where(eq(projectMember.projectId, p.id)),
		ctx.db
			.select({ name: invitation.name })
			.from(invitation)
			.where(
				and(
					isNull(invitation.acceptedAt),
					gte(invitation.expiresAt, new Date()),
					isNotNull(invitation.name)
				)
			),
		lookupKeys.length === 0
			? Promise.resolve([])
			: ctx.db
					.select({
						id: issue.id,
						backlogKey: issue.backlogKey,
						parentId: issue.parentId,
						deletedAt: issue.deletedAt
					})
					.from(issue)
					.where(and(eq(issue.projectId, p.id), inList(issue.backlogKey, lookupKeys))),
		// 削除した課題も番号を持ち続けるので含める
		wantedNumbers.length === 0
			? Promise.resolve([])
			: ctx.db
					.select({ number: issue.number })
					.from(issue)
					.where(and(eq(issue.projectId, p.id), inList(issue.number, wantedNumbers))),
		customFieldsQuery(ctx.db, byProjectId(p.id))
	]);
	const fieldDefs = fieldRows.map(toCustomFieldDef);
	const fieldByName = new Map(fieldDefs.map((f) => [f.name, f]));

	// ---- 分類項目（なければ作る。作る順はキー ID 順で最初に出た順） ----
	const newStatuses: BuiltImport['newStatuses'] = [];
	const statusByName = new Map(statuses.map((s) => [s.name, s.key]));
	const statusKeys = new Set(statuses.map((s) => s.key));
	const statusOf = (name: string): string => {
		if (name === '') return INITIAL_STATUS;
		const byName = statusByName.get(name);
		if (byName) return byName;
		const fixed = BACKLOG_STATUS[name];
		if (fixed && statusKeys.has(fixed)) return fixed;
		const created = { key: uuidv7(), name };
		newStatuses.push(created);
		statusByName.set(name, created.key);
		return created.key;
	};
	const named = <T extends { id: string; name: string }>(existing: T[]) => {
		const byName = new Map(existing.map((x) => [x.name, x.id]));
		const created: { id: string; name: string }[] = [];
		const idOf = (name: string): string => {
			let id = byName.get(name);
			if (!id) {
				id = uuidv7();
				created.push({ id, name });
				byName.set(name, id);
			}
			return id;
		};
		return { created, idOf };
	};
	const typeSet = named(types);
	const categorySet = named(categories);
	const milestoneSet = named(milestones);

	const takenNumbers = new Set(taken.map((x) => x.number));
	const prepared = valid.map((r): PreparedIssue => {
		const categoryIds = r.categories.map((c) => categorySet.idOf(clipName(c)));
		const own = ownNumber(r);
		const typeId = r.type ? typeSet.idOf(clipName(r.type)) : null;
		// 名前（trim）が属性と一致し、その種別に出す属性で、読める値は属性へ。それ以外は本文に残す。
		// この取り込みで作る種別は、どの属性の出す種別にも入っていないので、出す種別を決めていない属性だけ当たる
		const customValues: CustomValues = {};
		const extra: BacklogIssueRow['extra'] = [];
		for (const x of r.extra) {
			const def = fieldByName.get(x.name.trim());
			const value =
				def && appliesTo(def, typeId) && !(def.id in customValues)
					? parseCustomValueCsv(def, x.value)
					: null;
			if (def && value !== null) customValues[def.id] = value;
			else extra.push(x);
		}
		return {
			id: uuidv7(),
			row: r,
			statusKey: statusOf(clipName(r.status)),
			typeId,
			categoryIds,
			milestoneId: r.milestones[0] ? milestoneSet.idOf(clipName(r.milestones[0])) : null,
			priority: BACKLOG_PRIORITY[r.priority] ?? 'none',
			resolution: RESOLUTION_BY_LABEL.get(r.resolution) ?? null,
			parentId: null,
			parentNote: null,
			number: own !== null && !takenNumbers.has(own) ? own : null,
			customValues,
			extra,
			description: splits.get(r)!.description,
			comments: splits.get(r)!.comments,
			notes: adjustNotes(r, splits.get(r)!)
		};
	});

	// ---- 番号（Backlog の番号のままにできないものは、最大の番号の続きから振る） ----
	const kept = prepared.flatMap((it) => (it.number === null ? [] : [it.number]));
	const renumberFrom = kept.reduce((max, x) => Math.max(max, x), 0) + 1;
	const renumberStart = Math.max(p.nextIssueNumber, renumberFrom);
	const renumbered = prepared
		.filter((it) => it.number === null)
		.map((it, i) => ({
			key: it.row.key,
			number: renumberStart + i,
			reason: splitKey(it.row.key).prefix === p.key ? ('taken' as const) : ('key' as const)
		}));
	const numbers = [...kept, ...renumbered.map((x) => x.number)];
	// 課題のカテゴリーはプロジェクトのカテゴリー順（既存の後に、作る順）
	const categoryOrder = [...categories.map((c) => c.id), ...categorySet.created.map((c) => c.id)];
	for (const it of prepared) {
		it.categoryIds = categoryOrder.filter((id) => it.categoryIds.includes(id));
	}

	// ---- 親子（子課題は 1 階層まで。孫になる組み合わせは親なしにして元のキーを残す） ----
	const byKey = new Map(prepared.map((it) => [it.row.key, it]));
	const importedByKey = new Map(imported.map((i) => [i.backlogKey!, i]));
	/** 親の候補。CSV の行は PreparedIssue、取り込み済みの課題は id */
	const candidate = new Map<PreparedIssue, PreparedIssue | string | null>();
	for (const it of prepared) {
		const k = it.row.parentKey;
		let c: PreparedIssue | string | null = null;
		if (k && k !== it.row.key) {
			const inCsv = byKey.get(k);
			const old = importedByKey.get(k);
			if (inCsv) c = inCsv;
			else if (old && !old.deletedAt && !old.parentId) c = old.id;
		}
		candidate.set(it, c);
	}
	for (const it of prepared) {
		const c = candidate.get(it)!;
		const ok = typeof c === 'string' || (c !== null && candidate.get(c) === null);
		if (ok) it.parentId = typeof c === 'string' ? c : c.id;
		else if (it.row.parentKey) it.parentNote = it.row.parentKey;
	}

	// ---- 人 ----
	// Backlog のユーザー ID があれば ID で、なければ名前で見分ける。ID のない名前（コメントの投稿者など）は、
	// CSV の中でその名前の ID が 1 つだけならその人、2 つ以上（同じ名前の別人）なら名前だけの人にする
	const idsByName = new Map<string, Set<string>>();
	for (const r of valid) {
		for (const [name, id] of [
			[r.assignee, r.assigneeId],
			[r.reporter, r.reporterId]
		]) {
			if (!name || !id) continue;
			const k = personKey(name);
			idsByName.set(k, (idsByName.get(k) ?? new Set()).add(id));
		}
	}
	const personKeyOf = (name: string, id: string): string | null => {
		if (!name) return null;
		if (id) return `id:${id}`;
		const ids = idsByName.get(personKey(name));
		return ids?.size === 1 ? `id:${[...ids][0]}` : `name:${personKey(name)}`;
	};
	const pendingNames = new Set(pending.map((x) => personKey(x.name!)));
	const usersByKey = new Map<string, string[]>();
	for (const u of users) {
		const k = personKey(u.name);
		usersByKey.set(k, [...(usersByKey.get(k) ?? []), u.id]);
	}
	const people = new Map<string, IssueImportPerson>();
	const use = (
		r: BacklogIssueRow,
		name: string,
		id: string,
		kind: keyof IssueImportPerson['uses']
	) => {
		const key = personKeyOf(name, id);
		if (!key) return;
		let person = people.get(key);
		if (!person) {
			person = {
				key,
				name,
				uses: { reporter: 0, assignee: 0, comment: 0 },
				samples: [],
				sameName: false,
				userId: null,
				match: 'none'
			};
			people.set(key, person);
		}
		person.uses[kind] += 1;
		if (person.samples.length < PERSON_SAMPLES && !person.samples.includes(r.key)) {
			person.samples.push(r.key);
		}
	};
	for (const r of valid) {
		use(r, r.assignee, r.assigneeId, 'assignee');
		use(r, r.reporter, r.reporterId, 'reporter');
		for (const c of r.comments) use(r, c.author, '', 'comment');
	}
	const peopleByName = new Map<string, number>();
	for (const person of people.values()) {
		const k = personKey(person.name);
		peopleByName.set(k, (peopleByName.get(k) ?? 0) + 1);
	}
	for (const person of people.values()) {
		const k = personKey(person.name);
		const matched = usersByKey.get(k) ?? [];
		person.sameName = peopleByName.get(k)! > 1;
		person.match = person.sameName
			? 'same_name'
			: matched.length === 1
				? 'auto'
				: matched.length > 1
					? 'ambiguous'
					: pendingNames.has(k)
						? 'pending'
						: 'none';
		person.userId = person.match === 'auto' ? matched[0] : null;
	}
	const memberIds = new Set(members.map((x) => x.userId));

	if (statuses.length + newStatuses.length > PROJECT_STATUS_MAX) {
		throw new AppError(
			'validation',
			m.error_import_status_max({
				limit: statusMaxMessage(),
				names: newStatuses.map((s) => s.name).join(m.admin_list_sep()),
				count: statuses.length + newStatuses.length
			})
		);
	}
	const done = statuses.find((s) => s.key === 'done');
	const plan: IssueImportPlan = {
		issues: prepared.length,
		comments: prepared.reduce((n, it) => n + it.comments.length, 0),
		firstNumber: numbers.length > 0 ? Math.min(...numbers) : p.nextIssueNumber,
		lastNumber: numbers.length > 0 ? Math.max(...numbers) : p.nextIssueNumber,
		renumbered,
		backlogProjects: [...new Set(valid.map((r) => r.key.replace(/-\d+$/, '')))].sort(),
		created: {
			statuses: newStatuses.map((s) => s.name),
			types: typeSet.created.map((t) => t.name),
			categories: categorySet.created.map((c) => c.name),
			milestones: milestoneSet.created.map((x) => x.name)
		},
		people: [...people.values()],
		users: users.map((u) => ({ ...u, member: u.role === 'admin' || memberIds.has(u.id) })),
		rowErrors: rowErrors.sort((a, b) => a.rowNumber - b.rowNumber),
		adjusted: prepared.flatMap((it) =>
			it.notes.length > 0 ? [{ key: it.row.key, notes: it.notes }] : []
		),
		alreadyImported: valid
			.filter((r) => importedByKey.has(r.key))
			.map((r) => r.key)
			.sort(),
		extraColumns: [...new Set(prepared.flatMap((it) => it.extra.map((x) => x.name)))],
		customFieldColumns: [
			...new Set(
				valid.flatMap((r) =>
					r.extra.map((x) => x.name.trim()).filter((name) => fieldByName.has(name))
				)
			)
		]
	};
	return {
		plan,
		project: p,
		issues: prepared,
		newStatuses,
		newTypes: typeSet.created,
		newCategories: categorySet.created,
		newMilestones: milestoneSet.created,
		statusInsertAt: done ? done.position : Math.max(-1, ...statuses.map((s) => s.position)) + 1,
		typeNextPosition: Math.max(-1, ...types.map((t) => t.position)) + 1,
		renumberFrom,
		personKeyOf
	};
}

export async function planIssueImport(
	ctx: AppContext,
	key: string,
	input: unknown
): Promise<IssueImportPlan> {
	authorize(ctx.actor, 'project:manage');
	const { rows } = parse(PlanInput, input);
	return (await buildImport(ctx, key, rows)).plan;
}

/** 一意インデックスの列（SQLite の「UNIQUE constraint failed: 表.列」に出る形）と、当たったときの文言 */
const CONFLICTS: [column: string, message: () => string][] = [
	['issue.backlog_key', m.error_import_conflict_imported],
	['issue.number', m.error_import_conflict_number],
	['issue_type.name', m.error_import_conflict_type],
	['category.name', m.error_import_conflict_category],
	['milestone.name', m.error_import_conflict_milestone]
];

/**
 * batch が一意インデックスに当たったときの文言。検査と batch の間に、別の取り込みが済んだり
 * 管理者が同じ名前の種別などを足したりした場合。それ以外のエラーなら null
 */
function conflictMessage(e: unknown): string | null {
	for (let x = e; x; x = (x as { cause?: unknown }).cause) {
		const message = x instanceof Error ? x.message : String(x);
		const hit = CONFLICTS.find(([column]) => message.includes(column));
		if (hit) return hit[1]();
	}
	return null;
}

export async function importIssues(
	ctx: AppContext,
	key: string,
	input: unknown
): Promise<IssueImportResult> {
	authorize(ctx.actor, 'project:manage');
	const { rows, people, milestones } = parse(ImportInput, input);
	const releaseDates = new Map(
		milestones.filter((x) => x.releaseDate).map((x) => [x.name, x.releaseDate])
	);
	const built = await buildImport(ctx, key, rows);
	const { plan, project: p, issues } = built;
	if (plan.alreadyImported.length > 0) {
		const shown = plan.alreadyImported.slice(0, 10).join(m.admin_list_sep());
		const keys =
			plan.alreadyImported.length > 10
				? m.import_keys_more({ keys: shown, count: plan.alreadyImported.length - 10 })
				: shown;
		throw new AppError('conflict', m.import_already_imported({ keys }));
	}
	if (issues.length === 0) throw new AppError('validation', m.error_import_no_issues());

	const users = new Map(plan.users.map((u) => [u.id, u]));
	const names = new Map(plan.people.map((x) => [x.key, x.name]));
	const mapping = new Map<string, string | null>();
	for (const x of people) {
		if (x.userId && !users.has(x.userId)) {
			throw new AppError(
				'validation',
				m.error_import_user_not_found({ name: names.get(x.key) ?? x.key })
			);
		}
		mapping.set(x.key, x.userId);
	}
	let needsUnknown = false;
	const joins = new Set<string>();
	/** 対応付けた人の id。いなければ null（参加者でない人はプロジェクトに足す） */
	const userOf = (name: string, backlogId = ''): string | null => {
		const key = built.personKeyOf(name, backlogId);
		const id = key ? (mapping.get(key) ?? null) : null;
		if (id && !users.get(id)!.member) joins.add(id);
		return id;
	};

	const positionOf = await tailPositions(
		ctx.db,
		p.id,
		issues.map((it) => it.statusKey)
	);
	const csvIds = new Set(issues.map((it) => it.id));
	// 続きの番号は、確認の後に起票された課題とも重ならないよう、書き込む時点のプロジェクトの次の番号から振る。
	// 定数は自前の整数なので文に埋め込む（1 行あたりのバインド変数を増やさない）
	const renumberFrom = sql.raw(String(built.renumberFrom));
	let renumberedCount = 0;
	const issueValues = issues.map((it) => {
		const r = it.row;
		const reporter = userOf(r.reporter, r.reporterId);
		const assignee = userOf(r.assignee, r.assigneeId);
		if (!reporter) needsUnknown = true;
		return {
			id: it.id,
			projectId: p.id,
			// Backlog の番号のままにできないものは、キー ID 順に続きから振る（挿入の順は親が先で、これとは別）
			number:
				it.number ??
				sql`max((select ${project.nextIssueNumber} from ${project} where ${project.id} = ${p.id}), ${renumberFrom}) + ${sql.raw(String(renumberedCount++))}`,
			title: clipTitle(r.title),
			description: composeDescription(
				{ ...r, description: it.description, extra: it.extra },
				{
					reporterName: reporter ? null : r.reporter || null,
					assigneeName: assignee ? null : r.assignee || null,
					parentKey: it.parentNote
				}
			),
			customValues: it.customValues,
			typeId: it.typeId,
			status: it.statusKey,
			resolution: it.resolution,
			priority: it.priority,
			assigneeIds: assignee ? [assignee] : [],
			parentId: it.parentId,
			reporterId: reporter ?? UNKNOWN_USER_ID,
			startDate: datesOf(r).startDate || null,
			dueDate: datesOf(r).dueDate || null,
			estimatedHours: parseHours(r.estimatedHours),
			actualHours: parseHours(r.actualHours),
			categoryIds: categoryIdsValue(p.id, it.categoryIds),
			milestoneId: it.milestoneId,
			backlogKey: r.key,
			position: positionOf(it.statusKey),
			createdAt: new Date(r.createdAt!),
			updatedAt: new Date(r.updatedAt ?? r.createdAt!)
		};
	});
	const commentValues = issues.flatMap((it) =>
		it.comments.map((c) => {
			const author = userOf(c.author, c.authorId);
			if (!author) needsUnknown = true;
			const at = new Date(c.at ?? it.row.createdAt!);
			return {
				id: uuidv7(),
				issueId: it.id,
				authorId: author ?? UNKNOWN_USER_ID,
				body: composeComment(c.body, author ? null : c.author || null),
				createdAt: at,
				updatedAt: at
			};
		})
	);

	const stmts = [];
	if (needsUnknown) stmts.push(unknownUserInsert(ctx.db));
	if (built.newStatuses.length > 0) {
		stmts.push(
			ctx.db
				.update(issueStatus)
				.set({ position: sql`${issueStatus.position} + ${built.newStatuses.length}` })
				.where(
					and(eq(issueStatus.projectId, p.id), gte(issueStatus.position, built.statusInsertAt))
				),
			...insertChunks(
				issueStatus,
				built.newStatuses.map((st, i) => ({
					projectId: p.id,
					key: st.key,
					name: st.name,
					color: 'gray' as const,
					position: built.statusInsertAt + i
				}))
			).map((part) => ctx.db.insert(issueStatus).values(part))
		);
	}
	if (built.newTypes.length > 0) {
		stmts.push(
			...insertChunks(
				issueType,
				built.newTypes.map((t, i) => ({
					id: t.id,
					projectId: p.id,
					name: t.name,
					color: 'gray' as const,
					position: built.typeNextPosition + i
				}))
			).map((part) => ctx.db.insert(issueType).values(part))
		);
	}
	if (built.newCategories.length > 0) {
		stmts.push(
			...insertChunks(
				category,
				built.newCategories.map((c) => ({ id: c.id, projectId: p.id, name: c.name }))
			).map((part) => ctx.db.insert(category).values(part))
		);
	}
	if (built.newMilestones.length > 0) {
		stmts.push(
			...insertChunks(
				milestone,
				built.newMilestones.map((ms) => ({
					id: ms.id,
					projectId: p.id,
					name: ms.name,
					releaseDate: releaseDates.get(ms.name) ?? null
				}))
			).map((part) => ctx.db.insert(milestone).values(part))
		);
	}
	if (joins.size > 0) {
		stmts.push(
			...insertChunks(
				projectMember,
				[...joins].map((userId) => ({ projectId: p.id, userId }))
			).map((part) => ctx.db.insert(projectMember).values(part).onConflictDoNothing())
		);
	}
	// 親課題を先に入れる（parent_id の外部キーのため）
	const parents = issueValues.filter((x) => !x.parentId || !csvIds.has(x.parentId));
	const children = issueValues.filter((x) => x.parentId && csvIds.has(x.parentId));
	for (const part of [...insertChunks(issue, parents), ...insertChunks(issue, children)]) {
		stmts.push(ctx.db.insert(issue).values(part));
	}
	for (const part of insertChunks(comment, commentValues)) {
		stmts.push(ctx.db.insert(comment).values(part));
	}
	stmts.push(
		ctx.db
			.update(project)
			.set({
				nextIssueNumber: sql`max(${project.nextIssueNumber}, ${renumberFrom}) + ${renumberedCount}`
			})
			.where(eq(project.id, p.id))
	);
	const range = ctx.db
		.select({ first: sql<number>`min(${issue.number})`, last: sql<number>`max(${issue.number})` })
		.from(issue)
		.where(inList(issue.id, [...csvIds]));

	let results;
	try {
		const [first, ...rest] = stmts;
		results = await ctx.db.batch([first, ...rest, range]);
	} catch (e) {
		const message = conflictMessage(e);
		if (message) throw new AppError('conflict', message);
		throw e;
	}
	forgetProject(ctx, key); // nextIssueNumber が変わった
	const [{ first, last }] = results[results.length - 1] as { first: number; last: number }[];
	return {
		issues: issues.length,
		comments: commentValues.length,
		firstNumber: first,
		lastNumber: last,
		skipped: plan.rowErrors.length,
		created: {
			statuses: built.newStatuses.length,
			types: built.newTypes.length,
			categories: built.newCategories.length,
			milestones: built.newMilestones.length
		}
	};
}
