<script lang="ts">
	import { enhance, withPasswordKeys } from '#lib/forms.ts';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import PasswordInput from '#lib/components/PasswordInput.svelte';
	import PasswordSubmit from '#lib/components/PasswordSubmit.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
</script>

<div class="card auth-card">
	<div class="auth-head">
		<h1>{m.auth_setup_title()}</h1>
		<p>{m.auth_setup_desc()}</p>
	</div>
	<form
		method="POST"
		{@attach enhance(withPasswordKeys({ fields: [{ name: 'password' }] }))}
		class="auth-form"
	>
		{#if form?.message}<FormAlert message={form.message} />{/if}
		<div class="field">
			<label class="label" for="name">{m.auth_name()}</label>
			<input class="input" id="name" name="name" required maxlength={50} />
		</div>
		<div class="field">
			<label class="label" for="email">{m.auth_email()}</label>
			<input class="input" id="email" name="email" type="email" autocomplete="email" required />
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
				aria-describedby="password-hint"
			/>
			<p class="hint" id="password-hint">{m.password_min_length()}</p>
		</div>
		<PasswordSubmit>{m.auth_setup_submit()}</PasswordSubmit>
	</form>
</div>
