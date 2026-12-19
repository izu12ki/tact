import { m } from '#lib/paraglide/messages.js';

/**
 * Cloudflare Email Sending は Workers の無料プランだと、Cloudflare アカウントで確認した宛先にしか送れない
 * （それ以外は E_RECIPIENT_PLAN_RESTRICTED で失敗する）。招待の画面やユーザーの取り込みの結果に出す
 */
export const mailPlanRestricted = (): string => m.error_mail_plan_restricted();
