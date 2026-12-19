import type { Auth } from '#lib/server/auth.ts';
import type { Actor } from '#lib/server/authz.ts';
import type { BaseContext } from '#lib/server/context.ts';
import type { Locale } from '#lib/paraglide/runtime.js';

declare global {
	namespace App {
		interface Locals {
			auth: Auth;
			base: BaseContext;
			user: Actor | null;
			/** 表示言語（Cookie の locale）。サーバーの m.*() はこの言語で書く（hooks.server.ts） */
			locale: Locale;
		}
	}
}

export {};
