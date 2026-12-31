<script lang="ts">
	import { enhance } from '#lib/forms.ts';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<section class="grid w-full max-w-[960px] gap-6">
	<div class="grid gap-1">
		<h1 class="page-title">{m.team_title()}</h1>
		<p class="page-desc">{m.team_desc()}</p>
	</div>

	{#if form?.message}<FormAlert message={form.message} />{/if}

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.team_create()}</h2>
		</div>
		<form
			method="POST"
			action="?/create"
			{@attach enhance()}
			class="grid items-end gap-3"
			style="grid-template-columns: minmax(0, 1fr) auto"
		>
			<div class="field">
				<label class="label" for="team-name">{m.team_name()}</label>
				<input class="input" id="team-name" name="name" maxlength="50" required />
			</div>
			<button type="submit" class="btn btn-primary">{m.team_create()}</button>
		</form>
	</div>

	<div class="card">
		{#if data.teams.length === 0}
			<p class="card-desc">{m.team_empty()}</p>
		{:else}
			<ul class="list">
				{#each data.teams as t (t.id)}
					<li class="team">
						<a href={`/admin/teams/${t.id}`} class="font-medium">{t.name}</a>
						<span class="text-[0.8125rem] text-muted-foreground">
							{m.admin_member_count({ count: t.memberCount })}
						</span>
						<span class="text-[0.8125rem] text-muted-foreground">
							{m.team_project_count({ count: t.projectCount })}
						</span>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</section>

<style>
	.list {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.team {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		align-items: center;
		gap: 16px;
		padding: 10px 0;
		border-bottom: 1px solid var(--border);
	}
	.team a:hover {
		text-decoration: underline;
	}
</style>
