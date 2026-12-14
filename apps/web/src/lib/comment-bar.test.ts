import { describe, expect, it } from 'vitest';
import { BAR_FIELDS, hasBarAttributes, unchangedBarNames } from './comment-bar';

/** 画面の欄の name（remote form が作るものと同じく、項目名の後ろにフォームの ID が付く） */
const names = Object.fromEntries(BAR_FIELDS.map((f) => [f, `${f}/bar`])) as Record<
	(typeof BAR_FIELDS)[number],
	string
>;
const shown = {
	status: 'in_progress',
	resolution: '',
	milestoneId: 'm1',
	startDate: '2026-12-01',
	dueDate: '',
	estimatedHours: '3',
	actualHours: ''
};
const assignee = { name: 'assigneeIds[]/bar', current: ['u1', 'u2'] };

/** 欄の値をそのまま（担当者は全員外したときの空の値を先頭に）入れた FormData */
function formData(values: Partial<typeof shown>, assigneeIds: string[]) {
	const data = new FormData();
	data.set('key/bar', 'EST');
	data.set('body/bar', '確認しました');
	for (const f of BAR_FIELDS) data.set(names[f], values[f] ?? shown[f]);
	data.append(assignee.name, '');
	for (const id of assigneeIds) data.append(assignee.name, id);
	return data;
}

describe('unchangedBarNames', () => {
	it('今の値と同じ項目と、同じ担当者の集まり（順不同）を返す', () => {
		const out = unchangedBarNames(formData({}, ['u2', 'u1']), names, shown, assignee);
		expect(out.sort()).toEqual([...BAR_FIELDS.map((f) => names[f]), assignee.name].sort());
	});

	it('変えた項目と担当者は返さない', () => {
		const out = unchangedBarNames(
			formData({ status: 'done', dueDate: '2026-12-24', estimatedHours: '' }, ['u1', 'u3']),
			names,
			shown,
			assignee
		);
		expect(out).not.toContain(names.status);
		expect(out).not.toContain(names.dueDate);
		expect(out).not.toContain(names.estimatedHours);
		expect(out).not.toContain(assignee.name);
		expect(out).toContain(names.resolution);
		expect(out).toContain(names.milestoneId);
	});

	it('担当者を全員外したもの（空の値だけ）は返さない', () => {
		const out = unchangedBarNames(formData({}, []), names, shown, assignee);
		expect(out).not.toContain(assignee.name);
	});

	it('担当者がいない課題で誰も選ばなければ返す。送っていない項目（権限がなく無効）は返さない', () => {
		const data = formData({}, []);
		data.delete(names.milestoneId);
		const out = unchangedBarNames(data, names, shown, { ...assignee, current: [] });
		expect(out).toContain(assignee.name);
		expect(out).not.toContain(names.milestoneId);
	});

	it('本文などほかの項目は返さない', () => {
		const out = unchangedBarNames(formData({}, ['u1', 'u2']), names, shown, assignee);
		expect(out).not.toContain('body/bar');
		expect(out).not.toContain('key/bar');
	});
});

describe('hasBarAttributes', () => {
	it('属性の項目がなければ false（本文だけでも false）', () => {
		expect(hasBarAttributes({})).toBe(false);
		expect(hasBarAttributes({ body: 'x', status: undefined })).toBe(false);
	});

	it('どれか 1 つでもあれば true（空の担当者・空文字も）', () => {
		for (const f of BAR_FIELDS) expect(hasBarAttributes({ [f]: '' })).toBe(true);
		expect(hasBarAttributes({ assigneeIds: [] })).toBe(true);
	});
});
