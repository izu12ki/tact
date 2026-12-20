import { fail, redirect } from '@sveltejs/kit';
import { APIError } from 'better-auth/api';
import * as v from 'valibot';
import { m } from '#lib/paraglide/messages.js';
import { isLocale } from '#lib/paraglide/runtime.js';
import { setLocaleCookie } from '#lib/locale.ts';
import { recordLoginSuccess, reserveLoginAttempt } from '#lib/server/ratelimit.ts';
import { safeRedirect } from '#lib/server/redirect.ts';
import type { Role } from '#lib/server/authz.ts';
import { saveFirstLocale } from '#lib/server/services/profile.ts';
import { needsSetup } from '#lib/server/services/setup.ts';
import { isDisabledEmail } from '#lib/server/services/users.ts';
import { PasswordKeySchema } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

const invalid = () => m.auth_login_invalid();

export const load: PageServerLoad = async ({ locals }) => {
	if (locals.user) redirect(303, '/');
	if (await needsSetup(locals.base.db)) redirect(303, '/setup');
};

export const actions: Actions = {
	default: async ({ request, locals, url, cookies, getClientAddress }) => {
		const fd = await request.formData();
		const email = String(fd.get('email') ?? '')
			.trim()
			.toLowerCase();
		// ブラウザで作った鍵（withPasswordKeys）。画面の JS を通さない送信（プログラムからの POST など）では届かない
		const passwordKey = fd.get('passwordKey');
		if (!v.is(PasswordKeySchema, passwordKey)) {
			return fail(400, { message: m.error_no_password_key(), email });
		}

		const db = locals.base.db;
		const ip = getClientAddress();
		// 照合の前に失敗として数えておき、成功したら戻す（同時に送った試行も 1 回ずつ数える）
		if (!(await reserveLoginAttempt(db, ip, email))) {
			return fail(429, { message: m.error_too_many_attempts(), email });
		}
		if (await isDisabledEmail(db, email)) {
			return fail(400, { message: invalid(), email });
		}
		let signedIn;
		try {
			signedIn = await locals.auth.api.signInEmail({
				body: { email, password: passwordKey },
				headers: request.headers
			});
		} catch (e) {
			if (!(e instanceof APIError)) throw e;
			return fail(400, { message: invalid(), email });
		}
		await recordLoginSuccess(db, ip, email);
		// アカウントの表示言語を、このブラウザの Cookie に戻す（別のブラウザで変えたときや、初めてのブラウザ）。
		// アカウントにまだ無ければ、今の画面の言語（Cookie かブラウザの言語）を保存する
		const saved = signedIn.user.locale;
		if (isLocale(saved)) {
			if (saved !== locals.locale) setLocaleCookie(cookies, saved, url);
		} else {
			const u = signedIn.user;
			const actor = { id: u.id, name: u.name, email: u.email, role: u.role as Role };
			await saveFirstLocale(db, actor, locals.locale);
		}
		redirect(303, safeRedirect(url.searchParams.get('redirectTo')));
	}
};
