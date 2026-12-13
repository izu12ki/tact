import { mentionsToPlain } from './mentions';

/**
 * コメントの「引用」で入力欄に入れる Markdown。Markdown のまま各行に「> 」を付ける（リストやコードブロックも引用の中に残る）。
 * メンションは「@表示名」の文字にする（引用したコメントで、同じ人に通知し直さない）
 */
export function quoteComment(body: string): string {
	return mentionsToPlain(body.trim())
		.split('\n')
		.map((line) => (line ? `> ${line}` : '>'))
		.join('\n');
}
