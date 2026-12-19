import { priorityLabel, statusName, type Priority, type StatusDef } from '#lib/labels.ts';
import { m } from '#lib/paraglide/messages.js';
import type { Locale } from '#lib/paraglide/runtime.js';
import type { IssueEvent } from '../events';
import { excerpt } from '../format';
import type { PlannedNotification } from '../recipients';
import type { BulkType } from '../index';
import type { DirectMessage } from './types';

export interface DmSource {
	baseUrl: string;
	projectKey: string;
	issue: { number: number; title: string; priority: Priority };
	actorName: string;
	events: IssueEvent[];
	/** プロジェクトのステータス定義（名前の解決用） */
	statuses?: StatusDef[];
}

/** 1 行目（「花子さんが コメント しました。」）。受け取る人の言語（dm.locale）で書く */
export function headline(dm: DirectMessage): string {
	const actor = dm.actor.name;
	const opts = { locale: dm.locale };
	const bulk = { actor, key: dm.issue.key, count: dm.count ?? 0 };
	switch (dm.type) {
		case 'bulk_assigned':
			return m.notify_dm_bulk_assigned(bulk, opts);
		case 'bulk_mentioned':
			return m.notify_dm_bulk_mentioned(bulk, opts);
		case 'bulk_updated':
			return m.notify_dm_bulk_updated(bulk, opts);
		case 'assigned':
			return m.notify_dm_assigned({ actor }, opts);
		case 'mentioned':
			return m.notify_dm_mentioned({ actor }, opts);
		case 'commented':
			return m.notify_dm_commented({ actor }, opts);
		case 'status_changed':
			return m.notify_dm_status_changed({ actor }, opts);
	}
}

/** まとめ通知のリンク先（課題一覧。割り当ては受信者で絞り込む）。baseUrl を除いたパス */
export function bulkPath(projectKey: string, type: BulkType, userId: string): string {
	const path = `/projects/${projectKey}`;
	return type === 'bulk_assigned' ? `${path}?assignee=${encodeURIComponent(userId)}` : path;
}

export function bulkDirectMessage(
	src: { baseUrl: string; project: { key: string; name: string }; actorName: string },
	n: { userId: string; type: BulkType; count: number },
	locale: Locale
): DirectMessage {
	return {
		locale,
		type: n.type,
		actor: { name: src.actorName },
		issue: {
			key: src.project.key,
			title: src.project.name,
			url: src.baseUrl + bulkPath(src.project.key, n.type, n.userId)
		},
		count: n.count,
		detail: ''
	};
}

/** commentId（null は説明）→ その本文 */
function texts(events: IssueEvent[]): Map<string | null, string> {
	const map = new Map<string | null, string>();
	for (const e of events) {
		if (e.kind === 'commented') map.set(e.commentId, e.body);
		else if (e.kind === 'mentions_added') map.set(e.commentId, e.after);
		else if (e.kind === 'issue_created') map.set(null, e.description);
	}
	return map;
}

/** 受け取る人 1 人への 1 通。本文は受け取る人の言語（locale）で書く */
export function toDirectMessage(
	src: DmSource,
	n: PlannedNotification,
	locale: Locale
): DirectMessage {
	const base = `${src.baseUrl}/projects/${src.projectKey}/issues/${src.issue.number}`;
	const status = (key: string) => statusName(src.statuses, key, locale);
	let detail = '';
	switch (n.type) {
		case 'assigned':
			detail = m.notify_dm_priority(
				{ priority: priorityLabel(src.issue.priority, locale) },
				{ locale }
			);
			break;
		case 'status_changed':
			if (n.fromStatus && n.toStatus) detail = `${status(n.fromStatus)} → ${status(n.toStatus)}`;
			break;
		case 'commented':
		case 'mentioned':
			detail = excerpt(texts(src.events).get(n.commentId) ?? '', 200);
			break;
	}
	// 1 回の保存でステータスも変わったとき（status_changed 以外の通知に前後が付く）
	if (n.type !== 'status_changed' && n.fromStatus && n.toStatus) {
		const line = m.notify_dm_status(
			{ from: status(n.fromStatus), to: status(n.toStatus) },
			{ locale }
		);
		detail = detail ? `${detail}\n${line}` : line;
	}
	return {
		locale,
		type: n.type,
		actor: { name: src.actorName },
		issue: {
			key: `${src.projectKey}-${src.issue.number}`,
			title: src.issue.title,
			url: n.commentId ? `${base}#comment-${n.commentId}` : base
		},
		detail
	};
}
