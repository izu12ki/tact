// 課題の詳細の画面（IssueView）が、保存の後に取り直す課題（getIssueCore）を扱うための関数
import { hasItems, type CustomFieldType, type CustomValues } from '#lib/custom-fields.ts';

/**
 * getIssueCore に入れる値を選ぶ。kit は使わなくなった query の値を少しの間持つので、保存した課題に戻ると
 * 保存前の詳細が届くことがある。覚えている getIssueCore の値（保存の後に取り直したもの）のほうが新しければ、
 * そちらを使い、保存前の値で上書きしない
 */
export function newerCore<T extends { issue: { updatedAt: Date } }>(
	remembered: T | undefined,
	fromDetail: T
): T {
	return remembered && remembered.issue.updatedAt.getTime() > fromDetail.issue.updatedAt.getTime()
		? remembered
		: fromDetail;
}

/**
 * 取り直した課題の値を、戻ってきたときのために覚える（キーは「プロジェクトキー-番号」）。覚えるのは詳細より新しいときだけで、
 * 詳細が追いついたら（同じか新しければ）忘れる。見た課題をすべて覚え続けないため
 */
export function rememberCore<T extends { issue: { updatedAt: Date } }>(
	memo: Map<string, T>,
	key: string,
	current: T,
	detail: { issue: { updatedAt: Date } }
): void {
	if (current.issue.updatedAt.getTime() > detail.issue.updatedAt.getTime()) memo.set(key, current);
	else memo.delete(key);
}

/**
 * 課題の値が、詳細の選択肢の一覧（開いたときのもの）にない担当者・カテゴリー・マイルストーン・カスタム属性
 * （属性そのものか、その選択肢）を指しているか。開いた後にほかの人が新しい選択肢を付けると起きる。そのままだと欄が
 * 「未設定」やチェックなしになり、次の保存で（変えたと見なされて）ほかの人の変更を消してしまうので、画面は詳細を取り直す
 */
export function hasUnknownOptions(
	issue: {
		assigneeIds: string[];
		categoryIds: string[];
		milestoneId: string | null;
		customValues: CustomValues;
	},
	lists: {
		assignees: { id: string }[];
		categories: { id: string }[];
		milestones: { id: string }[];
		customFields: { id: string; type: CustomFieldType; items: { id: string }[] }[];
	}
): boolean {
	const has = (items: { id: string }[], id: string) => items.some((x) => x.id === id);
	const unknownCustom = Object.entries(issue.customValues).some(([fieldId, value]) => {
		const def = lists.customFields.find((f) => f.id === fieldId);
		if (!def) return true;
		if (!hasItems(def.type)) return false;
		return (Array.isArray(value) ? value : [String(value)]).some((id) => !has(def.items, id));
	});
	return (
		issue.assigneeIds.some((id) => !has(lists.assignees, id)) ||
		issue.categoryIds.some((id) => !has(lists.categories, id)) ||
		(issue.milestoneId !== null && !has(lists.milestones, issue.milestoneId)) ||
		unknownCustom
	);
}
