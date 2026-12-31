<script lang="ts">
	import { enhance } from '#lib/forms.ts';
	import { CircleCheck } from '@lucide/svelte';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
</script>

<div class="card auth-card">
	<div class="auth-head">
		<h1>{m.auth_forgot_title()}</h1>
		<p>{m.auth_forgot_desc()}</p>
	</div>
	<div class="auth-form">
		{#if form?.sent}
			<div role="status" class="alert">
				<CircleCheck color="var(--c-green)" />
				<div>{m.auth_forgot_sent()}</div>
			</div>
		{:else}
			<form method="POST" {@attach enhance()} class="auth-form">
				{#if form?.message}<FormAlert message={form.message} />{/if}
				<div class="field">
					<label class="label" for="email">{m.auth_email()}</label>
					<input class="input" id="email" name="email" type="email" autocomplete="email" required />
				</div>
				<button type="submit" class="btn btn-primary">{m.auth_forgot_submit()}</button>
			</form>
		{/if}
		<a href="/login" class="link text-center">{m.auth_back_to_login()}</a>
	</div>
</div>
