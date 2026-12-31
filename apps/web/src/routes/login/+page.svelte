<script lang="ts">
	import { enhance, withPasswordKeys } from '#lib/forms.ts';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import PasswordInput from '#lib/components/PasswordInput.svelte';
	import PasswordSubmit from '#lib/components/PasswordSubmit.svelte';
	import { parseLocaleCookie } from '#lib/locale.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();

	/**
	 * ログインでアカウントの表示言語が Cookie に戻ったら（+page.server.ts）、ページごと読み込んで移る。
	 * 画面の文言は起動時の言語で描くので（hooks.client.ts）、画面の中の遷移では変わらない
	 */
	const submit = withPasswordKeys({ fields: [{ name: 'password' }] }, () => async (o) => {
		const saved = parseLocaleCookie(document.cookie);
		if (o.result.type === 'redirect' && saved && saved !== getLocale()) {
			location.href = o.result.location;
			return;
		}
		await o.update();
	});
</script>

<div class="card auth-card">
	<div class="auth-head">
		<h1>{m.auth_login_title()}</h1>
		<p>{m.auth_login_desc()}</p>
	</div>
	<form method="POST" {@attach enhance(submit)} class="auth-form">
		{#if form?.message}<FormAlert title={m.auth_login_failed()} message={form.message} />{/if}
		<div class="field">
			<label class="label" for="email">{m.auth_email()}</label>
			<input
				class="input"
				id="email"
				name="email"
				type="email"
				autocomplete="email"
				placeholder="you@example.com"
				required
				defaultValue={form?.email ?? ''}
			/>
		</div>
		<div class="field">
			<div class="flex items-center justify-between gap-2">
				<label class="label" for="password">{m.auth_password()}</label>
				<a href="/forgot-password" class="link text-[0.8125rem]">{m.auth_login_forgot()}</a>
			</div>
			<PasswordInput id="password" name="password" autocomplete="current-password" required />
		</div>
		<PasswordSubmit>{m.auth_login_submit()}</PasswordSubmit>
	</form>
</div>
