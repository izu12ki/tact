<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '#lib/forms.ts';
	import {
		Calendar,
		CalendarClock,
		CircleDot,
		CornerLeftUp,
		Flag,
		Hourglass,
		Milestone,
		Tag,
		Timer,
		UserRoundCheck,
		UsersRound
	} from '@lucide/svelte';
	import CustomFieldInputs from '#lib/components/CustomFieldInputs.svelte';
	import DraftBanner from '#lib/components/DraftBanner.svelte';
	import { clearDraft, draftWriter, readDraft, type Draft, type DraftTarget } from '#lib/drafts.ts';
	import { appliesTo } from '#lib/custom-fields.ts';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import MultiSelect from '#lib/components/MultiSelect.svelte';
	import MarkdownEditor from '#lib/components/MarkdownEditor.svelte';
	import { submitOnShortcut, submitShortcut } from '#lib/submit-shortcut.ts';
	import {
		PRIORITIES,
		fieldLabel,
		issueTypeLabel,
		milestoneLabel,
		priorityLabel,
		statusLabel
	} from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const cancelHref = $derived(
		`/projects/${data.project.key}${data.parent ? `/issues/${data.parent.number}` : ''}`
	);
	let assigneeIds = $state<string[]>([]);
	const meAssignable = $derived(data.assignees.some((u) => u.id === data.user?.id));
	const templateOf = (id: string | undefined) =>
		data.issueTypes.find((t) => t.id === id)?.template ?? '';
	// 入力中にデータが取り直されても本文を上書きしないよう、初期値だけ取る
	let typeId = $state(untrack(() => data.issueTypes[0]?.id));
	let description = $state(untrack(() => templateOf(data.issueTypes[0]?.id)));

	let title = $state('');

	/** 本文が空か、前の種別のテンプレートのままなら、選んだ種別のテンプレートに入れ替える */
	function changeType(next: string) {
		const prev = templateOf(typeId);
		if (description.trim() === '' || description.trim() === prev.trim()) {
			description = templateOf(next);
		}
		typeId = next;
		scheduleBackup();
	}

	// 起票していないタイトル・本文のバックアップ（$lib/drafts.ts）。子課題の追加は親課題ごとに分ける。
	// 属性はすぐ選び直せるので残さない。
	// 対象は値で持ち、data が取り直されても（値が同じなら）書き込みを作り直さず、帯も読み直さない
	const userId = $derived(data.user?.id);
	const projectKey = $derived(data.project.key);
	const parentNumber = $derived(data.parent?.number ?? null);
	const draftTarget = $derived<DraftTarget | null>(
		userId ? { kind: 'new', userId, projectKey, parent: parentNumber } : null
	);
	const writer = $derived(draftTarget && draftWriter(draftTarget));
	// 画面を離れるときは待たずに書く
	$effect(() => {
		const w = writer;
		return () => w?.flush();
	});
	/** 前に起票しなかった入力（帯に出す）。localStorage はブラウザでだけ読む */
	let draft = $state<Draft | null>(null);
	$effect(() => {
		const t = draftTarget;
		draft = untrack(() => t && readDraft(t));
	});
	/**
	 * タイトルが空で、本文が空か選んでいる種別のテンプレートのままなら残さない。
	 * 帯をまだ選んでいなければ、属性を変えただけ・打って消しただけでは帯の入力を消さない（keep）
	 */
	function scheduleBackup() {
		writer?.schedule(
			{ title, body: description },
			{ title: '', body: templateOf(typeId) },
			{ keep: draft ?? undefined }
		);
	}
	let titleInput = $state<HTMLInputElement>();
	/** 帯のボタンは消えるので、タイトルの欄にフォーカスを移す */
	function restore() {
		if (!draft) return;
		title = draft.title ?? '';
		description = draft.body;
		draft = null;
		titleInput?.focus();
	}
	const isIssuePage = (location: string) =>
		/^\/projects\/[^/]+\/issues\/\d+$/.test(new URL(location, window.location.href).pathname);
	function discardBackup() {
		writer?.cancel();
		if (draftTarget) clearDraft(draftTarget);
		draft = null;
	}
</script>

{#snippet actions()}
	<div class="flex justify-end gap-2">
		<a href={cancelHref} class="btn btn-secondary">{m.issue_cancel()}</a>
		<button
			type="submit"
			class="btn btn-primary min-w-24 font-bold"
			{...submitShortcut(m.issue_create())}
		>
			{m.issue_create()}
		</button>
	</div>
{/snippet}

<svelte:window onpagehide={() => writer?.flush()} />

<form
	method="POST"
	use:enhance={() =>
		async ({ result, update }) => {
			// 起票できたら（課題の画面へ移る）バックアップを消す。セッションが切れていたときの
			// ログイン画面へのリダイレクトでは残す（ログインし直した後に復元できるように）
			if (result.type === 'redirect' && isIssuePage(result.location)) discardBackup();
			await update();
		}}
	class="grid gap-3"
	oninput={scheduleBackup}
	{@attach submitOnShortcut()}
>
	<div class="flex flex-wrap items-center justify-between gap-3">
		<h1 class="m-0 text-lg leading-snug font-bold">
			{data.parent ? m.issue_add_subtask() : m.issue_new()}
			{#if data.parent}
				<span class="block text-[0.8125rem] font-normal text-muted-foreground">
					{m.issue_parent_ref({ key: `${data.project.key}-${data.parent.number}` })}
					{data.parent.title}
				</span>
			{/if}
		</h1>
		{@render actions()}
	</div>
	{#if form?.message}<FormAlert message={form.message} />{/if}
	{#if draft}
		<DraftBanner
			savedAt={draft.savedAt}
			onrestore={restore}
			ondiscard={() => {
				discardBackup();
				titleInput?.focus();
			}}
		/>
	{/if}
	{#if data.issueTypes.length > 0}
		<div class="flex items-center gap-2">
			<label for="issue-type" class="text-[0.8125rem] text-muted-foreground">
				{fieldLabel('type')}
			</label>
			<select
				class="select type-select"
				id="issue-type"
				name="typeId"
				value={typeId}
				onchange={(e) => changeType(e.currentTarget.value)}
			>
				{#each data.issueTypes as t (t.id)}
					<option value={t.id}>{issueTypeLabel(t.name)}</option>
				{/each}
			</select>
		</div>
	{/if}
	<label for="issue-title" class="sr-only">{fieldLabel('title')}</label>
	<input
		class="input title"
		id="issue-title"
		name="title"
		bind:this={titleInput}
		bind:value={title}
		placeholder={fieldLabel('title')}
		required
		maxlength={200}
	/>
	<div class="sheet">
		<label for="issue-description" class="sr-only">{fieldLabel('description')}</label>
		<MarkdownEditor
			id="issue-description"
			name="description"
			bind:value={description}
			label={fieldLabel('description')}
			rows={10}
			placeholder={m.issue_description_placeholder()}
			projectKey={data.project.key}
			mentionCandidates={data.mentionCandidates}
		/>
		<div class="props">
			<div class="prop-list prop-list-wide">
				{#if data.canSetStatus}
					<div class="prop-row">
						<label for="issue-status">
							<CircleDot style="--c: var(--c-blue)" />{fieldLabel('status')}
						</label>
						<select class="select" id="issue-status" name="status">
							{#each data.statuses as s (s.key)}
								<option value={s.key}>{statusLabel(s)}</option>
							{/each}
						</select>
					</div>
				{/if}
				<div class="prop-row">
					<label for="issue-priority">
						<Flag style="--c: var(--c-orange)" />{fieldLabel('priority')}
					</label>
					<select class="select" id="issue-priority" name="priority">
						{#each PRIORITIES as p (p)}
							<option value={p} selected={p === 'medium'}>{priorityLabel(p)}</option>
						{/each}
					</select>
				</div>
				<div class="prop-row">
					<span class="prop-label" id="issue-category-label">
						<Tag style="--c: var(--c-amber)" />{fieldLabel('category')}
					</span>
					<div class="min-w-0">
						<MultiSelect
							id="issue-category"
							name="categoryIds"
							options={data.categories.map((c) => ({ value: c.id, label: c.name }))}
							placeholder={m.issue_unset()}
						/>
					</div>
				</div>
				<div class="prop-row">
					<label for="issue-start-date">
						<Calendar style="--c: var(--c-lime)" />{fieldLabel('startDate')}
					</label>
					<div><input class="input" id="issue-start-date" type="date" name="startDate" /></div>
				</div>
				<div class="prop-row">
					<label for="issue-estimated-hours">
						<Hourglass style="--c: var(--c-violet)" />{fieldLabel('estimatedHours')}
					</label>
					<div class="hours-field">
						<input
							class="input"
							id="issue-estimated-hours"
							type="number"
							name="estimatedHours"
							inputmode="decimal"
							min="0"
							max="9999.99"
							step="any"
						/>
						<span>{m.issue_hours_unit()}</span>
					</div>
				</div>
			</div>
			<div class="prop-list prop-list-wide">
				{#if data.canAssign}
					<div class="prop-row">
						<span class="prop-label" id="issue-assignee-label">
							<UsersRound style="--c: var(--c-pink)" />{fieldLabel('assignee')}
						</span>
						<div class="flex flex-wrap items-center gap-2">
							<div class="assignees">
								<MultiSelect
									id="issue-assignee"
									name="assigneeIds"
									options={data.assignees.map((u) => ({ value: u.id, label: u.name, avatar: u }))}
									bind:selected={assigneeIds}
									placeholder={m.issue_unassigned()}
								/>
							</div>
							{#if meAssignable && data.user && !assigneeIds.includes(data.user.id)}
								<button
									type="button"
									class="assign-me"
									onclick={() => data.user && (assigneeIds = [...assigneeIds, data.user.id])}
								>
									<UserRoundCheck size={14} />{m.issue_assign_me()}
								</button>
							{/if}
						</div>
					</div>
				{/if}
				<div class="prop-row">
					<label for="issue-parent">
						<CornerLeftUp style="--c: var(--c-violet)" />{fieldLabel('parent')}
					</label>
					<div>
						<input
							class="input parent"
							id="issue-parent"
							name="parentNumber"
							list="issue-parent-options"
							inputmode="numeric"
							placeholder={m.issue_number_placeholder()}
							value={data.parent ? String(data.parent.number) : ''}
						/>
						<datalist id="issue-parent-options">
							{#each data.parentCandidates as c (c.number)}
								<option value={String(c.number)}>{data.project.key}-{c.number} {c.title}</option>
							{/each}
						</datalist>
					</div>
				</div>
				<div class="prop-row">
					<label for="issue-milestone">
						<Milestone style="--c: var(--c-teal)" />{fieldLabel('milestone')}
					</label>
					<select class="select" id="issue-milestone" name="milestoneId">
						<option value="">{m.issue_unset()}</option>
						{#each data.milestones as ms (ms.id)}
							<option value={ms.id}>{milestoneLabel(ms)}</option>
						{/each}
					</select>
				</div>
				<div class="prop-row">
					<label for="issue-due-date">
						<CalendarClock style="--c: var(--c-red)" />{fieldLabel('dueDate')}
					</label>
					<div><input class="input" id="issue-due-date" type="date" name="dueDate" /></div>
				</div>
				<div class="prop-row">
					<label for="issue-actual-hours">
						<Timer style="--c: var(--c-blue)" />{fieldLabel('actualHours')}
					</label>
					<div class="hours-field">
						<input
							class="input"
							id="issue-actual-hours"
							type="number"
							name="actualHours"
							inputmode="decimal"
							min="0"
							max="9999.99"
							step="any"
						/>
						<span>{m.issue_hours_unit()}</span>
					</div>
				</div>
			</div>
			<!-- 選んだ種別に出すカスタム属性 -->
			{#if data.customFields.some((d) => appliesTo(d, typeId ?? null))}
				<div class="prop-list prop-list-wide">
					<CustomFieldInputs
						defs={data.customFields}
						typeId={typeId ?? null}
						values={{}}
						disabled={false}
					/>
				</div>
			{/if}
		</div>
	</div>
	<div class="pt-2">{@render actions()}</div>
</form>

<style>
	.type-select {
		width: auto;
		min-width: 140px;
	}
	.title {
		background: var(--card);
		font-size: 0.9375rem;
		height: 2.25rem;
	}
	.sheet {
		display: grid;
		gap: 16px;
		padding: 16px 20px 20px;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--card);
	}
	.props {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
		column-gap: 40px;
	}
	.assignees {
		width: 240px;
		max-width: 100%;
	}
	.parent {
		max-width: 160px;
	}
	.assign-me {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 1.875rem;
		padding: 0 12px;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--card);
		font-size: 0.8125rem;
		cursor: pointer;
	}
	.assign-me:hover {
		background: var(--accent);
	}
</style>
