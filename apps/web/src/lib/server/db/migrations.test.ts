// マイグレーションでの既存データの移し替えを確かめる
import { createClient, type Client } from '@libsql/client/node';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const DIR = fileURLToPath(new URL('../../../../drizzle', import.meta.url));

/** 名前が suffix で終わるマイグレーションより前をすべて流し、その SQL を返す */
async function applyBefore(client: Client, suffix: string): Promise<string> {
	const folders = readdirSync(DIR, { withFileTypes: true })
		.filter((d) => d.isDirectory())
		.map((d) => d.name)
		.sort();
	const target = folders.findIndex((name) => name.endsWith(suffix));
	if (target === -1) throw new Error(`migration *${suffix} not found`);
	const sqlOf = (name: string) => readFileSync(`${DIR}/${name}/migration.sql`, 'utf8');
	for (const name of folders.slice(0, target)) await client.executeMultiple(sqlOf(name));
	return sqlOf(folders[target]);
}

describe('migrations', () => {
	it('issue_category_ids: 既存の category_id を category_ids へ移す', async () => {
		const client = createClient({ url: ':memory:' });
		const sql = await applyBefore(client, '_issue_category_ids');
		await client.executeMultiple(`
			INSERT INTO user (id, name, email) VALUES ('u1', 'u1', 'u1@example.com');
			INSERT INTO project (id, key, name) VALUES ('p1', 'ACME', 'ACME');
			INSERT INTO category (id, project_id, name) VALUES ('c1', 'p1', 'C1');
			INSERT INTO issue (id, project_id, number, title, reporter_id, position, category_id)
				VALUES ('i1', 'p1', 1, 'a', 'u1', 'a0', 'c1'), ('i2', 'p1', 2, 'b', 'u1', 'a1', NULL);
		`);
		await client.executeMultiple(sql);
		const { rows } = await client.execute(
			'SELECT id, category_ids, category_id FROM issue ORDER BY id'
		);
		expect(rows.map((r) => ({ ...r }))).toEqual([
			{ id: 'i1', category_ids: '["c1"]', category_id: 'c1' },
			{ id: 'i2', category_ids: '[]', category_id: null }
		]);
	});

	it('issue_assignee: 既存の課題の担当者を、完了かどうかと一緒に移す', async () => {
		const client = createClient({ url: ':memory:' });
		const sql = await applyBefore(client, '_issue_assignee');
		await client.executeMultiple(`
			INSERT INTO user (id, name, email) VALUES ('u1', 'u1', 'u1@example.com');
			INSERT INTO project (id, key, name) VALUES ('p1', 'ACME', 'ACME');
			INSERT INTO issue (id, project_id, number, title, reporter_id, position, status, assignee_ids)
				VALUES ('i1', 'p1', 1, 'a', 'u1', 'a0', 'todo', '["u1","u2"]'),
					('i2', 'p1', 2, 'b', 'u1', 'a1', 'done', '["u2"]'),
					('i3', 'p1', 3, 'c', 'u1', 'a2', 'todo', '[]');
		`);
		await client.executeMultiple(sql);
		const { rows } = await client.execute(
			'SELECT user_id, issue_id, done FROM issue_assignee ORDER BY issue_id, user_id'
		);
		expect(rows.map((r) => ({ ...r }))).toEqual([
			{ user_id: 'u1', issue_id: 'i1', done: 0 },
			{ user_id: 'u2', issue_id: 'i1', done: 0 },
			{ user_id: 'u2', issue_id: 'i2', done: 1 }
		]);
	});

	it('project_issue_count: 既存の課題を、削除したものを除いてプロジェクト・ステータスごとに数える', async () => {
		const client = createClient({ url: ':memory:' });
		const sql = await applyBefore(client, '_project_issue_count');
		await client.executeMultiple(`
			INSERT INTO user (id, name, email) VALUES ('u1', 'u1', 'u1@example.com');
			INSERT INTO project (id, key, name) VALUES ('p1', 'ACME', 'ACME'), ('p2', 'BETA', 'BETA');
			INSERT INTO issue (id, project_id, number, title, reporter_id, position, status, deleted_at)
				VALUES ('i1', 'p1', 1, 'a', 'u1', 'a0', 'todo', NULL),
					('i2', 'p1', 2, 'b', 'u1', 'a1', 'todo', NULL),
					('i3', 'p1', 3, 'c', 'u1', 'a2', 'done', NULL),
					('i4', 'p1', 4, 'd', 'u1', 'a3', 'done', 1795706994347),
					('i5', 'p2', 1, 'e', 'u1', 'a0', 'todo', NULL);
		`);
		await client.executeMultiple(sql);
		const { rows } = await client.execute(
			'SELECT project_id, status, n FROM project_issue_count ORDER BY project_id, status'
		);
		expect(rows.map((r) => ({ ...r }))).toEqual([
			{ project_id: 'p1', status: 'done', n: 1 },
			{ project_id: 'p1', status: 'todo', n: 2 },
			{ project_id: 'p2', status: 'todo', n: 1 }
		]);
	});

	it('project_assignable: 既存のプロジェクトの候補を、有効な参加者と管理者で作る', async () => {
		const client = createClient({ url: ':memory:' });
		const sql = await applyBefore(client, '_project_assignable');
		await client.executeMultiple(`
			INSERT INTO user (id, name, email, role, disabled_at) VALUES
				('admin', 'admin', 'admin@example.com', 'admin', NULL),
				('both', 'both', 'both@example.com', 'admin', NULL),
				('m1', 'm1', 'm1@example.com', 'member', NULL),
				('off', 'off', 'off@example.com', 'member', 1795706994347),
				('offadmin', 'offadmin', 'offadmin@example.com', 'admin', 1795706994347);
			INSERT INTO project (id, key, name) VALUES ('p1', 'ACME', 'ACME'), ('p2', 'BETA', 'BETA');
			INSERT INTO project_member (project_id, user_id) VALUES ('p1', 'both'), ('p1', 'm1'), ('p1', 'off');
		`);
		await client.executeMultiple(sql);
		const { rows } = await client.execute(
			'SELECT project_id, users FROM project_assignable ORDER BY project_id'
		);
		const user = (id: string) => ({ id, name: id });
		expect(
			rows.map((r) => ({ project_id: r.project_id, users: JSON.parse(String(r.users)) }))
		).toEqual([
			{ project_id: 'p1', users: [user('admin'), user('both'), user('m1')] },
			{ project_id: 'p2', users: [user('admin'), user('both')] }
		]);
	});

	it('teams: 既存の参加は個人として追加した扱いになる', async () => {
		const client = createClient({ url: ':memory:' });
		const sql = await applyBefore(client, '_teams');
		await client.executeMultiple(`
			INSERT INTO user (id, name, email) VALUES ('u1', 'u1', 'u1@example.com');
			INSERT INTO project (id, key, name) VALUES ('p1', 'ACME', 'ACME');
			INSERT INTO project_member (project_id, user_id) VALUES ('p1', 'u1');
		`);
		await client.executeMultiple(sql);
		const { rows } = await client.execute('SELECT project_id, user_id, direct FROM project_member');
		expect(rows.map((r) => ({ ...r }))).toEqual([{ project_id: 'p1', user_id: 'u1', direct: 1 }]);
	});

	it('board_idx: issue_board_idx を (project_id, status, position, number, deleted_at) にする', async () => {
		const client = createClient({ url: ':memory:' });
		await client.executeMultiple(await applyBefore(client, '_board_idx'));
		const { rows } = await client.execute(
			`SELECT name FROM pragma_index_info('issue_board_idx') ORDER BY seqno`
		);
		expect(rows.map((r) => r.name)).toEqual([
			'project_id',
			'status',
			'position',
			'number',
			'deleted_at'
		]);
	});

	it('append_tables_layout: 通知と変更履歴を移し、uuidv7 でない ID（画面のまとめて操作の通知）を作成日時の順の形にする', async () => {
		const client = createClient({ url: ':memory:' });
		const sql = await applyBefore(client, '_append_tables_layout');
		const bulkId = 'f0123456-89ab-8cde-8f01-23456789abcd';
		const at = 1765500000000;
		// f を付ける前（2026-12-11 まで）の画面のまとめて操作の ID。先頭は SHA-256 のまま（版の桁は 8）
		const olderBulkId = '9a1b2c3d-4e5f-8a6b-8c7d-0123456789ab';
		const olderAt = 1764500000000;
		await client.executeMultiple(`
			INSERT INTO user (id, name, email) VALUES ('u1', 'u1', 'u1@example.com'), ('u2', 'u2', 'u2@example.com');
			INSERT INTO project (id, key, name) VALUES ('p1', 'ACME', 'ACME');
			INSERT INTO issue (id, project_id, number, title, reporter_id, position) VALUES ('i1', 'p1', 1, 'a', 'u1', 'a0');
			INSERT INTO notification (id, user_id, actor_id, issue_id, type, created_at)
				VALUES ('0199aaaa-0000-7000-8000-000000000001', 'u2', 'u1', 'i1', 'assigned', 10);
			INSERT INTO notification (id, user_id, actor_id, issue_id, type, read_at, created_at)
				VALUES ('0199aaaa-0000-7000-8000-000000000002', 'u2', 'u1', 'i1', 'commented', 20, 11);
			INSERT INTO notification (id, user_id, actor_id, project_id, type, count, read_at, created_at)
				VALUES ('${bulkId}', 'u2', 'u1', 'p1', 'bulk_updated', 3, 30, ${at});
			INSERT INTO notification (id, user_id, actor_id, project_id, type, count, read_at, created_at)
				VALUES ('${olderBulkId}', 'u2', 'u1', 'p1', 'bulk_assigned', 1, 40, ${olderAt});
			INSERT INTO issue_change (id, issue_id, actor_id, changes, created_at)
				VALUES ('c1', 'i1', 'u1', '[]', 5), ('c2', 'i1', 'u1', '[]', 6);
		`);
		await client.executeMultiple(sql);
		const h = at.toString(16).padStart(12, '0');
		const oh = olderAt.toString(16).padStart(12, '0');
		const { rows } = await client.execute(
			'SELECT id, user_id, type, count, read_at, created_at FROM notification ORDER BY id'
		);
		expect(rows.map((r) => ({ ...r }))).toEqual([
			{
				id: '0199aaaa-0000-7000-8000-000000000001',
				user_id: 'u2',
				type: 'assigned',
				count: null,
				read_at: null,
				created_at: 10
			},
			{
				id: '0199aaaa-0000-7000-8000-000000000002',
				user_id: 'u2',
				type: 'commented',
				count: null,
				read_at: 20,
				created_at: 11
			},
			{
				id: `${oh.slice(0, 8)}-${oh.slice(8)}-7${olderBulkId.slice(15)}`,
				user_id: 'u2',
				type: 'bulk_assigned',
				count: 1,
				read_at: 40,
				created_at: olderAt
			},
			{
				id: `${h.slice(0, 8)}-${h.slice(8)}-7${bulkId.slice(15)}`,
				user_id: 'u2',
				type: 'bulk_updated',
				count: 3,
				read_at: 30,
				created_at: at
			}
		]);
		const unread = await client.execute(
			"SELECT notifications FROM user_unread WHERE user_id = 'u2'"
		);
		expect(unread.rows[0].notifications).toBe(1);
		const changes = await client.execute(
			'SELECT id, issue_id, created_at FROM issue_change ORDER BY id'
		);
		expect(changes.rows.map((r) => ({ ...r }))).toEqual([
			{ id: 'c1', issue_id: 'i1', created_at: 5 },
			{ id: 'c2', issue_id: 'i1', created_at: 6 }
		]);
	});
});
