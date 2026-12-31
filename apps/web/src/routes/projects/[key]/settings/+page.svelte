<script lang="ts">
	import type { SubmitFunction } from '$app/forms';
	import { enhance } from '#lib/forms.ts';
	import { PROJECT_KEY_INPUT_PATTERN, PROJECT_KEY_MAX, projectKeyRule } from '#lib/project-key.ts';
	import {
		Archive,
		ArchiveRestore,
		ChevronDown,
		ChevronUp,
		CircleCheck,
		Flag,
		LoaderCircle,
		Mail,
		Pencil,
		RotateCcw,
		Tag,
		Trash2
	} from '@lucide/svelte';
	import { PROJECT_STATUS_MAX } from '#lib/board-limits.ts';
	import AddUsersForm from '#lib/components/AddUsersForm.svelte';
	import CheckListForm from '#lib/components/CheckListForm.svelte';
	import ColorPicker from '#lib/components/ColorPicker.svelte';
	import ConfirmAction from '#lib/components/ConfirmAction.svelte';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import InviteLinkBox from '#lib/components/InviteLinkBox.svelte';
	import ProjectIcon from '#lib/components/ProjectIcon.svelte';
	import RolePill from '#lib/components/RolePill.svelte';
	import {
		DEFAULT_ISSUE_TYPES,
		DEFAULT_STATUSES,
		FIXED_STATUSES,
		STATUS_LABEL,
		colorFor,
		colorVar,
		issueTypeLabel,
		roleLabel,
		statusLabel
	} from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { Locale } from '#lib/paraglide/runtime.js';
	import { leaversOfTeam, memberSources } from '#lib/teams.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import type { PageProps } from './$types';
	import BacklogIssueImport from './BacklogIssueImport.svelte';
	import CustomFieldSettings from './CustomFieldSettings.svelte';
	import UnknownAuthors from './UnknownAuthors.svelte';
	import WebhookSettings from './WebhookSettings.svelte';

	let { data, form }: PageProps = $props();

	/** 参加者ごとの出どころ（個人で追加したか・どのチーム経由か） */
	const sources = $derived(memberSources(data.members, data.memberTeams, data.projectTeams));

	function sourceLabel(s: { direct: boolean; teamNames: string[] } | undefined) {
		if (!s) return '';
		if (s.teamNames.length === 0) return s.direct ? m.settings_source_direct() : '';
		const teams = s.teamNames.join(m.admin_list_sep());
		return s.direct ? m.settings_source_direct_teams({ teams }) : m.admin_via_teams({ teams });
	}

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
	const writable = $derived(!data.project.archivedAt);
	// アイコン・色・キーの変更をその場でプレビューする
	let icon = $derived(data.project.icon ?? '');
	let color = $derived(data.project.color ?? '');
	let key = $derived(data.project.key);
	/** 選んだアイコン画像のプレビュー（object URL） */
	let iconPreview = $state<string | null>(null);

	function pickIcon(e: Event) {
		const file = (e.currentTarget as HTMLInputElement).files?.[0];
		if (iconPreview) URL.revokeObjectURL(iconPreview);
		iconPreview = file ? URL.createObjectURL(file) : null;
	}

	$effect(() => {
		if (form?.saved) toast.success(m.admin_saved());
	});
	$effect(() => {
		if (form && 'purged' in form) toast.success(m.settings_purged({ count: form.purged ?? 0 }));
	});

	/** マイルストーンの行の補足（「完了 · 2026/01/31 リリース」「日付なし」） */
	function milestoneMeta(ms: { completedAt: unknown; releaseDate: string | null }) {
		const when = ms.releaseDate
			? m.settings_milestone_release({ date: ms.releaseDate.replaceAll('-', '/') })
			: m.settings_milestone_no_date();
		return ms.completedAt ? m.settings_milestone_done({ when }) : when;
	}

	/** 編集フォームを保存できたら、開いていた details を閉じる */
	// 既定のステータス・種別の、言語ごとの名前（名前を変えていなければ見る人の言語で出ることの注記）
	const defaultStatusNames = (locale: Locale, sep: string) =>
		DEFAULT_STATUSES.map((key) => statusLabel({ key, name: STATUS_LABEL[key] }, locale)).join(sep);
	const defaultTypeNames = (locale: Locale, sep: string) =>
		DEFAULT_ISSUE_TYPES.map((t) => issueTypeLabel(t.name, locale)).join(sep);

	const closeOnSuccess: SubmitFunction =
		({ formElement }) =>
		async ({ result, update }) => {
			await update({ reset: false });
			if (result.type === 'success') formElement.closest('details')?.removeAttribute('open');
		};
</script>

<section class="grid w-full max-w-[800px] gap-6">
	{#if form?.message}<FormAlert message={form.message} />{/if}

	<form
		method="POST"
		action="?/update"
		class="card"
		{@attach enhance(
			() =>
				async ({ update }) =>
					update({ reset: false })
		)}
	>
		<div class="card-head">
			<h2 class="card-title">{m.settings_general_title()}</h2>
			<p class="card-desc">{m.settings_general_desc()}</p>
		</div>
		<div class="flex flex-wrap items-end gap-4">
			<ProjectIcon
				project={{
					key: key || '?',
					icon: icon || null,
					color: color || null,
					iconImageId: data.project.iconImageId
				}}
				size={40}
			/>
			<div class="field">
				<label class="label" for="project-icon">{m.settings_icon()}</label>
				<input
					class="input"
					style="width: 120px"
					id="project-icon"
					name="icon"
					maxlength={16}
					placeholder={key[0] ?? ''}
					aria-describedby="project-icon-hint"
					bind:value={icon}
				/>
			</div>
			<p class="hint pb-2" id="project-icon-hint">{m.settings_icon_hint()}</p>
		</div>
		<div class="field">
			<span class="label">{m.settings_color()}</span>
			<ColorPicker
				name="color"
				value={data.project.color ?? ''}
				allowAuto
				label={m.settings_color()}
				onchange={(v) => (color = v)}
			/>
		</div>
		<div class="field">
			<label class="label" for="project-key">{m.settings_key()}</label>
			<input
				class="input mono"
				style="width: 200px"
				id="project-key"
				name="key"
				required
				maxlength={PROJECT_KEY_MAX}
				pattern={PROJECT_KEY_INPUT_PATTERN}
				aria-describedby="project-key-hint"
				bind:value={key}
			/>
			<p class="hint" id="project-key-hint">
				{m.settings_key_hint({
					rule: projectKeyRule(),
					key: key.toUpperCase() || data.project.key
				})}
			</p>
		</div>
		<div class="field">
			<label class="label" for="project-name">{m.settings_project_name()}</label>
			<input
				class="input"
				id="project-name"
				name="name"
				required
				maxlength={100}
				value={data.project.name}
			/>
		</div>
		<div class="field">
			<label class="label" for="project-description">{m.settings_description()}</label>
			<textarea
				class="textarea"
				id="project-description"
				name="description"
				rows="3"
				value={data.project.description}></textarea>
		</div>
		<div><button type="submit" class="btn btn-primary">{m.admin_save()}</button></div>
	</form>

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.settings_icon_image_title()}</h2>
			<p class="card-desc">{m.settings_icon_image_desc()}</p>
		</div>
		<div class="flex flex-wrap items-end gap-4">
			<ProjectIcon project={data.project} src={iconPreview} size={64} />
			<form
				method="POST"
				action="?/setIconImage"
				enctype="multipart/form-data"
				class="flex flex-wrap items-end gap-2"
				{@attach enhance(() => async ({ result, update }) => {
					await update();
					if (result.type === 'success') {
						if (iconPreview) URL.revokeObjectURL(iconPreview);
						iconPreview = null;
					}
				})}
			>
				<div class="field">
					<label class="label" for="project-icon-image">{m.settings_icon_image_file()}</label>
					<input
						class="input"
						id="project-icon-image"
						name="image"
						type="file"
						accept="image/png,image/jpeg,image/gif,image/webp"
						required
						onchange={pickIcon}
					/>
				</div>
				<button type="submit" class="btn btn-primary">{m.settings_icon_image_set()}</button>
			</form>
			{#if data.project.iconImageId}
				<form method="POST" action="?/removeIconImage" {@attach enhance()}>
					<button type="submit" class="btn btn-outline">{m.settings_icon_image_remove()}</button>
				</form>
			{/if}
		</div>
	</div>

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.settings_members_title()}</h2>
			<p class="card-desc">{m.settings_members_desc({ count: data.members.length })}</p>
		</div>
		<div class="grid gap-2">
			<h3 class="section-title">{m.settings_teams_heading()}</h3>
			{#if data.projectTeams.length === 0}
				<p class="hint">{m.settings_teams_empty()}</p>
			{:else}
				<ul class="list">
					{#each data.projectTeams as t (t.id)}
						{const leavers = $derived(leaversOfTeam(t.id, data.members, data.memberTeams))}
						<li class="team">
							<span class="min-w-0 flex-1 truncate font-medium">{t.name}</span>
							<span class="text-[0.8125rem] text-muted-foreground tabular-nums">
								{m.admin_member_count({ count: t.memberCount })}
							</span>
							{#if leavers.length > 0}
								<ConfirmAction
									action="?/removeTeam"
									fields={{ id: t.id }}
									title={m.settings_remove_team_title()}
									description={m.settings_remove_team_desc({
										names: leavers.join(m.admin_list_sep())
									})}
									confirmLabel={m.admin_remove()}
								>
									{#snippet trigger()}{m.admin_remove()}{/snippet}
								</ConfirmAction>
							{:else}
								<!-- 外れる人がいない（個人でも追加されている・別のチームでも入っている）ので確認しない -->
								<form
									method="POST"
									action="?/removeTeam"
									{@attach enhance()}
									style="display: contents"
								>
									<input type="hidden" name="id" value={t.id} />
									<button type="submit" class="btn btn-outline btn-sm">{m.admin_remove()}</button>
								</form>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if data.teamCandidates.length > 0}
				<CheckListForm
					action="?/addTeams"
					legend={m.settings_add_teams_legend()}
					countLabel={(count) => m.admin_count_teams({ count })}
					items={data.teamCandidates}
					searchTexts={(t) => [t.name]}
					searchPlaceholder={m.settings_add_teams_search()}
				>
					{#snippet row(t)}
						<span class="min-w-0 flex-1 truncate font-medium">{t.name}</span>
					{/snippet}
				</CheckListForm>
			{:else if !data.hasTeams}
				<p class="hint">
					{m.settings_teams_create_before()}<a href="/admin/teams" class="underline">
						{m.settings_teams_create_link()}
					</a>{m.settings_teams_create_after()}
				</p>
			{/if}
		</div>

		<div class="grid gap-2">
			<h3 class="section-title">{m.settings_users_heading()}</h3>
			<ul class="list">
				{#each data.members as member (member.id)}
					{const source = $derived(sources.get(member.id))}
					{const teamNames = $derived(source?.teamNames.join(m.admin_list_sep()) ?? '')}
					<li class="member">
						<span class="avatar" style:--c={colorFor(member.name)}>{member.name[0]}</span>
						<div class="grid min-w-0" style="line-height: 1.3">
							<span class="font-medium">{member.name}</span>
							<span class="truncate text-[0.8125rem] text-muted-foreground">{member.email}</span>
						</div>
						<span class="source text-[0.8125rem] text-muted-foreground">{sourceLabel(source)}</span>
						<RolePill role={member.role} />
						{#if source && !source.direct && source.teamNames.length > 0}
							<button
								type="button"
								class="btn btn-outline btn-sm"
								disabled
								title={m.settings_remove_via_team_title({ teams: teamNames })}
							>
								{m.admin_remove()}
							</button>
						{:else if source && source.teamNames.length > 0}
							<ConfirmAction
								action="?/removeMember"
								fields={{ id: member.id }}
								title={m.settings_remove_direct_title()}
								description={m.settings_remove_direct_desc({ name: member.name, teams: teamNames })}
								confirmLabel={m.admin_remove()}
							>
								{#snippet trigger()}{m.admin_remove()}{/snippet}
							</ConfirmAction>
						{:else}
							<ConfirmAction
								action="?/removeMember"
								fields={{ id: member.id }}
								title={m.settings_remove_member_title()}
								description={m.settings_remove_member_desc({ name: member.name })}
								confirmLabel={m.admin_remove()}
							>
								{#snippet trigger()}{m.admin_remove()}{/snippet}
							</ConfirmAction>
						{/if}
					</li>
				{/each}
			</ul>
			{#if data.candidates.length > 0}
				<AddUsersForm action="?/addMembers" candidates={data.candidates} />
			{/if}
		</div>
	</div>

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.settings_guests_title()}</h2>
			<p class="card-desc">{m.settings_guests_desc()}</p>
		</div>
		<form
			method="POST"
			action="?/inviteGuest"
			{@attach enhance(trackInvite)}
			class="grid items-end gap-3"
			style="grid-template-columns: minmax(0, 1fr) auto auto"
		>
			<div class="field">
				<label class="label" for="guest-email">{m.admin_email()}</label>
				<input class="input" id="guest-email" name="email" type="email" required />
			</div>
			<div class="field">
				<label class="label" for="guest-role">{m.admin_role()}</label>
				<select class="select" id="guest-role" name="role">
					<option value="viewer">{roleLabel('viewer')}</option>
					<option value="guest" selected>{roleLabel('guest')}</option>
				</select>
			</div>
			<button type="submit" class="btn btn-outline" disabled={inviting} aria-busy={inviting}>
				{#if inviting}
					<LoaderCircle size={16} class="motion-safe:animate-spin" />{m.admin_inviting()}
				{:else}
					{m.admin_invite()}
				{/if}
			</button>
		</form>
		{#if form?.inviteUrl && !inviting}
			<InviteLinkBox url={form.inviteUrl} mailError={form.mailError} />
		{/if}
		{#if data.invitations.length > 0}
			<div class="grid">
				<div class="pb-1 text-[0.8125rem] font-medium text-muted-foreground">
					{m.admin_pending_invitations()}
				</div>
				{#each data.invitations as inv (inv.id)}
					{const teamNames = $derived(
						inv.teams
							.filter((t) => data.projectTeams.some((pt) => pt.id === t.id))
							.map((t) => t.name)
					)}
					<div class="invite">
						<Mail size={16} class="shrink-0 text-muted-foreground" />
						<span class="min-w-40 flex-1 truncate">{inv.email}</span>
						{#if teamNames.length > 0}<span class="text-[0.8125rem] text-muted-foreground">
								{m.admin_via_teams({ teams: teamNames.join(m.admin_list_sep()) })}
							</span>{/if}
						{#if inv.expired}<span class="pill pill-urgent">{m.admin_expired()}</span>{/if}
						<form method="POST" action="?/reissue" {@attach enhance()}>
							<input type="hidden" name="id" value={inv.id} />
							<button type="submit" class="btn btn-ghost btn-xs" title={m.settings_reissue_title()}>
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
				<p class="hint pt-2">{m.admin_reissue_hint()}</p>
			</div>
		{/if}
	</div>

	{#snippet moveButtons(action: string, id: string, i: number, total: number, name: string)}
		<form method="POST" {action} {@attach enhance()} class="row-meta flex">
			<input type="hidden" name="id" value={id} />
			<button
				type="submit"
				name="dir"
				value="up"
				class="icon-btn"
				disabled={i === 0}
				aria-label={m.admin_move_up_label({ name })}
				title={m.admin_move_up()}
			>
				<ChevronUp />
			</button>
			<button
				type="submit"
				name="dir"
				value="down"
				class="icon-btn"
				disabled={i === total - 1}
				aria-label={m.admin_move_down_label({ name })}
				title={m.admin_move_down()}
			>
				<ChevronDown />
			</button>
		</form>
	{/snippet}

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.settings_issue_types_title()}</h2>
			<p class="card-desc">{m.settings_issue_types_desc()}</p>
			<p class="card-desc">
				{m.settings_issue_types_default_note({
					ja: defaultTypeNames('ja', '・'),
					en: defaultTypeNames('en', ' / ')
				})}
			</p>
		</div>
		{#if data.issueTypes.length > 0}
			<ul class="list">
				{#each data.issueTypes as t, i (t.id)}
					{const name = $derived(issueTypeLabel(t.name))}
					<li class="option-row">
						<span class="dot row-icon" style:--c={colorVar(t.color)}></span>
						{#if writable}
							<details class="edit">
								<summary>
									<span class="truncate">{name}</span>
									<Pencil size={14} class="shrink-0 text-muted-foreground" />
									<span class="sr-only">{m.admin_edit_suffix()}</span>
								</summary>
								<form
									method="POST"
									action="?/updateIssueType"
									{@attach enhance(closeOnSuccess)}
									class="edit-form"
								>
									<input type="hidden" name="id" value={t.id} />
									<div class="grid gap-2" style="grid-template-columns: minmax(0, 1fr) auto">
										<input
											class="input"
											name="name"
											aria-label={m.settings_name_label({ name })}
											required
											maxlength={50}
											value={name}
										/>
										<button type="submit" class="btn btn-outline">{m.admin_save()}</button>
									</div>
									<ColorPicker
										name="color"
										value={t.color}
										label={m.settings_color_label({ name })}
									/>
									<div class="field">
										<label class="label" for={`issue-type-template-${t.id}`}>
											{m.settings_template()}
										</label>
										<textarea
											class="textarea"
											id={`issue-type-template-${t.id}`}
											name="template"
											rows="6"
											maxlength={50000}
											placeholder={m.settings_template_placeholder()}
											value={t.template}></textarea>
										<p class="hint">{m.settings_template_hint()}</p>
									</div>
								</form>
							</details>
							{@render moveButtons('?/moveIssueType', t.id, i, data.issueTypes.length, name)}
							<ConfirmAction
								action="?/deleteIssueType"
								fields={{ id: t.id }}
								title={m.settings_delete_issue_type_title()}
								description={m.settings_delete_issue_type_desc({ name })}
								confirmLabel={m.admin_delete_confirm()}
								triggerClass="btn btn-ghost btn-xs"
							>
								{#snippet trigger()}{m.admin_delete()}{/snippet}
							</ConfirmAction>
						{:else}
							<span class="min-w-0 flex-1 truncate">{name}</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		{#if writable}
			<form method="POST" action="?/addIssueType" {@attach enhance()} class="grid gap-3">
				<div class="grid items-end gap-3" style="grid-template-columns: minmax(0, 1fr) auto">
					<div class="field">
						<label class="label" for="issue-type-name">{m.settings_issue_type_name()}</label>
						<input
							class="input"
							id="issue-type-name"
							name="name"
							required
							maxlength={50}
							placeholder={m.settings_issue_type_placeholder()}
						/>
					</div>
					<button type="submit" class="btn btn-outline">{m.admin_add()}</button>
				</div>
				<ColorPicker name="color" label={m.settings_new_issue_type_color()} />
			</form>
		{/if}
	</div>

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.settings_statuses_title()}</h2>
			<p class="card-desc">{m.settings_statuses_desc()}</p>
			<p class="card-desc">
				{m.settings_statuses_default_note({
					ja: defaultStatusNames('ja', '・'),
					en: defaultStatusNames('en', ' / ')
				})}
			</p>
		</div>
		<ul class="list">
			{#each data.statuses as st, i (st.key)}
				{const name = $derived(statusLabel(st))}
				<li class="option-row">
					<span class="dot row-icon" style:--c={colorVar(st.color)}></span>
					{#if writable}
						<details class="edit">
							<summary>
								<span class="truncate">{name}</span>
								<Pencil size={14} class="shrink-0 text-muted-foreground" />
								<span class="sr-only">{m.admin_edit_suffix()}</span>
							</summary>
							<form
								method="POST"
								action="?/updateStatus"
								{@attach enhance(closeOnSuccess)}
								class="edit-form"
							>
								<input type="hidden" name="id" value={st.key} />
								<div class="grid gap-2" style="grid-template-columns: minmax(0, 1fr) auto">
									<input
										class="input"
										name="name"
										aria-label={m.settings_name_label({ name })}
										required
										maxlength={50}
										value={name}
									/>
									<button type="submit" class="btn btn-outline">{m.admin_save()}</button>
								</div>
								<ColorPicker
									name="color"
									value={st.color}
									label={m.settings_color_label({ name })}
								/>
							</form>
						</details>
						{@render moveButtons('?/moveStatus', st.key, i, data.statuses.length, name)}
						{#if FIXED_STATUSES.includes(st.key)}
							<span class="row-meta w-[52px] text-center text-xs text-muted-foreground">
								{m.settings_default()}
							</span>
						{:else}
							<ConfirmAction
								action="?/deleteStatus"
								fields={{ id: st.key }}
								title={m.settings_delete_status_title()}
								description={m.settings_delete_status_desc({ name })}
								confirmLabel={m.admin_delete_confirm()}
								triggerClass="btn btn-ghost btn-xs"
							>
								{#snippet trigger()}{m.admin_delete()}{/snippet}
							</ConfirmAction>
						{/if}
					{:else}
						<span class="min-w-0 flex-1 truncate">{name}</span>
					{/if}
				</li>
			{/each}
		</ul>
		{#if writable && data.statuses.length >= PROJECT_STATUS_MAX}
			<p class="hint">{m.settings_status_max({ max: PROJECT_STATUS_MAX })}</p>
		{:else if writable}
			<form method="POST" action="?/addStatus" {@attach enhance()} class="grid gap-3">
				<div class="grid items-end gap-3" style="grid-template-columns: minmax(0, 1fr) auto">
					<div class="field">
						<label class="label" for="status-name">{m.settings_status_name()}</label>
						<input
							class="input"
							id="status-name"
							name="name"
							required
							maxlength={50}
							placeholder={m.settings_status_placeholder()}
						/>
					</div>
					<button type="submit" class="btn btn-outline">{m.admin_add()}</button>
				</div>
				<ColorPicker name="color" label={m.settings_new_status_color()} />
			</form>
		{/if}
	</div>

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.settings_categories_title()}</h2>
			<p class="card-desc">{m.settings_categories_desc()}</p>
		</div>
		{#if data.categories.length > 0}
			<ul class="list">
				{#each data.categories as c (c.id)}
					<li class="option-row">
						<Tag size={16} class="row-icon shrink-0 text-muted-foreground" />
						{#if writable}
							<details class="edit">
								<summary>
									<span class="truncate">{c.name}</span>
									<Pencil size={14} class="shrink-0 text-muted-foreground" />
									<span class="sr-only">{m.admin_edit_suffix()}</span>
								</summary>
								<form
									method="POST"
									action="?/updateCategory"
									{@attach enhance(closeOnSuccess)}
									class="edit-form"
									style="grid-template-columns: minmax(0, 1fr) auto"
								>
									<input type="hidden" name="id" value={c.id} />
									<input
										class="input"
										name="name"
										aria-label={m.settings_name_label({ name: c.name })}
										required
										maxlength={50}
										value={c.name}
									/>
									<button type="submit" class="btn btn-outline">{m.admin_save()}</button>
								</form>
							</details>
						{:else}
							<span class="min-w-0 flex-1 truncate">{c.name}</span>
						{/if}
						{#if writable}
							<ConfirmAction
								action="?/deleteCategory"
								fields={{ id: c.id }}
								title={m.settings_delete_category_title()}
								description={m.settings_delete_category_desc({ name: c.name })}
								confirmLabel={m.admin_delete_confirm()}
								triggerClass="btn btn-ghost btn-xs"
							>
								{#snippet trigger()}{m.admin_delete()}{/snippet}
							</ConfirmAction>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		{#if writable}
			<form
				method="POST"
				action="?/addCategory"
				{@attach enhance()}
				class="grid items-end gap-3"
				style="grid-template-columns: minmax(0, 1fr) auto"
			>
				<div class="field">
					<label class="label" for="category-name">{m.settings_category_name()}</label>
					<input
						class="input"
						id="category-name"
						name="name"
						required
						maxlength={50}
						placeholder={m.settings_category_placeholder()}
					/>
				</div>
				<button type="submit" class="btn btn-outline">{m.admin_add()}</button>
			</form>
		{/if}
	</div>

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.settings_milestones_title()}</h2>
			<p class="card-desc">{m.settings_milestones_desc()}</p>
		</div>
		{#if data.milestones.length > 0}
			<ul class="list">
				{#each data.milestones as ms (ms.id)}
					<li class="option-row">
						{#if ms.completedAt}
							<CircleCheck size={16} class="row-icon shrink-0" style="color: var(--c-green)" />
						{:else}
							<Flag size={16} class="row-icon shrink-0 text-muted-foreground" />
						{/if}
						{#if writable}
							<details class="edit">
								<summary>
									<span class={['truncate', { 'text-muted-foreground': ms.completedAt }]}>
										{ms.name}
									</span>
									<Pencil size={14} class="shrink-0 text-muted-foreground" />
									<span class="sr-only">{m.admin_edit_suffix()}</span>
								</summary>
								<form
									method="POST"
									action="?/updateMilestone"
									{@attach enhance(closeOnSuccess)}
									class="edit-form"
									style="grid-template-columns: minmax(0, 1fr) 160px auto"
								>
									<input type="hidden" name="id" value={ms.id} />
									<input
										class="input"
										name="name"
										aria-label={m.settings_name_label({ name: ms.name })}
										required
										maxlength={50}
										value={ms.name}
									/>
									<input
										class="input"
										name="releaseDate"
										type="date"
										aria-label={m.settings_release_date_label({ name: ms.name })}
										value={ms.releaseDate ?? ''}
									/>
									<button type="submit" class="btn btn-outline">{m.admin_save()}</button>
								</form>
							</details>
						{:else}
							<span
								class={['min-w-0 flex-1 truncate', { 'text-muted-foreground': ms.completedAt }]}
							>
								{ms.name}
							</span>
						{/if}
						<span class="row-meta text-[0.8125rem] text-muted-foreground tabular-nums">
							{milestoneMeta(ms)}
						</span>
						{#if writable}
							<form method="POST" action="?/completeMilestone" {@attach enhance()} class="row-meta">
								<input type="hidden" name="id" value={ms.id} />
								<input type="hidden" name="completed" value={String(!ms.completedAt)} />
								<button type="submit" class="btn btn-ghost btn-xs">
									{#if ms.completedAt}<RotateCcw
										/>{m.settings_milestone_reopen()}{:else}<CircleCheck
										/>{m.settings_milestone_complete()}{/if}
								</button>
							</form>
							<ConfirmAction
								action="?/deleteMilestone"
								fields={{ id: ms.id }}
								title={m.settings_delete_milestone_title()}
								description={m.settings_delete_milestone_desc({ name: ms.name })}
								confirmLabel={m.admin_delete_confirm()}
								triggerClass="btn btn-ghost btn-xs"
							>
								{#snippet trigger()}{m.admin_delete()}{/snippet}
							</ConfirmAction>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		{#if writable}
			<form
				method="POST"
				action="?/addMilestone"
				{@attach enhance()}
				class="grid items-end gap-3"
				style="grid-template-columns: minmax(0, 1fr) 160px auto"
			>
				<div class="field">
					<label class="label" for="milestone-name">{m.settings_milestone_name()}</label>
					<input
						class="input"
						id="milestone-name"
						name="name"
						required
						maxlength={50}
						placeholder={m.settings_milestone_placeholder()}
					/>
				</div>
				<div class="field">
					<label class="label" for="milestone-date">{m.settings_release_date()}</label>
					<input class="input" id="milestone-date" name="releaseDate" type="date" />
				</div>
				<button type="submit" class="btn btn-outline">{m.admin_add()}</button>
			</form>
		{/if}
	</div>

	<CustomFieldSettings customFields={data.customFields} issueTypes={data.issueTypes} {writable} />

	<WebhookSettings
		webhooks={data.webhooks}
		{writable}
		test={form && 'webhookTest' in form ? form.webhookTest : null}
	/>

	{#if writable}
		<BacklogIssueImport projectKey={data.project.key} />
		<UnknownAuthors projectKey={data.project.key} />
	{/if}

	<div
		class="card flex-row flex-wrap items-center justify-between gap-4"
		style="padding: 20px 24px"
	>
		<div class="grid gap-1">
			<h2 class="card-title">{m.settings_archive_title()}</h2>
			<p class="card-desc">
				{data.project.archivedAt ? m.settings_archive_desc_archived() : m.settings_archive_desc()}
			</p>
		</div>
		{#if data.project.archivedAt}
			<form method="POST" action="?/archive" {@attach enhance()}>
				<input type="hidden" name="archived" value="false" />
				<button type="submit" class="btn btn-outline">
					<ArchiveRestore />{m.settings_unarchive()}
				</button>
			</form>
		{:else}
			<ConfirmAction
				action="?/archive"
				fields={{ archived: 'true' }}
				title={m.settings_archive_confirm_title()}
				description={m.settings_archive_confirm_desc({ name: data.project.name })}
				confirmLabel={m.settings_archive()}
				triggerClass="btn btn-outline"
			>
				{#snippet trigger()}<Archive />{m.settings_archive()}{/snippet}
			</ConfirmAction>
		{/if}
	</div>

	<div class="card grid gap-4" style="padding: 20px 24px">
		<h2 class="card-title">{m.settings_purge_title()}</h2>
		<div class="purge-row">
			<div class="grid gap-1">
				<h3 class="section-title">{m.settings_purge_issues()}</h3>
				<p class="card-desc">{m.settings_purge_issues_desc()}</p>
			</div>
			{#if data.issueCount > 0}
				<ConfirmAction
					action="?/purgeIssues"
					title={m.settings_purge_issues()}
					description={m.settings_purge_issues_confirm_desc({ count: data.issueCount })}
					confirmLabel={m.settings_purge_confirm()}
					confirmText={data.project.key}
					triggerClass="btn btn-danger"
				>
					{#snippet trigger()}<Trash2 />{m.settings_purge_issues()}{/snippet}
				</ConfirmAction>
			{:else}
				<button type="button" class="btn btn-danger" disabled>
					<Trash2 />{m.settings_purge_issues()}
				</button>
			{/if}
		</div>
		<div class="purge-row">
			<div class="grid gap-1">
				<h3 class="section-title">{m.settings_purge_project()}</h3>
				<p class="card-desc">{m.settings_purge_project_desc()}</p>
			</div>
			<ConfirmAction
				action="?/purgeProject"
				title={m.settings_purge_project()}
				description={m.settings_purge_project_confirm_desc({
					name: data.project.name,
					count: data.issueCount
				})}
				confirmLabel={m.settings_purge_confirm()}
				confirmText={data.project.key}
				triggerClass="btn btn-danger"
			>
				{#snippet trigger()}<Trash2 />{m.settings_purge_project()}{/snippet}
			</ConfirmAction>
		</div>
	</div>
</section>

<style>
	.list {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.purge-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px 16px;
	}
	.purge-row > div {
		flex: 1 1 280px;
		min-width: 0;
	}
	.section-title {
		margin: 0;
		font-size: 0.875rem;
		font-weight: 600;
	}
	.team {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 0;
		border-bottom: 1px solid var(--border);
	}
	.member {
		display: grid;
		grid-template-columns: 32px minmax(0, 1fr) auto auto auto;
		align-items: center;
		gap: 12px;
		padding: 10px 0;
		border-bottom: 1px solid var(--border);
	}
	.source {
		max-width: 16rem;
	}
	/* 狭い画面では、出どころを名前の下の行に回す */
	@media (max-width: 560px) {
		.member {
			grid-template-columns: 32px minmax(0, 1fr) auto auto;
		}
		.source {
			grid-column: 2 / -1;
			grid-row: 2;
			max-width: none;
		}
	}
	.option-row {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		padding: 6px 0;
		border-bottom: 1px solid var(--border);
	}
	.option-row:has(details[open]) {
		align-items: flex-start;
	}
	.option-row:has(details[open]) :global(.row-icon),
	.option-row:has(details[open]) .row-meta {
		margin-top: 10px;
	}
	.dot {
		flex-shrink: 0;
		width: 12px;
		height: 12px;
		border-radius: 999px;
		background: var(--c);
	}
	.option-row:has(details[open]) .dot {
		margin-top: 13px;
	}
	.edit {
		flex: 1;
		min-width: 0;
	}
	.edit summary {
		display: flex;
		align-items: center;
		gap: 6px;
		width: fit-content;
		max-width: 100%;
		cursor: pointer;
		list-style: none;
		border-radius: var(--radius-sm);
	}
	.edit summary::-webkit-details-marker {
		display: none;
	}
	.edit summary:hover {
		text-decoration: underline;
	}
	.edit summary:focus-visible {
		outline: 2px solid var(--ring);
		outline-offset: 2px;
	}
	.edit[open] summary {
		margin: 10px 0 8px;
	}
	.edit-form {
		display: grid;
		gap: 8px;
		padding-bottom: 8px;
	}
	.invite {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		padding: 8px 0;
		border-top: 1px solid var(--border);
	}
</style>
