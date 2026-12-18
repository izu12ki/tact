// 本文・コメント中の課題キー（PROJ-12）を、その課題へのリンクにする。Backlog と同じ書き方で参照できるようにするため。
import type { Nodes, Parents, PhrasingContent, Root } from 'mdast';

export interface IssueRefMdast {
	type: 'issueRef';
	key: string;
	number: number;
}

declare module 'mdast' {
	interface PhrasingContentMap {
		issueRef: IssueRefMdast;
	}
	interface RootContentMap {
		issueRef: IssueRefMdast;
	}
}

const SKIP = new Set(['code', 'inlineCode', 'link', 'linkReference', 'mention']);

/**
 * 前に英数字・_・- が付くもの（XPROJ-1、A-PROJ-1）と、後に英数字・_ が続くもの（PROJ-1a）は課題キーとみなさない。
 * 番号は課題ページの URL と同じく先頭ゼロなし、検索と同じく 9 桁まで
 */
const ISSUE_KEY = /(?<![A-Za-z0-9_-])([A-Z][A-Z0-9_]+)-([1-9]\d{0,8})(?![A-Za-z0-9_])/g;

function split(value: string, keys: ReadonlySet<string>): PhrasingContent[] | null {
	const out: PhrasingContent[] = [];
	let last = 0;
	for (const m of value.matchAll(ISSUE_KEY)) {
		if (!keys.has(m[1])) continue;
		if (m.index > last) out.push({ type: 'text', value: value.slice(last, m.index) });
		out.push({ type: 'issueRef', key: m[1], number: Number(m[2]) });
		last = m.index + m[0].length;
	}
	if (out.length === 0) return null;
	if (last < value.length) out.push({ type: 'text', value: value.slice(last) });
	return out;
}

/** text ノードの中の、keys のプロジェクトの課題キーを issueRef ノードに置き換える */
export function linkIssueKeys(tree: Root, keys: ReadonlySet<string>): void {
	if (keys.size === 0) return;
	const walk = (node: Nodes): void => {
		if (SKIP.has(node.type) || !('children' in node)) return;
		const children = (node as Parents).children as Nodes[];
		for (let i = 0; i < children.length; i++) {
			const child = children[i];
			if (child.type === 'text') {
				const replaced = split(child.value, keys);
				if (replaced) {
					children.splice(i, 1, ...replaced);
					i += replaced.length - 1;
				}
			} else {
				walk(child);
			}
		}
	};
	walk(tree);
}

/**
 * 課題キーのリンク先。/view は Backlog から取り込んだ課題の元のキーも探すので、取り込みで番号が変わった課題
 * （PROJ-12 が #57 になった、別のキーのプロジェクトに取り込んだ）を指す本文中のキーも、その課題を開く。
 * from は本文のある課題のプロジェクトのキー（そのプロジェクトに取り込んだ課題を先に探す。issue-lookup.ts）
 */
export const issueRefHref = (r: IssueRefMdast, from?: string) =>
	`/view/${r.key}-${r.number}${from ? `?from=${encodeURIComponent(from)}` : ''}`;
