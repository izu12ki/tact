import { fail, isActionFailure } from '@sveltejs/kit';
import { APIError } from 'better-auth/api';
import * as v from 'valibot';
import { appContext } from '#lib/server/context.ts';
import { authorize, can, canHeavy } from '#lib/server/authz.ts';
import { AppError, handleAction } from '#lib/server/errors.ts';
import {
	PASSWORD_CHANGE_FAILURE_LIMIT,
	passwordChangeLockedFor,
	recordPasswordChangeFailure,
	recordPasswordChangeSuccess
} from '#lib/server/ratelimit.ts';
import { createApiKey, listApiKeys, revokeApiKey } from '#lib/server/services/api-keys.ts';
import { getHeavyOpsPolicy } from '#lib/server/services/instance-settings.ts';
import { m } from '#lib/paraglide/messages.js';
import {
	disableSlack,
	enableSlack,
	getEmailNotificationStatus,
	getSlackStatus,
	setEmailNotifications
} from '#lib/server/services/integrations.ts';
import { removeAvatar, saveProfile, setAvatar } from '#lib/server/services/profile.ts';
import {
	formObject,
	NameSchema,
	parse,
	PasswordKeySchema,
	RomajiSchema
} from '#lib/server/validation.ts';
import { user } from '#lib/server/db/schema.ts';
import { eq } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const ctx = appContext(locals);
	const showApiKeys = can(ctx.actor, 'account:modify');
	const [slack, email, apiKeys, policy, [profile]] = await Promise.all([
		getSlackStatus(ctx),
		getEmailNotificationStatus(ctx),
		// API キーは閲覧者には欄ごと出さない（設定も読まない）。管理者が API を絞っていても、今あるキーの一覧と無効化は出す。
		// キーの一覧と設定は同じ往復で読む（どちらも ctx.readBatch）
		showApiKeys ? listApiKeys(ctx) : null,
		showApiKeys ? getHeavyOpsPolicy(ctx) : null,
		// ふりがなとアイコン写真（Cookie のセッションは数分古いことがあるので、変えた直後でも合うよう DB を読む）
		ctx
			.readBatch([
				ctx.db
					.select({ romaji: user.nameRomaji, image: user.image })
					.from(user)
					.where(eq(user.id, ctx.actor.id))
			])
			.then(([rows]) => rows)
	]);
	return {
		slack,
		email,
		romaji: profile?.romaji ?? null,
		image: profile?.image ?? null,
		// 閲覧者（公開デモの共用アカウントなど）は表示名・パスワード・通知を変えられない
		canModifyAccount: can(ctx.actor, 'account:modify'),
		apiKeys,
		canCreateApiKey: policy !== null && canHeavy(ctx.actor, 'api', policy)
	};
};

type FailData = { message: string; fields: Record<string, string[]> };

/** 現在のパスワードを間違え続けてパスワードの変更をロックしたときの文言。ms はロックが解けるまでの時間 */
const lockedMessage = (ms: number) =>
	m.error_password_change_locked({
		max: PASSWORD_CHANGE_FAILURE_LIMIT.max,
		minutes: Math.ceil(ms / 60_000)
	});

/** カード内にエラーを出すため、失敗結果にカードの印（slack: true など）を付ける */
async function cardAction<T, K extends 'slack' | 'apiKey'>(key: K, fn: () => Promise<T>) {
	const result = await handleAction(fn);
	if (!isActionFailure(result)) return result;
	const { message, fields } = result.data as unknown as FailData;
	return fail(result.status, { message, fields, [key]: true } as {
		message: string;
		fields: Record<string, string[]>;
	} & Record<K, true>);
}
const slackAction = <T>(fn: () => Promise<T>) => cardAction('slack', fn);
const apiKeyAction = <T>(fn: () => Promise<T>) => cardAction('apiKey', fn);

export const actions: Actions = {
	updateName: async ({ request, locals }) =>
		handleAction(async () => {
			const ctx = appContext(locals);
			authorize(ctx.actor, 'account:modify');
			const input = parse(
				v.object({ name: NameSchema, romaji: RomajiSchema }),
				formObject(await request.formData())
			);
			await saveProfile(ctx, input, async (name) => {
				await locals.auth.api.updateUser({ body: { name }, headers: request.headers });
			});
			return { nameSaved: true };
		}),
	setAvatar: async ({ request, locals }) => {
		const file = (await request.formData()).get('image');
		return handleAction(async () => {
			await setAvatar(appContext(locals), file, async (image) => {
				await locals.auth.api.updateUser({ body: { image }, headers: request.headers });
			});
			return { avatarSaved: true };
		});
	},
	removeAvatar: async ({ request, locals }) =>
		handleAction(async () => {
			await removeAvatar(appContext(locals), async (image) => {
				await locals.auth.api.updateUser({ body: { image }, headers: request.headers });
			});
			return { avatarRemoved: true };
		}),
	changePassword: async ({ request, locals }) => {
		const input = formObject(await request.formData());
		return handleAction(async () => {
			const { actor, db } = appContext(locals);
			authorize(actor, 'account:modify');
			// 閲覧者は値によらず 404 にするため、authorize の後で確かめる
			const data = parse(
				v.object({
					currentPasswordKey: PasswordKeySchema,
					newPasswordKey: PasswordKeySchema
				}),
				input
			);
			// ロック中は現在のパスワードを照合しない
			const lockedFor = await passwordChangeLockedFor(db, actor.id);
			if (lockedFor > 0) return fail(429, { message: lockedMessage(lockedFor), fields: {} });
			try {
				await locals.auth.api.changePassword({
					body: {
						currentPassword: data.currentPasswordKey,
						newPassword: data.newPasswordKey,
						revokeOtherSessions: true
					},
					headers: request.headers
				});
			} catch (e) {
				if (!(e instanceof APIError)) throw e;
				await recordPasswordChangeFailure(db, actor.id);
				// この間違いで上限に達したら、その場でロックしたことを伝える
				const nowLockedFor = await passwordChangeLockedFor(db, actor.id);
				if (nowLockedFor > 0)
					return fail(429, { message: lockedMessage(nowLockedFor), fields: {} });
				return fail(400, { message: m.error_current_password_wrong(), fields: {} });
			}
			await recordPasswordChangeSuccess(db, actor.id);
			return { passwordSaved: true };
		});
	},
	enableSlack: async ({ locals }) =>
		slackAction(async () => {
			await enableSlack(appContext(locals));
			return { slackEnabled: true };
		}),
	disableSlack: async ({ locals }) =>
		slackAction(async () => {
			await disableSlack(appContext(locals));
			return { slackDisabled: true };
		}),
	enableEmail: async ({ locals }) =>
		handleAction(async () => {
			await setEmailNotifications(appContext(locals), true);
			return { emailEnabled: true };
		}),
	disableEmail: async ({ locals }) =>
		handleAction(async () => {
			await setEmailNotifications(appContext(locals), false);
			return { emailDisabled: true };
		}),
	createApiKey: async ({ request, locals }) =>
		apiKeyAction(async () => {
			const ctx = appContext(locals);
			try {
				const { token } = await createApiKey(ctx, formObject(await request.formData()));
				return { apiKeyToken: token };
			} catch (e) {
				// 管理者が API を絞った後に、開いたままの画面から送られたとき。操作の共通の文言ではなく、API キーの文言を出す
				if (e instanceof AppError && e.code === 'restricted') {
					return fail(403, { message: m.account_api_restricted_note(), fields: {} });
				}
				throw e;
			}
		}),
	revokeApiKey: async ({ request, locals }) =>
		apiKeyAction(async () => {
			const { id } = parse(v.object({ id: v.string() }), formObject(await request.formData()));
			await revokeApiKey(appContext(locals), id);
			return { apiKeyRevoked: true };
		})
};
