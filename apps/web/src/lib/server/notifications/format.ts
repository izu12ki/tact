import { mentionsToPlain } from '#lib/mentions.ts';

/** ``` で囲んだコード（閉じていなければ末尾まで）と、`…` のコード */
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]+`)/;
const NAMED: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' '
};

/**
 * Markdown のエスケープ（`\*`・行末の `\`）と文字参照（`&#x20;`・`&amp;` など）を文字に戻す。
 * 1 回で戻すので、文字として書いた「&#x20;」（`\&#x20;` と書き出される）は戻した後も「&#x20;」のまま
 */
function unescapeMarkdown(text: string): string {
	return text.replace(
		/\\([!-/:-@[-`{-~]|\n)|&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|(amp|lt|gt|quot|apos|nbsp));/g,
		(_, escaped: string, dec: string, hex: string, name: string) => {
			if (escaped) return escaped;
			if (name) return NAMED[name];
			const cp = dec ? Number(dec) : parseInt(hex, 16);
			const valid = cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff);
			return valid ? String.fromCodePoint(cp) : '�';
		}
	);
}

/**
 * 画像とリンク。キャプチャ 1 = alt・リンクの文字。リンク先は括弧を 1 段まで含められる（`[a](https://x/(y))`）。
 * 文字に [ ] を、リンク先に（1 段の括弧の外で）( を含めない形にして、閉じていない [ や ]( がいくつ並んでも、
 * 文字列を先頭から 1 回たどるだけで済むようにする（[ ごとに末尾まで探し直すと、2 万文字のコメント 1 件で数百 ms かかる）
 */
const IMAGE = /!\[([^[\]]*)\]\((?:[^()]|\([^()]*\))*\)/g;
const LINK = /\[([^[\]]*)\]\((?:[^()]|\([^()]*\))*\)/g;

/** コードの外: 画像は alt、リンクは文字だけにし、強調などの記号を除いて、エスケープと文字参照を戻す */
function textOutsideCode(md: string): string {
	return unescapeMarkdown(
		md
			.replace(IMAGE, '$1')
			.replace(LINK, '$1')
			.replace(/(\*\*|__|~~|`)/g, '')
	);
}

/** コード: 囲みの ``` と ` だけを除き、中は書いたとおりに残す */
function codeText(code: string): string {
	return code.includes('\n')
		? code.replace(/^```[^\n]*\n?/, '').replace(/```$/, '')
		: code.replace(/^`+|`+$/g, '');
}

/**
 * 抜き出しのもとにする Markdown の長さ（max の何倍か）。出すのは先頭の max 文字なので、長いコメント（2 万文字まで）の残りは読まない。
 * 通知の一覧は 1 ページで 25 件まで抜き出すので、どんなコメントでも 1 件の手間を小さく抑える（メンションの形は [ ごとに 100 文字まで先を見る）
 */
const SOURCE_PER_CHAR = 10;

/** 通知・外部通知用に Markdown をプレーンな 1 行にして max 文字で切る */
export function excerpt(markdown: string, max: number): string {
	const plain = mentionsToPlain(markdown.slice(0, max * SOURCE_PER_CHAR))
		.replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/gm, '')
		.split(CODE)
		.map((part, i) => (i % 2 ? codeText(part) : textOutsideCode(part)))
		.join('')
		.replace(/\s+/g, ' ')
		.trim();
	const chars = Array.from(plain);
	return chars.length > max ? chars.slice(0, max).join('') + '…' : plain;
}
