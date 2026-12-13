import { $insertGeneratedNodes } from '@lexical/clipboard';
import { $isCodeNode } from '@lexical/code-core';
import { $generateNodesFromDOM } from '@lexical/html';
import { $generateNodesFromMarkdownString } from '@lexical/mdast';
import { $findMatchingParent, mergeRegister } from '@lexical/utils';
import {
	$getSelection,
	$insertNodes,
	$isRangeSelection,
	COMMAND_PRIORITY_LOW,
	defineExtension,
	PASTE_COMMAND,
	TextNode
} from 'lexical';

/** 区切り行（`| --- | :-: |` など）を含む Markdown の表があるか */
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/m;

/**
 * 書式を表す HTML の要素。これを含まない HTML（VS Code などのエディタが付ける、色やフォントだけの HTML）は
 * 書式のない文字とみなし、一緒に入っている文字のほうを Markdown として読む
 */
const FORMATTED_HTML =
	/<(b|strong|i|em|u|s|del|strike|a|h[1-6]|ul|ol|li|table|pre|code|img|blockquote|hr)[\s/>]/i;

/** このエディタどうしのコピーに付くデータ。ノードのまま取り込めるので、Lexical に任せる */
const LEXICAL_MIME = 'application/x-lexical-editor';

/**
 * 表示した Markdown のコードブロック（`<pre><code class="language-sql">…\n</code></pre>`）を、取り込める形に直す。
 * そのままだと、最後の改行がコードブロックの空の行になり、言語の指定（Lexical は data-language を読む）がなくなる
 */
function normalizeCodeBlocks(dom: Document): void {
	for (const pre of dom.querySelectorAll('pre')) {
		const lang = pre
			.querySelector('code[class*="language-"]')
			?.className.match(/(?:^|\s)language-([\w+#.-]+)/)?.[1];
		if (lang && !pre.hasAttribute('data-language')) pre.setAttribute('data-language', lang);
		const walker = dom.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
		let last: Node | null = null;
		while (walker.nextNode()) last = walker.currentNode;
		if (last?.textContent?.endsWith('\n')) last.textContent = last.textContent.slice(0, -1);
	}
}

/** 貼り付ける場所がコードブロックの中か（中では Markdown として読まず、文字のまま入れる） */
function $inCodeBlock(): boolean {
	const selection = $getSelection();
	return (
		$isRangeSelection(selection) &&
		$findMatchingParent(selection.anchor.getNode(), $isCodeNode) !== null
	);
}

/**
 * 外から貼った文字の色・フォント・背景は使わない。
 * Markdown では表せず、style はこのエディタでは一切使わないので、常に空に戻す。
 * 外部の画像は ImageNode に importDOM がないため取り込まれない。
 * HTML の表は RawMarkdownNode の importDOM で Markdown の表として取り込む。
 * 書式のある HTML（Web ページ・Google ドキュメント・Word など）は HTML として取り込む。
 * それ以外の文字（ターミナル・AI の回答のコピー・VS Code など）は Markdown として読み、
 * 「**太字**」や「- 箇条書き」を書式にする（Markdown の表は、書式のある HTML と一緒でも表として読む）
 */
export const PasteCleanupExtension = defineExtension({
	name: 'project-manager/paste-cleanup',
	register: (editor) =>
		mergeRegister(
			editor.registerNodeTransform(TextNode, (node) => {
				if (node.getStyle() !== '') node.setStyle('');
			}),
			editor.registerCommand(
				PASTE_COMMAND,
				(e) => {
					const data = 'clipboardData' in e ? e.clipboardData : null;
					if (!data || data.files.length > 0) return false;
					if (Array.from(data.types).includes(LEXICAL_MIME)) return false;
					const html = data.getData('text/html');
					if (/<table[\s>]/i.test(html)) return false;
					const text = data.getData('text/plain');
					if (text === '') return false;
					// コマンドの処理は更新の中で呼ばれるので、そのまま選択を読み、ノードを入れられる
					if (FORMATTED_HTML.test(html) && !TABLE_DELIMITER.test(text)) {
						const selection = $getSelection();
						// コードブロックを含む HTML だけ、直してから取り込む（ほかは Lexical に任せる）
						if (!/<pre[\s>]/i.test(html) || !selection || $inCodeBlock()) return false;
						const dom = new DOMParser().parseFromString(html, 'text/html');
						normalizeCodeBlocks(dom);
						e.preventDefault();
						$insertGeneratedNodes(editor, $generateNodesFromDOM(editor, dom), selection);
						return true;
					}
					if ($inCodeBlock()) return false;
					e.preventDefault();
					$insertNodes($generateNodesFromMarkdownString(text));
					return true;
				},
				COMMAND_PRIORITY_LOW
			)
		)
});
