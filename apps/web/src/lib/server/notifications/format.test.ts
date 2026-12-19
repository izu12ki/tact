import { describe, expect, it } from 'vitest';
import { mentionToken } from '#lib/mentions.ts';
import { excerpt } from './format';

describe('excerpt', () => {
	it('Markdown 記号を除き、空白を詰める', () => {
		expect(excerpt('# 見出し\n\n- **太字** と `code`\n> 引用 [リンク](https://x)', 200)).toBe(
			'見出し 太字 と code 引用 リンク'
		);
	});
	it('文字参照（エディタが段落末の空白を &#x20; で書く）とエスケープは文字に戻す', () => {
		const id = '0192f0c1-0000-7000-8000-000000000001';
		expect(excerpt(`${mentionToken({ id, name: '田中 優' })}&#x20;\n\ntest`, 200)).toBe(
			'@田中 優 test'
		);
		expect(excerpt('a\\*b\\_c &amp; &#x41;&#66; &lt;x&gt; 行末\\\n次', 200)).toBe(
			'a*b_c & AB <x> 行末 次'
		);
		// 文字として書いた「&#x20;」（\& と書き出される）は、そのまま残す
		expect(excerpt('\\&#x20; と \\\\', 200)).toBe('&#x20; と \\');
	});

	it('コードの中の文字参照・エスケープは、書いたとおりに残す', () => {
		expect(excerpt('`&amp;` と ```a\\_b``` と\n```js\nx &#x20; \\*\n```\n後', 200)).toBe(
			'&amp; と a\\_b と x &#x20; \\* 後'
		);
	});

	it('画像は alt、メンションは @名前 にする', () => {
		const id = '0192f0c1-0000-7000-8000-000000000001';
		expect(excerpt(`![画面](/a.png) ${mentionToken({ id, name: '田中' })}`, 200)).toBe(
			'画面 @田中'
		);
	});
	it('リンク先の括弧（1 段まで）も含めてリンクを文字にする。文字に [ があるときは後ろの [ からをリンクとみなす', () => {
		expect(excerpt('[資料](https://x/(y)) と ![図](/a.png "題")', 200)).toBe('資料 と 図');
		expect(excerpt('[a[b](u)', 200)).toBe('[ab');
	});

	it('長いコメントは先頭だけを読む', () => {
		expect(excerpt('あ'.repeat(5000) + '[x](y)', 80)).toBe('あ'.repeat(80) + '…');
	});

	it('閉じていない [ や ]( が並んだコメントでも時間がかからない（通知の一覧 1 ページ分）', () => {
		const units = ['[', '[](', '![', '![](', '[a](', '([](', '[x]((', '@[', '`', '```\n'];
		const start = performance.now();
		for (const u of units) {
			const body = u.repeat(Math.ceil(20_000 / u.length)).slice(0, 20_000);
			for (let i = 0; i < 25; i++) excerpt(body, 80);
		}
		expect(performance.now() - start).toBeLessThan(100);
	});

	it('max 文字を超えたら切って … を付ける（サロゲートペアを壊さない）', () => {
		expect(excerpt('あいうえお', 3)).toBe('あいう…');
		expect(excerpt('😀😀😀', 2)).toBe('😀😀…');
		expect(excerpt('abc', 3)).toBe('abc');
	});
});
