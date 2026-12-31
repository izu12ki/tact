<script lang="ts">
	import { enhance, withPasswordKeys } from '#lib/forms.ts';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import PasswordInput from '#lib/components/PasswordInput.svelte';
	import PasswordSubmit from '#lib/components/PasswordSubmit.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<div class="card auth-card">
	<div class="auth-head">
		<h1>{m.auth_reset_title()}</h1>
		<p>{m.auth_reset_desc()}</p>
	</div>
	{#if !data.email}
		<div role="alert" class="alert alert-destructive" style="grid-template-columns: 1fr">
			<div>
				{m.auth_reset_link_invalid()}<a href="/forgot-password" class="underline">
					{m.auth_reset_link_retry()}
				</a>{m.auth_reset_link_invalid_end()}
			</div>
		</div>
	{:else}
		<form
			method="POST"
			{@attach enhance(withPasswordKeys({ email: data.email, fields: [{ name: 'password' }] }))}
			class="auth-form"
		>
			{#if form?.message}<FormAlert message={form.message} />{/if}
			<input type="hidden" name="token" value={data.token} />
			<!-- どのアカウントのパスワードかを見せる（パスワードマネージャーの保存先にもなる） -->
			<div class="field">
				<label class="label" for="email">{m.auth_email()}</label>
				<input
					class="input"
					id="email"
					type="email"
					autocomplete="username"
					readonly
					value={data.email}
				/>
			</div>
			<div class="field">
				<label class="label" for="password">{m.auth_password()}</label>
				<PasswordInput
					id="password"
					name="password"
					autocomplete="new-password"
					required
					minlength={10}
					maxlength={128}
				/>
			</div>
			<PasswordSubmit>{m.auth_reset_submit()}</PasswordSubmit>
		</form>
	{/if}
</div>
