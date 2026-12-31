<script lang="ts">
	import type { SubmitFunction } from '$app/forms';
	import { enhance } from '#lib/forms.ts';
	import { LoaderCircle, Mail } from '@lucide/svelte';
	import ConfirmAction from '#lib/components/ConfirmAction.svelte';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import InviteLinkBox from '#lib/components/InviteLinkBox.svelte';
	import MultiSelect from '#lib/components/MultiSelect.svelte';
	import RolePill from '#lib/components/RolePill.svelte';
	import { formatDate, roleLabel, ROLES } from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { toast } from '#lib/toast.svelte.ts';
	import BacklogUserImport from './BacklogUserImport.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const roles = ROLES;

	// 招待はメールの送信を待ってから応答するので、送信中はボタンで作成中と知らせ、前の招待リンクは隠す
	let inviting = $state(false);
	const trackInvite: SubmitFunction = () => {
		inviting = true;
		return async ({ update }) => {
			try {
				await update();
			} finally {
				inviting = false;
			}
		};
	};

	// 変更確認中の行（select で選んだ値を保持する）
	let pendingChange = $state<{ id: string; name: string; role: (typeof roles)[number] } | null>(
		null
	);
	let roleDialog = $state<HTMLDialogElement>();
	let roleSelects: Record<string, HTMLSelectElement> = {};

	function requestRoleChange(u: { id: string; name: string }, select: HTMLSelectElement) {
		pendingChange = { id: u.id, name: u.name, role: select.value as (typeof roles)[number] };
		roleDialog?.showModal();
	}

	// キャンセル・確定のどちらでも閉じたら select を DB の値に戻す（確定後は再読込で新しい値になる）
	function resetRoleSelect() {
		if (!pendingChange) return;
		const { id } = pendingChange;
		const u = data.users.find((x) => x.id === id);
		const el = roleSelects[id];
		if (u && el) el.value = u.role;
		pendingChange = null;
	}
</script>

<section class="grid w-full max-w-[960px] gap-6">
	<div class="grid gap-1">
		<h1 class="page-title">{m.users_title()}</h1>
		<p class="page-desc">{m.users_desc()}</p>
	</div>

	{#if form?.message}<FormAlert message={form.message} />{/if}

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.users_invite_title()}</h2>
			<p class="card-desc">{m.users_invite_desc()}</p>
		</div>
		<form method="POST" action="?/invite" {@attach enhance(trackInvite)} class="grid gap-5">
			<div class="invite-grid">
				<div class="field">
					<label class="label" for="invite-email">{m.admin_email()}</label>
					<input class="input" id="invite-email" name="email" type="email" required />
				</div>
				<div class="field">
					<label class="label" for="invite-role">{m.admin_role()}</label>
					<select class="select" id="invite-role" name="role">
						{#each roles as value (value)}
							<option {value} selected={value === 'member'}>{roleLabel(value)}</option>
						{/each}
					</select>
				</div>
				<div class="grid content-start gap-3">
					<div class="field">
						<span class="label" id="invite-project-label">{m.users_invite_projects()}</span>
						<MultiSelect
							id="invite-project"
							name="projectIds"
							options={data.projects.map((p) => ({ value: p.id, label: p.name }))}
							aria-describedby="invite-project-hint"
						/>
						<p class="hint" id="invite-project-hint">{m.users_invite_projects_hint()}</p>
					</div>
					{#if data.teams.length > 0}
						<div class="field">
							<span class="label" id="invite-team-label">{m.users_invite_teams()}</span>
							<MultiSelect
								id="invite-team"
								name="teamIds"
								options={data.teams.map((t) => ({
									value: t.id,
									label:
										t.projectKeys.length > 0
											? m.admin_name_paren({
													name: t.name,
													detail: t.projectKeys.join(m.admin_list_sep())
												})
											: t.name
								}))}
								aria-describedby="invite-team-hint"
							/>
							<p class="hint" id="invite-team-hint">{m.users_invite_teams_hint()}</p>
						</div>
					{/if}
				</div>
			</div>
			<div>
				<button type="submit" class="btn btn-primary" disabled={inviting} aria-busy={inviting}>
					{#if inviting}
						<LoaderCircle size={16} class="motion-safe:animate-spin" />{m.admin_inviting()}
					{:else}
						{m.admin_invite()}
					{/if}
				</button>
			</div>
		</form>
		{#if form?.inviteUrl && !inviting}
			<InviteLinkBox url={form.inviteUrl} mailError={form.mailError} />
		{/if}
	</div>

	<BacklogUserImport />

	<div class="card" style="padding: 0; gap: 0; overflow: hidden">
		<div style="padding: 20px 24px 12px"><h2 class="card-title">{m.users_list()}</h2></div>
		<div class="overflow-x-auto">
			<div
				role="table"
				aria-label={m.users_list()}
				class="users"
				style="--cols: minmax(220px, 1.4fr) minmax(200px, 1.2fr) 118px 80px 96px"
			>
				<div role="row" class="grid-table-head">
					<span role="columnheader">{m.admin_name()}</span>
					<span role="columnheader">{m.users_email_col()}</span>
					<span role="columnheader">{m.admin_role()}</span>
					<span role="columnheader">{m.users_status_col()}</span>
					<span role="columnheader"><span class="sr-only">{m.admin_actions()}</span></span>
				</div>
				{#each data.users as u (u.id)}
					<div role="row" class={{ 'opacity-65': !!u.disabledAt }}>
						<span role="cell" class="truncate font-medium">{u.name}</span>
						<span role="cell" class="truncate text-[0.8125rem] text-muted-foreground">
							{u.email}
						</span>
						<span role="cell">
							{#if u.id === data.user?.id}
								<RolePill role={u.role} />
							{:else}
								<select
									class="select"
									aria-label={m.users_role_label({ name: u.name })}
									value={u.role}
									bind:this={roleSelects[u.id]}
									onchange={(e) => requestRoleChange(u, e.currentTarget)}
								>
									{#each roles as value (value)}
										<option {value}>{roleLabel(value)}</option>
									{/each}
								</select>
							{/if}
						</span>
						<span role="cell">
							{#if u.disabledAt}
								<span class="pill pill-muted">{m.admin_disabled()}</span>
							{:else}
								<span class="text-[0.8125rem] text-muted-foreground">{m.users_enabled()}</span>
							{/if}
						</span>
						<span role="cell" class="flex justify-end">
							{#if u.disabledAt}
								<form method="POST" action="?/enable" {@attach enhance()}>
									<input type="hidden" name="id" value={u.id} />
									<button type="submit" class="btn btn-outline btn-sm">{m.users_enable()}</button>
								</form>
							{:else if u.id !== data.user?.id}
								<ConfirmAction
									action="?/disable"
									fields={{ id: u.id }}
									title={m.users_disable_title()}
									description={m.users_disable_desc({ name: u.name })}
									confirmLabel={m.users_disable_confirm()}
									triggerClass="btn btn-danger btn-sm"
								>
									{#snippet trigger()}{m.users_disable()}{/snippet}
								</ConfirmAction>
							{/if}
						</span>
					</div>
				{/each}
			</div>
		</div>
	</div>

	<ConfirmAction
		bind:dialog={roleDialog}
		action="?/changeRole"
		fields={{ id: pendingChange?.id ?? '', role: pendingChange?.role ?? '' }}
		title={m.users_change_role_title()}
		description={pendingChange
			? m.users_change_role_desc({
					name: pendingChange.name,
					role: roleLabel(pendingChange.role)
				})
			: ''}
		confirmLabel={m.users_change_role_confirm()}
		onclose={resetRoleSelect}
		onresult={(r) => {
			if (r.type === 'success') toast.success(m.users_role_changed());
		}}
	/>

	<div class="card" style="gap: 12px; padding: 20px 24px">
		<h2 class="card-title">{m.admin_pending_invitations()}</h2>
		{#if data.invitations.length === 0}
			<p class="m-0 text-muted-foreground">{m.users_no_invitations()}</p>
		{:else}
			<div class="grid">
				{#each data.invitations as inv (inv.id)}
					<div class="invite">
						<Mail size={16} class="shrink-0 text-muted-foreground" />
						<span class="min-w-40 flex-1 truncate">{inv.email}</span>
						<RolePill role={inv.role} />
						{#if inv.projects.length > 0}<span class="text-[0.8125rem] text-muted-foreground">
								{inv.projects.map((p) => p.name).join(m.admin_list_sep())}
							</span>{/if}
						{#if inv.teams.length > 0}<span class="text-[0.8125rem] text-muted-foreground">
								{m.admin_via_teams({
									teams: inv.teams.map((t) => t.name).join(m.admin_list_sep())
								})}
							</span>{/if}
						{#if inv.expired}<span class="pill pill-urgent">{m.admin_expired()}</span>{/if}
						<span class="text-xs text-muted-foreground tabular-nums">
							{m.users_expires({ date: formatDate(inv.expiresAt) })}
						</span>
						<form method="POST" action="?/reissue" {@attach enhance()}>
							<input type="hidden" name="id" value={inv.id} />
							<button type="submit" class="btn btn-ghost btn-xs" title={m.admin_reissue_hint()}>
								{m.admin_reissue()}
							</button>
						</form>
						<ConfirmAction
							action="?/revoke"
							fields={{ id: inv.id }}
							title={m.admin_revoke_title()}
							description={m.admin_revoke_desc({ email: inv.email })}
							confirmLabel={m.admin_revoke_confirm()}
							triggerClass="btn btn-ghost btn-xs"
						>
							{#snippet trigger()}{m.admin_revoke()}{/snippet}
						</ConfirmAction>
					</div>
				{/each}
			</div>
		{/if}
	</div>
</section>

<style>
	.invite-grid {
		display: grid;
		gap: 12px;
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 720px) {
		.invite-grid {
			grid-template-columns: minmax(0, 1fr) 160px 260px;
		}
	}
	.users {
		min-width: 720px;
	}
	.users [role='row'] {
		display: grid;
		grid-template-columns: var(--cols);
		align-items: center;
		min-height: 56px;
		padding: 0 16px;
		border-top: 1px solid var(--border);
	}
	.users .grid-table-head {
		min-height: 40px;
	}
	.users [role='cell'],
	.users [role='columnheader'] {
		padding: 0 8px;
		min-width: 0;
	}
	.invite {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		padding: 10px 0;
		border-top: 1px solid var(--border);
	}
</style>
