import { describe, expect, it } from 'vitest';
import { headline, toDirectMessage, type DmSource } from './message';

const src: DmSource = {
	baseUrl: 'http://x',
	projectKey: 'ACME',
	issue: { number: 12, title: 'ログイン不具合', priority: 'high' },
	actorName: '花子',
	events: [
		{ kind: 'commented', commentId: 'c1', body: '**確認**お願いします' },
		{ kind: 'mentions_added', commentId: null, before: '', after: '説明の本文' }
	]
};
const none = { commentId: null, fromStatus: null, toStatus: null };

describe('bulk headline', () => {
	const bulk = (type: 'bulk_assigned' | 'bulk_mentioned') => ({
		type,
		actor: { name: '花子' },
		issue: { key: 'ACME', title: 'Acme', url: 'http://x/projects/ACME' },
		count: 3,
		detail: ''
	});
	it('bulk_assigned', () => {
		expect(headline(bulk('bulk_assigned'))).toBe(
			'花子さんが ACME の 3 件の課題で あなたを担当者に設定しました。'
		);
	});
	it('bulk_mentioned', () => {
		expect(headline(bulk('bulk_mentioned'))).toBe(
			'花子さんが ACME の 3 件の課題で あなたをメンションしました。'
		);
	});
});

describe('toDirectMessage', () => {
	it('assigned は優先度、リンクは課題', () => {
		const m = toDirectMessage(src, { userId: 'u', type: 'assigned', ...none });
		expect(m).toEqual({
			type: 'assigned',
			actor: { name: '花子' },
			issue: { key: 'ACME-12', title: 'ログイン不具合', url: 'http://x/projects/ACME/issues/12' },
			detail: '優先度: 高'
		});
		expect(headline(m)).toBe('花子さんが あなたを担当者に設定 しました。');
	});

	it('commented はコメントの抜粋とコメントへのリンク', () => {
		const m = toDirectMessage(src, { userId: 'u', type: 'commented', ...none, commentId: 'c1' });
		expect(m.detail).toBe('確認お願いします');
		expect(m.issue.url).toBe('http://x/projects/ACME/issues/12#comment-c1');
		expect(headline(m)).toBe('花子さんが コメント しました。');
	});

	it('説明でのメンションは説明の抜粋', () => {
		const m = toDirectMessage(src, { userId: 'u', type: 'mentioned', ...none });
		expect(m.detail).toBe('説明の本文');
		expect(headline(m)).toBe('花子さんが あなたを メンション しました。');
	});

	it('status_changed は変更前後', () => {
		const m = toDirectMessage(src, {
			userId: 'u',
			type: 'status_changed',
			commentId: null,
			fromStatus: 'todo',
			toStatus: 'in_progress'
		});
		expect(m.detail).toBe('未着手 → 進行中');
		expect(headline(m)).toBe('花子さんが ステータスを変更 しました。');
	});

	it('commented にステータスの変更があれば、抜粋の後ろにステータスの行を足す', () => {
		const m = toDirectMessage(src, {
			userId: 'u',
			type: 'commented',
			commentId: 'c1',
			fromStatus: 'todo',
			toStatus: 'done'
		});
		expect(m.detail).toBe('確認お願いします\nステータス: 未着手 → 完了');
	});

	it('assigned にステータスの変更があれば、優先度の後ろにステータスの行を足す', () => {
		const m = toDirectMessage(src, {
			userId: 'u',
			type: 'assigned',
			commentId: null,
			fromStatus: 'todo',
			toStatus: 'done'
		});
		expect(m.detail).toBe('優先度: 高\nステータス: 未着手 → 完了');
	});

	it('detail が空でもステータスの行は出す', () => {
		const m = toDirectMessage(src, {
			userId: 'u',
			type: 'commented',
			commentId: 'zz',
			fromStatus: 'todo',
			toStatus: 'done'
		});
		expect(m.detail).toBe('ステータス: 未着手 → 完了');
	});

	it('本文が見つからなければ detail は空', () => {
		const m = toDirectMessage(src, { userId: 'u', type: 'commented', ...none, commentId: 'zz' });
		expect(m.detail).toBe('');
	});
});
