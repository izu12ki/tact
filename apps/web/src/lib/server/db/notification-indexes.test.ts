import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestDb } from '../test-utils';

async function plan(query: string): Promise<string> {
	const db = await createTestDb();
	const rows = await db.all<{ detail: string }>(sql.raw(`EXPLAIN QUERY PLAN ${query}`));
	return rows.map((r) => r.detail).join('\n');
}

describe('通知の索引', () => {
	it('通知の表は WITHOUT ROWID で、索引は未読とまとめ通知の部分索引の 2 つだけ', async () => {
		const db = await createTestDb();
		const rows = await db.all<{ name: string }>(
			sql.raw(
				"select name from sqlite_master where type = 'index' and tbl_name = 'notification' order by name"
			)
		);
		expect(rows.map((r) => r.name)).toEqual([
			'notification_issue_unread_idx',
			'notification_project_idx'
		]);
		const [table] = await db.all<{ sql: string }>(
			sql.raw("select sql from sqlite_master where type = 'table' and name = 'notification'")
		);
		expect(table.sql).toContain('WITHOUT ROWID');
	});

	it('課題の未読は +user_id で引き、未読の部分索引を使う（統計のない DB でも主キーを選ばない）', async () => {
		const queries = [
			"update notification set read_at = 1 where +user_id = 'u' and issue_id = 'i' and read_at is null",
			"select 1 from notification where +user_id = 'u' and issue_id in (select 'i') and read_at is null limit 1"
		];
		for (const q of queries) {
			expect(await plan(q)).toContain('notification_issue_unread_idx');
		}
	});

	it('人の未読をまとめて既読にする文は、その人の主キーの範囲を読む', async () => {
		const queries = [
			"update notification set read_at = 1 where user_id = 'u' and read_at is null",
			"update notification set read_at = 1 where user_id = 'u' and read_at is null and (project_id = 'p' or (select project_id from issue where id = notification.issue_id) = 'p')"
		];
		for (const q of queries) {
			expect(await plan(q)).toContain('PRIMARY KEY (user_id=?)');
		}
	});

	it('プロジェクトの削除で消す通知は部分索引で引く', async () => {
		expect(await plan("delete from notification where project_id = 'p'")).toContain(
			'notification_project_idx (project_id=?)'
		);
	});

	it('まとめ通知の部分索引は (project_id, created_at)', async () => {
		const db = await createTestDb();
		const cols = await db.all<{ name: string }>(
			sql.raw("select name from pragma_index_info('notification_project_idx') order by seqno")
		);
		expect(cols.map((c) => c.name)).toEqual(['project_id', 'created_at']);
	});

	it('通知の一覧は主キー (user_id, id) の順に読み、並べ替えない', async () => {
		const p = await plan(
			"select id from notification where user_id = 'u' order by id desc limit 50"
		);
		expect(p).toContain('PRIMARY KEY (user_id=?)');
		expect(p).not.toContain('TEMP B-TREE');
	});
});
