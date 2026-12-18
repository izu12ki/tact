import * as v from 'valibot';
import { command } from '$app/server';
import { remoteContext, runCommand } from '#lib/server/remote-helpers.ts';
import { listUnknownAuthors, reassignUnknownAuthor } from '#lib/server/services/unknown-users.ts';

// 一覧も command にする。設定の画面を開くたびに課題を読まないよう、「探す」を押したときだけ読む
export const findUnknownAuthors = command(v.object({ key: v.string() }), ({ key }) =>
	runCommand(() => listUnknownAuthors(remoteContext(), key))
);

export const reassignUnknown = command(
	v.object({ key: v.string(), name: v.string(), userId: v.string() }),
	({ key, name, userId }) =>
		runCommand(() => reassignUnknownAuthor(remoteContext(), key, { name, userId }))
);
