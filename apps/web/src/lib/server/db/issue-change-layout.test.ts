// 変更履歴は id を主キーにしない普通の表。挿入で書くのは表と (issue_id, created_at, id) の索引の 2 行
// （本文の差分の行が大きいので WITHOUT ROWID にはしない。schema.ts の issueChange）
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestDb } from '../test-utils';

describe('変更履歴の表', () => {
	it('索引は (issue_id, created_at, id) の 1 つだけで、id の自動索引がない', async () => {
		const db = await createTestDb();
		const indexes = await db.all<{ name: string }>(
			sql.raw("select name from sqlite_master where type = 'index' and tbl_name = 'issue_change'")
		);
		expect(indexes.map((r) => r.name)).toEqual(['issue_change_issue_created_idx']);
		const [table] = await db.all<{ sql: string }>(
			sql.raw("select sql from sqlite_master where type = 'table' and name = 'issue_change'")
		);
		expect(table.sql).not.toContain('WITHOUT ROWID');
	});

	it('課題の新しい履歴は索引の順に読み、並べ替えない', async () => {
		const db = await createTestDb();
		const rows = await db.all<{ detail: string }>(
			sql.raw(
				"EXPLAIN QUERY PLAN select id from issue_change where issue_id = 'i' order by created_at desc, id desc limit 21"
			)
		);
		const p = rows.map((r) => r.detail).join('\n');
		expect(p).toContain('issue_change_issue_created_idx (issue_id=?)');
		expect(p).not.toContain('TEMP B-TREE');
	});
});
