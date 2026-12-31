import type { Auth } from '#lib/server/auth.ts';
import type { Actor } from '#lib/server/authz.ts';
import type { BaseContext } from '#lib/server/context.ts';
import type { Locale } from '#lib/paraglide/runtime.js';
import type { DndEvent } from 'svelte-dnd-action';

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

// svelte-dnd-action の型は use:dndzone のときだけイベントの属性を足すので、{@attach fromAction(dndzone, …)} で使う分をここで足す
declare module 'svelte/elements' {
	interface HTMLAttributes<T> {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 一覧の要素の型は、受け取る関数の側で決める
		onconsider?: (event: CustomEvent<DndEvent<any>> & { currentTarget: EventTarget & T }) => void;
		// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 同上
		onfinalize?: (event: CustomEvent<DndEvent<any>> & { currentTarget: EventTarget & T }) => void;
	}
}

export {};
