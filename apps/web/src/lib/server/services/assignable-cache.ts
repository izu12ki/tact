/**
 * 画面が読む担当者の候補（無効化されていない参加者と管理者）。参加者を全員読む代わりに、トリガーが保つ
 * project_assignable の 1 行（db/schema.ts の projectAssignable）を読むので、D1 の読み取りが参加者の数によらない。
 * 担当者の検証・変更履歴の名前・通知の受け取り手など、書き込みの判断は元の表を読む（assignableUsersQuery・
 * assignableAmongQuery）。この行がもし古くなっても、画面の候補が古く見えるだけになる
 */
import { sql, type SQLWrapper } from 'drizzle-orm';
import type { DB } from '../db';
import { inList } from '../db/limits';
import { project, projectAssignable } from '../db/schema';
import { cachedByKey, type ProjectCond } from './project-access';
import { assignableUsersQuery } from './projects';

/** romaji はふりがな（アルファベット）、image はアイコン写真の ID（db/schema.ts の user） */
export type AssignableUser = {
	id: string;
	name: string;
	romaji: string | null;
	image: string | null;
};

/**
 * プロジェクトの候補の JSON（名前・ID の順。AssignableUser の配列）を 1 行で返す。readBatch に入れられる。
 * 行がないとき（トリガーの漏れなど）だけ、同じ文の中で元の表から作る（coalesce は前の値があれば後ろを評価しない）
 */
export function assignableCacheQuery(db: DB, of: ProjectCond) {
	const live = assignableUsersQuery(db, of);
	return db
		.select({
			users: sql<string>`coalesce(
				(select ${projectAssignable.users} from ${projectAssignable} where ${projectAssignable.projectId} = ${project.id}),
				(select json_group_array(json_object('id', c.id, 'name', c.name, 'romaji', c.romaji, 'image', c.image) order by c.name, c.id) from ${live} c)
			)`
		})
		.from(project)
		.where(of(project.id));
}

/** 組み立てを使い回す（db/cached-read.ts） */
export const assignableUsersRead = cachedByKey(assignableCacheQuery);

/**
 * 複数のプロジェクトの候補の行（プロジェクトごとに 1 行）。readBatch に入れられる。projectIds がなければすべてのプロジェクト。
 * 行がないプロジェクト（トリガーの漏れ）は返さない。その候補は名前を付ける側（issueNamer）がユーザーの表から引く
 */
export function assignableOfProjects(db: DB, projectIds?: SQLWrapper) {
	const q = db.select({ users: projectAssignable.users }).from(projectAssignable);
	return projectIds ? q.where(inList(projectAssignable.projectId, projectIds)) : q;
}

/** assignableOfProjects の行の候補をつなげる（同じ人は 1 回） */
export function mergeAssignable(rows: { users: string }[]): AssignableUser[] {
	const byId = new Map<string, AssignableUser>();
	for (const r of rows) for (const u of JSON.parse(r.users) as AssignableUser[]) byId.set(u.id, u);
	return [...byId.values()];
}

/** assignableCacheQuery の行を候補の配列にする。プロジェクトがなければ空 */
export function toAssignable(rows: { users: string }[]): AssignableUser[] {
	return rows[0] ? (JSON.parse(rows[0].users) as AssignableUser[]) : [];
}
