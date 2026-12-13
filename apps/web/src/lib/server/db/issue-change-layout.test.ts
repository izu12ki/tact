// 変更履歴は課題・作成日時の順に並んだ表（WITHOUT ROWID）。挿入で書くのは表の 1 行だけ（索引を持たない）
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestDb } from '../test-utils';

describe('変更履歴の表', () => {
	it('WITHOUT ROWID で、索引を持たない', async () => {
		const db = await createTestDb();
		const indexes = await db.all<{ name: string }>(
			sql.raw("select name from sqlite_master where type = 'index' and tbl_name = 'issue_change'")
		);
		expect(indexes).toEqual([]);
		const [table] = await db.all<{ sql: string }>(
			sql.raw("select sql from sqlite_master where type = 'table' and name = 'issue_change'")
		);
		expect(table.sql).toContain('WITHOUT ROWID');
	});

	it('課題の新しい履歴は主キーの順に読み、並べ替えない', async () => {
		const db = await createTestDb();
		const rows = await db.all<{ detail: string }>(
			sql.raw(
				"EXPLAIN QUERY PLAN select id from issue_change where issue_id = 'i' order by created_at desc, id desc limit 21"
			)
		);
		const p = rows.map((r) => r.detail).join('\n');
		expect(p).toContain('PRIMARY KEY (issue_id=?)');
		expect(p).not.toContain('TEMP B-TREE');
	});
});
