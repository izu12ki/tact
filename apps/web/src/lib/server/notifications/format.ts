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

/** コードの外: 画像は alt、リンクは文字だけにし、強調などの記号を除いて、エスケープと文字参照を戻す */
function textOutsideCode(md: string): string {
	return unescapeMarkdown(
		md
			.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
			.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
			.replace(/(\*\*|__|~~|`)/g, '')
	);
}

/** コード: 囲みの ``` と ` だけを除き、中は書いたとおりに残す */
function codeText(code: string): string {
	return code.includes('\n')
		? code.replace(/^```[^\n]*\n?/, '').replace(/```$/, '')
		: code.replace(/^`+|`+$/g, '');
}

/** 通知・外部通知用に Markdown をプレーンな 1 行にして max 文字で切る */
export function excerpt(markdown: string, max: number): string {
	const plain = mentionsToPlain(markdown)
		.replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/gm, '')
		.split(CODE)
		.map((part, i) => (i % 2 ? codeText(part) : textOutsideCode(part)))
		.join('')
		.replace(/\s+/g, ' ')
		.trim();
	const chars = Array.from(plain);
	return chars.length > max ? chars.slice(0, max).join('') + '…' : plain;
}
