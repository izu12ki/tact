import { count, eq } from 'drizzle-orm';
import * as v from 'valibot';
import { m } from '#lib/paraglide/messages.js';
import type { Locale } from '#lib/paraglide/runtime.js';
import type { BaseContext } from '../context';
import type { DB } from '../db';
import { user } from '../db/schema';
import { AppError } from '../errors';
import { EmailSchema, NameSchema, parse, PasswordKeySchema } from '../validation';
import { credentialUserInserts } from './credentials';

export async function needsSetup(db: DB): Promise<boolean> {
	const [row] = await db.select({ n: count() }).from(user);
	return row.n === 0;
}

const SetupInput = v.object({
	name: NameSchema,
	email: EmailSchema,
	passwordKey: PasswordKeySchema
});

/** 最初の管理者を作る。locale は初期セットアップの画面の言語（通知のメールなどの言語になる） */
export async function createFirstAdmin(
	base: BaseContext,
	input: unknown,
	locale?: Locale
): Promise<{ email: string }> {
	const data = parse(SetupInput, input);
	const passwordHash = await base.hashPassword(data.passwordKey);
	const done = new AppError('conflict', m.error_setup_done());
	if (!(await needsSetup(base.db))) throw done;
	const { id, statements } = credentialUserInserts(
		base.db,
		{ name: data.name, email: data.email, role: 'admin', passwordHash, locale: locale ?? null },
		{ onlyIfNoUsers: true }
	);
	await base.db.batch(statements);
	if ((await base.db.$count(user, eq(user.id, id))) === 0) throw done;
	return { email: data.email };
}
