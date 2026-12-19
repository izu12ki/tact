import { fail } from '@sveltejs/kit';
import { m } from '#lib/paraglide/messages.js';
import {
	clientBucket,
	consumeRateLimit,
	RESET_EMAIL_LIMIT,
	RESET_LIMIT
} from '#lib/server/ratelimit.ts';
import type { Actions } from './$types';

export const actions: Actions = {
	default: async ({ request, locals, getClientAddress }) => {
		const db = locals.base.db;
		const email = String((await request.formData()).get('email') ?? '')
			.trim()
			.toLowerCase();
		// IP 単位と宛先単位。宛先単位はアカウントの有無に関係なく数えるので、断っても有無は漏れない
		if (
			!(await consumeRateLimit(db, `app:reset:${clientBucket(getClientAddress())}`, RESET_LIMIT)) ||
			!(await consumeRateLimit(db, `app:reset-email:${email}`, RESET_EMAIL_LIMIT))
		) {
			return fail(429, { message: m.error_too_many_attempts() });
		}
		try {
			await locals.auth.api.requestPasswordReset({
				body: { email, redirectTo: `${locals.base.baseUrl}/reset-password` }
			});
		} catch (e) {
			console.error('requestPasswordReset failed', e);
		}
		// アカウントの有無を漏らさないため、結果は常に同じ
		return { sent: true };
	}
};
