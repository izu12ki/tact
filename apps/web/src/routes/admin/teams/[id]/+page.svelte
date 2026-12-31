<script lang="ts">
	import { enhance } from '#lib/forms.ts';
	import AddUsersForm from '#lib/components/AddUsersForm.svelte';
	import ConfirmAction from '#lib/components/ConfirmAction.svelte';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import RolePill from '#lib/components/RolePill.svelte';
	import { colorFor } from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const deleteDescription = $derived(
		data.deleteLeaves.length > 0
			? m.team_delete_desc_leaves({
					name: data.team.name,
					leaves: data.deleteLeaves
						.map((l) => `${l.userName}: ${l.projects.join(m.admin_list_sep())}`)
						.join('\n')
				})
			: m.team_delete_desc({ name: data.team.name })
	);
</script>

<section class="grid w-full max-w-[960px] gap-6">
	<div class="head">
		<div class="grid gap-1">
			<h1 class="page-title">{data.team.name}</h1>
			<p class="page-desc">{m.team_detail_desc()}</p>
		</div>
		<ConfirmAction
			action="?/delete"
			title={m.team_delete_title()}
			description={deleteDescription}
			confirmLabel={m.admin_delete_confirm()}
			triggerClass="btn btn-outline"
		>
			{#snippet trigger()}{m.admin_delete()}{/snippet}
		</ConfirmAction>
	</div>

	{#if form?.message}<FormAlert message={form.message} />{/if}

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.team_rename()}</h2>
		</div>
		<form
			method="POST"
			action="?/rename"
			{@attach enhance()}
			class="grid items-end gap-3"
			style="grid-template-columns: minmax(0, 1fr) auto"
		>
			<div class="field">
				<label class="label" for="team-name">{m.team_name()}</label>
				<input
					class="input"
					id="team-name"
					name="name"
					value={data.team.name}
					maxlength="50"
					required
				/>
			</div>
			<button type="submit" class="btn btn-outline">{m.team_rename()}</button>
		</form>
	</div>

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.team_members_title({ count: data.members.length })}</h2>
		</div>
		<ul class="list">
			{#each data.members as member (member.id)}
				<li class={['member', { 'opacity-65': member.disabled }]}>
					<span class="avatar" style:--c={colorFor(member.name)}>{member.name[0]}</span>
					<div class="grid min-w-0" style="line-height: 1.3">
						<span class="font-medium">{member.name}</span>
						<span class="truncate text-[0.8125rem] text-muted-foreground">{member.email}</span>
					</div>
					<RolePill role={member.role} />
					{#if member.disabled}<span class="pill pill-muted">{m.admin_disabled()}</span>{/if}
					{#if member.leaves.length > 0}
						<ConfirmAction
							action="?/removeMember"
							fields={{ id: member.id }}
							title={m.team_remove_member_title()}
							description={m.team_remove_member_desc({
								name: member.name,
								projects: member.leaves.map((p) => p.name).join(m.admin_list_sep())
							})}
							confirmLabel={m.admin_remove()}
						>
							{#snippet trigger()}{m.admin_remove()}{/snippet}
						</ConfirmAction>
					{:else}
						<form
							method="POST"
							action="?/removeMember"
							{@attach enhance()}
							style="display: contents"
						>
							<input type="hidden" name="id" value={member.id} />
							<button type="submit" class="btn btn-outline btn-sm">{m.admin_remove()}</button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
		{#if data.candidates.length > 0}
			<AddUsersForm action="?/addMembers" candidates={data.candidates} />
		{/if}
	</div>

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.team_projects_title()}</h2>
			<p class="card-desc">{m.team_projects_desc()}</p>
		</div>
		{#if data.projects.length === 0}
			<p class="card-desc">{m.team_projects_empty()}</p>
		{:else}
			<ul class="list">
				{#each data.projects as p (p.key)}
					<li class="project">
						<a href={`/projects/${p.key}/settings`} class="font-medium hover:underline">
							{p.key}
						</a>
						<span class="min-w-0 truncate">{p.name}</span>
						{#if p.archived}<span class="text-[0.8125rem] text-muted-foreground">
								{m.admin_archived()}
							</span>{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</section>

<style>
	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}
	.list {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.member {
		display: grid;
		grid-template-columns: 32px minmax(0, 1fr) auto auto;
		align-items: center;
		gap: 12px;
		padding: 10px 0;
		border-bottom: 1px solid var(--border);
	}
	.project {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 0;
		border-bottom: 1px solid var(--border);
	}
</style>
