import { describe, expect, it } from 'vitest';
import { quoteComment } from './comment-quote';

describe('quoteComment', () => {
	it('各行に「> 」を付け、空の行は「>」にする', () => {
		expect(quoteComment('a\n\n1. b\n2. c\n\n```sql\nx\n```')).toBe(
			'> a\n>\n> 1. b\n> 2. c\n>\n> ```sql\n> x\n> ```'
		);
	});

	it('メンションは文字にする（通知し直さない）', () => {
		const id = '0192f0c1-0000-7000-8000-000000000001';
		expect(quoteComment(`@[顧客 太郎](user:${id}) 確認お願いします`)).toBe(
			'> @顧客 太郎 確認お願いします'
		);
	});
});
