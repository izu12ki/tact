import { describe, expect, it } from 'vitest';
import { hasUnknownOptions, newerCore } from './issue-core';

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
		milestones: [{ id: 'm1' }]
	};
	const issue = { assigneeIds: ['u1'], categoryIds: ['c1'], milestoneId: 'm1' as string | null };

	it('すべて一覧にあれば false', () => {
		expect(hasUnknownOptions(issue, lists)).toBe(false);
		expect(hasUnknownOptions({ assigneeIds: [], categoryIds: [], milestoneId: null }, lists)).toBe(
			false
		);
	});

	it('担当者・カテゴリー・マイルストーンのどれかが一覧になければ true', () => {
		expect(hasUnknownOptions({ ...issue, assigneeIds: ['u1', 'u9'] }, lists)).toBe(true);
		expect(hasUnknownOptions({ ...issue, categoryIds: ['c9'] }, lists)).toBe(true);
		expect(hasUnknownOptions({ ...issue, milestoneId: 'm9' }, lists)).toBe(true);
	});
});
