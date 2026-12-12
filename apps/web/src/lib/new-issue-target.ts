/** 上のバーの「課題を追加」の行き先 */
export type NewIssueTarget<P> =
	{ kind: 'none' } | { kind: 'link'; href: string } | { kind: 'pick'; projects: P[] };

export const newIssueHref = (key: string) => `/projects/${key}/issues/new`;

/**
 * プロジェクトの中ならその起票画面へ、外なら参加プロジェクト（アーカイブ済みを除く）から選ぶ。
 * 起票できない人（閲覧者）、アーカイブ済みのプロジェクトの中、起票できるプロジェクトがないときは出さない。
 * その起票画面を開いているときも出さない（押しても同じ画面のまま）。子課題の追加の画面からは新規課題へ移れるよう出す
 */
export function newIssueTarget<P extends { key: string; archived: boolean }>(input: {
	canCreate: boolean;
	/** 開いているプロジェクト（プロジェクトの中の画面のとき） */
	current: { key: string; archivedAt: unknown } | undefined;
	projects: P[];
	url: { pathname: string; searchParams: { has(name: string): boolean } };
}): NewIssueTarget<P> {
	if (!input.canCreate) return { kind: 'none' };
	const { current, url } = input;
	if (current) {
		if (current.archivedAt) return { kind: 'none' };
		const href = newIssueHref(current.key);
		if (url.pathname === href && !url.searchParams.has('parent')) return { kind: 'none' };
		return { kind: 'link', href };
	}
	const projects = input.projects.filter((p) => !p.archived);
	if (projects.length === 0) return { kind: 'none' };
	// 1 つしかなければ選ばせない
	if (projects.length === 1) return { kind: 'link', href: newIssueHref(projects[0].key) };
	return { kind: 'pick', projects };
}
