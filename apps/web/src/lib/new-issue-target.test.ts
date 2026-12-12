import { describe, expect, it } from 'vitest';
import { newIssueTarget } from './new-issue-target';

const acme = { key: 'ACME', archived: false };
const demo = { key: 'DEMO', archived: false };
const old = { key: 'OLD', archived: true };
const url = (path: string) => new URL(path, 'https://example.com');

describe('newIssueTarget', () => {
	it('プロジェクトの中ならその起票画面へ', () => {
		expect(
			newIssueTarget({
				canCreate: true,
				current: { key: 'ACME', archivedAt: null },
				projects: [acme, demo],
				url: url('/projects/ACME/issues/12')
			})
		).toEqual({ kind: 'link', href: '/projects/ACME/issues/new' });
	});

	it('アーカイブ済みのプロジェクトの中では出さない', () => {
		expect(
			newIssueTarget({
				canCreate: true,
				current: { key: 'OLD', archivedAt: new Date() },
				projects: [acme, old],
				url: url('/projects/OLD')
			})
		).toEqual({ kind: 'none' });
	});

	it('起票できない人には出さない', () => {
		expect(
			newIssueTarget({
				canCreate: false,
				current: { key: 'ACME', archivedAt: null },
				projects: [acme],
				url: url('/projects/ACME')
			})
		).toEqual({ kind: 'none' });
		expect(
			newIssueTarget({ canCreate: false, current: undefined, projects: [acme], url: url('/') })
		).toEqual({ kind: 'none' });
	});

	it('その起票画面では出さず、子課題の追加の画面では出す', () => {
		const current = { key: 'ACME', archivedAt: null };
		const at = (path: string) =>
			newIssueTarget({ canCreate: true, current, projects: [acme], url: url(path) });
		expect(at('/projects/ACME/issues/new')).toEqual({ kind: 'none' });
		expect(at('/projects/ACME/issues/new?parent=3')).toEqual({
			kind: 'link',
			href: '/projects/ACME/issues/new'
		});
	});

	it('プロジェクトの外では、アーカイブ済みを除いた参加プロジェクトから選ぶ', () => {
		expect(
			newIssueTarget({
				canCreate: true,
				current: undefined,
				projects: [acme, old, demo],
				url: url('/')
			})
		).toEqual({ kind: 'pick', projects: [acme, demo] });
	});

	it('プロジェクトの外で、起票できるプロジェクトが 1 つならその起票画面へ、なければ出さない', () => {
		expect(
			newIssueTarget({
				canCreate: true,
				current: undefined,
				projects: [old, acme],
				url: url('/issues')
			})
		).toEqual({ kind: 'link', href: '/projects/ACME/issues/new' });
		expect(
			newIssueTarget({ canCreate: true, current: undefined, projects: [old], url: url('/issues') })
		).toEqual({ kind: 'none' });
	});
});
