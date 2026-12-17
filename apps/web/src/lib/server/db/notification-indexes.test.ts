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
			'notification_project_idx',
			'notification_unread_idx'
		]);
		const [table] = await db.all<{ sql: string }>(
			sql.raw("select sql from sqlite_master where type = 'table' and name = 'notification'")
		);
		expect(table.sql).toContain('WITHOUT ROWID');
	});

	it('通知の外部キーは user_id・actor_id・project_id だけ（課題・コメントには付けない）', async () => {
		const db = await createTestDb();
		const fks = await db.all<{ from: string }>(
			sql.raw(`select "from" from pragma_foreign_key_list('notification')`)
		);
		expect(fks.map((f) => f.from).sort()).toEqual(['actor_id', 'project_id', 'user_id']);
	});

	it('未読の部分索引は (user_id, issue_id) で、read_at が null の行だけを持つ', async () => {
		const db = await createTestDb();
		const cols = await db.all<{ name: string }>(
			sql.raw("select name from pragma_index_info('notification_unread_idx') order by seqno")
		);
		expect(cols.map((c) => c.name)).toEqual(['user_id', 'issue_id']);
		const [idx] = await db.all<{ sql: string }>(
			sql.raw("select sql from sqlite_master where name = 'notification_unread_idx'")
		);
		expect(idx.sql).toMatch(/where "notification"\."read_at" is null$/i);
	});

	it('人の未読は INDEXED BY で未読の部分索引から引き、その人の通知すべては読まない', async () => {
		const from = 'notification indexed by notification_unread_idx';
		expect(
			await plan(
				`select 1 from ${from} where user_id = 'u' and read_at is null and issue_id in (select 'i') limit 1`
			)
		).toContain('notification_unread_idx (user_id=? AND issue_id=?)');
		const p = await plan(
			`update notification set read_at = 1 where (user_id, id) in (select user_id, id from ${from} where user_id = 'u' and read_at is null)`
		);
		expect(p).toContain('notification_unread_idx (user_id=?)');
		expect(p).toContain('PRIMARY KEY (user_id=? AND id=?)');
	});

	it('プロジェクトから外す・管理者から外すトリガーも、未読の部分索引から引く', async () => {
		const db = await createTestDb();
		const triggers = await db.all<{ name: string; sql: string }>(
			sql.raw(
				"select name, sql from sqlite_master where type = 'trigger' and name in ('unread_member_removed', 'unread_admin_demoted') order by name"
			)
		);
		expect(triggers.map((t) => t.name)).toEqual(['unread_admin_demoted', 'unread_member_removed']);
		for (const t of triggers) {
			expect(t.sql, t.name).toContain('INDEXED BY `notification_unread_idx`');
			// 通知の UPDATE は、未読の部分索引で引いた (user_id, id) の行だけを主キーで更新する
			expect(t.sql, t.name).not.toMatch(/UPDATE `notification`[^;]*\n\tWHERE `user_id` =/);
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
