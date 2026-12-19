import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	PRIORITIES,
	PRIORITY_LABEL,
	DEFAULT_STATUSES,
	STATUS_LABEL,
	changeValueLabel,
	formatDate,
	issueTypeLabel,
	statusLabel,
	statusName,
	formatDateTime,
	milestoneLabel,
	todayJst
} from './labels';
import { inLocale } from './server/test-utils';

describe('labels', () => {
	it('全ステータスに表示名がある', () => {
		expect(DEFAULT_STATUSES).toEqual(['todo', 'in_progress', 'in_review', 'done']);
		for (const s of DEFAULT_STATUSES) expect(STATUS_LABEL[s]).toBeTruthy();
	});
	it('全優先度に表示名がある', () => {
		expect(PRIORITIES).toEqual(['none', 'low', 'medium', 'high', 'urgent']);
		for (const p of PRIORITIES) expect(PRIORITY_LABEL[p]).toBeTruthy();
	});
	it('マイルストーンはリリース日があれば併記する', () => {
		expect(milestoneLabel({ name: 'v1.0', releaseDate: '2026-11-30' })).toBe(
			'v1.0（11/30 リリース）'
		);
		expect(milestoneLabel({ name: 'バックログ', releaseDate: null })).toBe('バックログ');
	});
});

describe('changeValueLabel', () => {
	it('日本語の画面では保存した値のまま', () => {
		expect(changeValueLabel('priority', '高')).toBe('高');
		expect(changeValueLabel('estimatedHours', '2.5 時間')).toBe('2.5 時間');
	});
	it('英語の画面では優先度・完了理由・時間を英語にし、人が付けた名前はそのまま', async () => {
		await inLocale('en', async () => {
			expect(changeValueLabel('priority', '高')).toBe('High');
			expect(changeValueLabel('resolution', '対応済み')).toBe('Fixed');
			expect(changeValueLabel('actualHours', '3 時間')).toBe('3 h');
			expect(changeValueLabel('status', '未着手')).toBe('To do');
			expect(changeValueLabel('status', '保留')).toBe('保留');
			expect(changeValueLabel('type', 'バグ')).toBe('Bug');
			expect(changeValueLabel('type', '調査')).toBe('調査');
			expect(changeValueLabel('category', '高')).toBe('高');
		});
	});
});

describe('既定のステータス・種別の名前', () => {
	const statuses = [
		{ key: 'todo', name: '未着手', color: 'gray' as const },
		{ key: 'done', name: '終了', color: 'green' as const },
		{ key: 'x1', name: '完了', color: 'teal' as const }
	];
	it('日本語の画面では保存した名前のまま', () => {
		expect(statusLabel({ key: 'todo', name: '未着手' })).toBe('未着手');
		expect(issueTypeLabel('バグ')).toBe('バグ');
	});
	it('英語の画面では、既定の名前のままのものだけ英語にする', async () => {
		await inLocale('en', async () => {
			expect(statusName(statuses, 'todo')).toBe('To do');
			// 名前を変えたもの・既定のキーでないものは保存したまま
			expect(statusName(statuses, 'done')).toBe('終了');
			expect(statusName(statuses, 'x1')).toBe('完了');
			// 定義にない（削除された）既定のキーは既定の名前
			expect(statusName(statuses, 'in_review')).toBe('In review');
			expect(issueTypeLabel('タスク')).toBe('Task');
			expect(issueTypeLabel('要望')).toBe('Request');
			expect(issueTypeLabel('Bug')).toBe('Bug');
			expect(issueTypeLabel('constructor')).toBe('constructor');
		});
	});
	it('locale を渡すとその言語で出す（通知のメールなど）', () => {
		expect(statusName(statuses, 'todo', 'en')).toBe('To do');
		expect(issueTypeLabel('その他', 'en')).toBe('Other');
	});
});

describe('日付の表示（日本時間）', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it('todayJst returns the current JST date on every call', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-11-23T14:59:00Z'));
		expect(todayJst()).toBe('2026-11-23');
		vi.setSystemTime(new Date('2026-11-23T15:00:00Z'));
		expect(todayJst()).toBe('2026-11-24');
	});

	it('formatDateTime and formatDate show the JST date', () => {
		const d = new Date('2026-11-23T15:04:00Z');
		expect(formatDateTime(d)).toBe('2026/11/24 00:04');
		expect(formatDate(d)).toBe('2026/11/24');
	});
});
