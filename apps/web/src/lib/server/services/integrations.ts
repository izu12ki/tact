import { m } from '#lib/paraglide/messages.js';
import { and, eq } from 'drizzle-orm';
import { authorize } from '../authz';
import type { AppContext } from '../context';
import { user, userIntegration } from '../db/schema';
import { AppError } from '../errors';
import { channelConfig, providers } from '../notifications/channels';

const mine = (ctx: AppContext) =>
	and(eq(userIntegration.userId, ctx.actor.id), eq(userIntegration.provider, 'slack'));

export async function getSlackStatus(
	ctx: AppContext
): Promise<{ available: boolean; linked: boolean }> {
	const [row] = await ctx.db
		.select({ id: userIntegration.externalId })
		.from(userIntegration)
		.where(mine(ctx));
	return { available: channelConfig(ctx, 'slack') !== null, linked: !!row };
}

/** ログイン用メールアドレスで Slack のユーザーを探して保存し、確認 DM を送る */
export async function enableSlack(ctx: AppContext): Promise<void> {
	authorize(ctx.actor, 'account:modify');
	const cfg = channelConfig(ctx, 'slack');
	if (!cfg) throw new AppError('validation', m.error_slack_not_configured());
	const email = ctx.actor.email;
	const found = await providers.slack.lookup(cfg, email);
	if (!found.ok) {
		if (found.reason === 'not_found')
			throw new AppError('validation', m.error_slack_user_not_found({ email }));
		console.error(`[slack] lookup failed ${ctx.actor.id}: ${found.error}`);
		throw new AppError('validation', m.error_slack_config());
	}
	await ctx.db
		.insert(userIntegration)
		.values({ userId: ctx.actor.id, provider: 'slack', externalId: found.externalId })
		.onConflictDoUpdate({
			target: [userIntegration.userId, userIntegration.provider],
			set: { externalId: found.externalId }
		});
	const r = await providers.slack.sendWelcome(cfg, found.externalId);
	if (!r.ok) console.error(`[slack] welcome failed ${ctx.actor.id}: ${r.error}`);
}

export async function disableSlack(ctx: AppContext): Promise<void> {
	authorize(ctx.actor, 'account:modify');
	await ctx.db.delete(userIntegration).where(mine(ctx));
}

/**
 * メールの通知（担当者に設定されたとき・メンションされたとき）を受け取るか。
 * configured はメール送信サービスを設定しているか（未設定なら実際には届かない）
 */
export async function getEmailNotificationStatus(
	ctx: AppContext
): Promise<{ on: boolean; configured: boolean }> {
	const [row] = await ctx.db
		.select({ on: user.emailNotifications })
		.from(user)
		.where(eq(user.id, ctx.actor.id));
	return { on: row?.on ?? false, configured: ctx.mailConfigured };
}

export async function setEmailNotifications(ctx: AppContext, on: boolean): Promise<void> {
	authorize(ctx.actor, 'account:modify');
	await ctx.db.update(user).set({ emailNotifications: on }).where(eq(user.id, ctx.actor.id));
}
