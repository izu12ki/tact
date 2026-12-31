<script lang="ts">
	import { enhance, withPasswordKeys } from '#lib/forms.ts';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import PasswordInput from '#lib/components/PasswordInput.svelte';
	import PasswordSubmit from '#lib/components/PasswordSubmit.svelte';
	import { roleLabel } from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	/** 招待されたプロジェクトの名前を並べたもの（日本語は「A」「B」、英語は "A", "B"。2 つ目からは区切りを含む文言） */
	const projects = $derived(
		data.invitation?.projectNames
			.map((name, i) =>
				i === 0 ? m.auth_invite_project({ name }) : m.auth_invite_project_next({ name })
			)
			.join('') ?? ''
	);
</script>

{#if !data.invitation}
	<div class="card auth-card">
		<div class="auth-head">
			<h1>{m.auth_invite_invalid_title()}</h1>
			<p>{m.auth_invite_invalid_desc()}</p>
		</div>
	</div>
{:else}
	<div class="card auth-card">
		<div class="auth-head">
			<h1>{m.auth_invite_title()}</h1>
			<p>
				{#if data.invitation.projectNames.length > 0}{m.auth_invite_desc_projects({
						projects,
						role: roleLabel(data.invitation.role)
					})}{:else}{m.auth_invite_desc({ role: roleLabel(data.invitation.role) })}{/if}
			</p>
		</div>
		<form
			method="POST"
			{@attach enhance(
				withPasswordKeys({
					email: data.invitation.email,
					fields: [{ name: 'password' }]
				})
			)}
			class="auth-form"
		>
			{#if form?.message}<FormAlert message={form.message} />{/if}
			<div class="field">
				<label class="label" for="email">{m.auth_email()}</label>
				<input class="input" id="email" type="email" readonly value={data.invitation.email} />
			</div>
			<div class="field">
				<label class="label" for="name">{m.auth_name()}</label>
				<input
					class="input"
					id="name"
					name="name"
					required
					maxlength={50}
					defaultValue={data.invitation.name ?? ''}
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
					aria-describedby="password-hint"
				/>
				<p class="hint" id="password-hint">{m.password_min_length()}</p>
			</div>
			<PasswordSubmit>{m.auth_invite_submit()}</PasswordSubmit>
		</form>
	</div>
{/if}
