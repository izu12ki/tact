import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestDb } from '../test-utils';

/** 完全削除（services/purge.ts）などで行ごと消す親の表 */
const DELETED_PARENTS = ['issue', 'comment', 'project', 'category', 'issue_type', 'milestone'];

/**
 * 索引のない子の列を許すもの。プロジェクト 1 行を消すときに 1 回だけ子の表を読む（課題・コメントのように
 * 1 回で何百行も消す親ではない）
 */
const ALLOWED = new Set(['attachment.project_id']);

describe('外部キーの子の列の索引', () => {
	// SQLite は親の行を 1 行消すたびに、子の表をその列で探す。列が先頭の索引がないと子の表を全部読み、
	// 課題 500 件の削除で通知の表を 500 回読む（D1 の読み取りが無料プランの 1 日分を超える）
	it('消す親を指す外部キーの子の列には、その列が先頭の索引がある', async () => {
		const db = await createTestDb();
		const tables = await db.all<{ name: string }>(
			sql.raw(
				"select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '__drizzle%'"
			)
		);
		const missing: string[] = [];
		for (const { name } of tables) {
			const fks = await db.all<{ table: string; from: string }>(
				sql.raw(`select "table", "from" from pragma_foreign_key_list('${name}')`)
			);
			if (fks.length === 0) continue;
			const leads = new Set<string>();
			const indexes = await db.all<{ name: string }>(
				sql.raw(`select name from pragma_index_list('${name}')`)
			);
			for (const idx of indexes) {
				const [first] = await db.all<{ name: string }>(
					sql.raw(`select name from pragma_index_info('${idx.name}') order by seqno limit 1`)
				);
				if (first) leads.add(first.name);
			}
			const [pk] = await db.all<{ name: string }>(
				sql.raw(`select name from pragma_table_info('${name}') where pk = 1`)
			);
			if (pk) leads.add(pk.name);
			for (const fk of fks) {
				const col = `${name}.${fk.from}`;
				if (DELETED_PARENTS.includes(fk.table) && !leads.has(fk.from) && !ALLOWED.has(col))
					missing.push(col);
			}
		}
		expect(missing.sort()).toEqual([]);
	});
});
