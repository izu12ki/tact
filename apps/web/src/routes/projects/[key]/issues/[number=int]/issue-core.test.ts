import { describe, expect, it } from 'vitest';
import { hasUnknownOptions, newerCore, rememberCore } from './issue-core';

const core = (updatedAt: string, title: string) => ({
	issue: { updatedAt: new Date(updatedAt), title },
	changes: [],
	changeTotal: 0
});

describe('newerCore', () => {
	const fromDetail = core('2026-12-14T00:00:01Z', 'detail');

	it('覚えている値がなければ詳細の値', () => {
		expect(newerCore(undefined, fromDetail)).toBe(fromDetail);
	});

	it('覚えている値のほうが新しければ、その値（保存前の詳細で上書きしない）', () => {
		const remembered = core('2026-12-14T00:00:02Z', 'saved');
		expect(newerCore(remembered, fromDetail)).toBe(remembered);
	});

	it('同じか古ければ詳細の値（ほかの人の変更を含む新しい詳細を使う）', () => {
		expect(newerCore(core('2026-12-14T00:00:01Z', 'same'), fromDetail)).toBe(fromDetail);
		expect(newerCore(core('2026-12-14T00:00:00Z', 'old'), fromDetail)).toBe(fromDetail);
	});
});

describe('hasUnknownOptions', () => {
	const lists = {
		assignees: [{ id: 'u1' }, { id: 'u2' }],
		categories: [{ id: 'c1' }],
		milestones: [{ id: 'm1' }],
		customFields: [
			{ id: 'f-text', type: 'text' as const, items: [] },
			{ id: 'f-select', type: 'select' as const, items: [{ id: 'i1' }, { id: 'i2' }] },
			{ id: 'f-multi', type: 'multiSelect' as const, items: [{ id: 'i3' }] }
		]
	};
	const issue = {
		assigneeIds: ['u1'],
		categoryIds: ['c1'],
		milestoneId: 'm1' as string | null,
		customValues: { 'f-text': 'メモ', 'f-select': 'i1', 'f-multi': ['i3'] } as Record<
			string,
			string | number | string[]
		>
	};

	it('すべて一覧にあれば false', () => {
		expect(hasUnknownOptions(issue, lists)).toBe(false);
		expect(
			hasUnknownOptions(
				{ assigneeIds: [], categoryIds: [], milestoneId: null, customValues: {} },
				lists
			)
		).toBe(false);
	});

	it('担当者・カテゴリー・マイルストーンのどれかが一覧になければ true', () => {
		expect(hasUnknownOptions({ ...issue, assigneeIds: ['u1', 'u9'] }, lists)).toBe(true);
		expect(hasUnknownOptions({ ...issue, categoryIds: ['c9'] }, lists)).toBe(true);
		expect(hasUnknownOptions({ ...issue, milestoneId: 'm9' }, lists)).toBe(true);
	});

	it('カスタム属性の値が、一覧にない属性か選択肢を指していれば true', () => {
		expect(
			hasUnknownOptions(
				{ ...issue, customValues: { ...issue.customValues, 'f-new': '追加' } },
				lists
			)
		).toBe(true);
		expect(
			hasUnknownOptions(
				{ ...issue, customValues: { ...issue.customValues, 'f-select': 'i9' } },
				lists
			)
		).toBe(true);
		expect(
			hasUnknownOptions(
				{ ...issue, customValues: { ...issue.customValues, 'f-multi': ['i3', 'i9'] } },
				lists
			)
		).toBe(true);
	});
});

describe('rememberCore', () => {
	const detail = core('2026-12-14T00:00:01Z', 'detail');

	it('詳細より新しい値だけを覚える', () => {
		const memo = new Map<string, ReturnType<typeof core>>();
		const saved = core('2026-12-14T00:00:02Z', 'saved');
		rememberCore(memo, 'K-1', saved, detail);
		expect(memo.get('K-1')).toBe(saved);
		rememberCore(memo, 'K-2', core('2026-12-14T00:00:01Z', 'same'), detail);
		expect(memo.has('K-2')).toBe(false);
	});

	it('詳細が追いついたら（同じか新しければ）忘れる', () => {
		const memo = new Map([['K-1', core('2026-12-14T00:00:01Z', 'saved')]]);
		rememberCore(memo, 'K-1', detail, detail);
		expect(memo.has('K-1')).toBe(false);
	});
});
