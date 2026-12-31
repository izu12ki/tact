<script lang="ts">
	import { enhance } from '#lib/forms.ts';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { PROJECT_KEY_INPUT_PATTERN, PROJECT_KEY_MAX, projectKeyRule } from '#lib/project-key.ts';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
</script>

<section class="grid w-full max-w-[640px] gap-6">
	<div class="grid gap-1">
		<h1 class="page-title">{m.admin_new_project_title()}</h1>
		<p class="page-desc">{m.admin_new_project_desc()}</p>
	</div>
	<form method="POST" {@attach enhance()} class="card">
		{#if form?.message}<FormAlert message={form.message} />{/if}
		<div class="field">
			<label class="label" for="name">{m.settings_project_name()}</label>
			<input class="input" id="name" name="name" required maxlength={100} />
		</div>
		<div class="field">
			<label class="label" for="key">{m.settings_key()}</label>
			<input
				class="input mono uppercase"
				style="max-width: 200px"
				id="key"
				name="key"
				required
				pattern={PROJECT_KEY_INPUT_PATTERN}
				minlength={2}
				maxlength={PROJECT_KEY_MAX}
				placeholder="WEB"
				aria-describedby="key-hint"
				aria-invalid={form?.fields?.key ? true : undefined}
			/>
			{#if form?.fields?.key}<p class="field-error">{form.fields.key[0]}</p>{/if}
			<p class="hint" id="key-hint">
				{m.admin_new_project_key_hint({ rule: projectKeyRule() })}
			</p>
		</div>
		<div class="flex justify-end gap-2">
			<a href="/" class="btn btn-outline">{m.admin_cancel()}</a>
			<button type="submit" class="btn btn-primary">{m.admin_create()}</button>
		</div>
	</form>
</section>
