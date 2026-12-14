// 課題の詳細の画面（IssueView）が、保存の後に取り直す課題（getIssueCore）を扱うための関数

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
 * 課題の値が、詳細の選択肢の一覧（開いたときのもの）にない担当者・カテゴリー・マイルストーンを指しているか。
 * 開いた後にほかの人が新しい選択肢を付けると起きる。そのままだと欄が「未設定」やチェックなしになり、
 * 次の保存で（変えたと見なされて）ほかの人の変更を消してしまうので、画面は詳細を取り直す
 */
export function hasUnknownOptions(
	issue: { assigneeIds: string[]; categoryIds: string[]; milestoneId: string | null },
	lists: {
		assignees: { id: string }[];
		categories: { id: string }[];
		milestones: { id: string }[];
	}
): boolean {
	const has = (items: { id: string }[], id: string) => items.some((x) => x.id === id);
	return (
		issue.assigneeIds.some((id) => !has(lists.assignees, id)) ||
		issue.categoryIds.some((id) => !has(lists.categories, id)) ||
		(issue.milestoneId !== null && !has(lists.milestones, issue.milestoneId))
	);
}
