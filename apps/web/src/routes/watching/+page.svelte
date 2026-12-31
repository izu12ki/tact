<script lang="ts">
	import { CornerDownRight, Eye, Pencil } from '@lucide/svelte';
	import type { SubmitFunction } from '$app/forms';
	import { page } from '$app/state';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import AvatarStack from '#lib/components/AvatarStack.svelte';
	import IssueTypeTag from '#lib/components/IssueTypeTag.svelte';
	import Pager from '#lib/components/Pager.svelte';
	import StatusPill from '#lib/components/StatusPill.svelte';
	import { enhance } from '#lib/forms.ts';
	import { fieldLabel, formatDate, formatDateTime, formatDue, isDueAlert } from '#lib/labels.ts';
	import { getUnreadCount } from '#lib/notifications.remote.ts';
	import { ISSUE_PAGE_SIZE, lastPage, withPage } from '#lib/pagination.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { toast } from '#lib/toast.svelte.ts';
	import type { PageProps } from './$types';

	const NOTE_MAX = 200;

	let { data, form }: PageProps = $props();
	const last = $derived(lastPage(data.total, ISSUE_PAGE_SIZE));
	const pageHref = (p: number) => `/watching${withPage(page.url.searchParams, p)}`;
	const firstShown = $derived((data.page - 1) * ISSUE_PAGE_SIZE + 1);
	const count = (n: number) => n.toLocaleString('ja-JP');
	// キー列の幅は自分の課題と同じ考え方。プロジェクトごとにキーの長さが違うので、いちばん長いものに合わせる
	const keyColumnWidth = $derived.by(() => {
		const chars = data.items.reduce(
			(max, i) => Math.max(max, `${i.projectKey}-${i.number}`.length),
			0
		);
		return `max(112px, calc(${chars} * 0.6 * 0.8125rem + 34px))`;
	});
	/** メモを編集している行の課題キー */
	let editingNote = $state<string | null>(null);

	const saveNote: SubmitFunction = () => {
		return async ({ result, update }) => {
			await update({ reset: false });
			if (result.type === 'success') {
				editingNote = null;
				toast.success(m.watching_note_saved());
			}
		};
	};
	const unwatch: SubmitFunction = () => {
		return async ({ result, update }) => {
			await update();
			if (result.type === 'success') {
				toast.success(m.watching_unwatched());
				// 未読の課題をやめたら、サイドバーの未読数も減る
				void getUnreadCount().refresh();
			}
		};
	};
</script>

<section class="grid gap-4">
	<div class="grid gap-1">
		<h1 class="page-title">{m.watching_title()}</h1>
		<p class="page-desc">{m.watching_desc()}</p>
	</div>

	{#if form?.message}<FormAlert message={form.message} />{/if}

	<form
		method="GET"
		class="flex flex-wrap items-end gap-3"
		onchange={(e) => e.currentTarget.requestSubmit()}
	>
		<div class="field w-40 gap-1.5">
			<label class="label text-[0.8125rem]" for="watch-filter">{m.watching_show()}</label>
			<select class="select" id="watch-filter" name="filter">
				<option value="">{m.list_all()}</option>
				<option value="unread" selected={data.filters.unread}>{m.watching_unread()}</option>
			</select>
		</div>
		<noscript>
			<button type="submit" class="btn btn-outline">{m.list_filter_submit()}</button>
		</noscript>
		<span class="ml-auto pb-2 text-[0.8125rem] text-muted-foreground tabular-nums">
			{#if last > 1}
				{m.list_count_range({
					total: count(data.total),
					from: count(firstShown),
					to: count(firstShown + data.items.length - 1)
				})}
			{:else}
				{m.list_count({ count: count(data.total) })}
			{/if}
		</span>
	</form>

	{#if data.items.length === 0}
		<div class="empty">
			<span class="empty-icon"><Eye /></span>
			<div class="grid gap-1">
				{#if data.filters.unread}
					<div class="empty-title">{m.watching_empty_unread()}</div>
				{:else}
					<div class="empty-title">{m.watching_empty()}</div>
					<div class="text-muted-foreground">
						{m.watching_empty_hint()}
					</div>
				{/if}
			</div>
		</div>
	{:else}
		<div
			class="grid-table"
			style:--key-col={keyColumnWidth}
			style="--cols: var(--key-col) minmax(220px, 1fr) 140px 120px 128px 76px var(--stamp-col) minmax(200px, 0.7fr) 140px"
		>
			<div
				role="table"
				aria-label={m.watching_table_label()}
				style="min-width: calc(var(--key-col) + 1024px + var(--stamp-col))"
			>
				<div role="row" class="grid-table-head">
					<span role="columnheader">{m.list_col_key()}</span>
					<span role="columnheader">{fieldLabel('title')}</span>
					<span role="columnheader">{m.list_col_project()}</span>
					<span role="columnheader">{fieldLabel('status')}</span>
					<span role="columnheader">{fieldLabel('assignee')}</span>
					<span role="columnheader">{m.list_col_due()}</span>
					<span role="columnheader">{m.list_col_updated()}</span>
					<span role="columnheader">{m.watching_col_note()}</span>
					<span role="columnheader"><span class="sr-only">{m.watching_col_actions()}</span></span>
				</div>
				<!-- セルの見た目は layout.css の .issue-row の規則で付ける（HTML を小さくするため） -->
				{#each data.items as i (`${i.projectKey}-${i.number}`)}
					{const issueKey = $derived(`${i.projectKey}-${i.number}`)}
					{const assignees = $derived(i.assignees.map((u) => u.name).join(m.list_name_separator()))}
					<div role="row" class={['issue-row', i.unread && 'unread']}>
						<span role="cell" class="key">
							{#if i.unread}<span class="unread-dot" role="img" aria-label={m.watching_unread()}
								></span>{/if}
							{issueKey}
						</span>
						<span role="cell" class="main">
							{#if i.parentNumber !== null}
								<span
									class="parent"
									title={m.list_subtask_of({ key: `${i.projectKey}-${i.parentNumber}` })}
								>
									<CornerDownRight size={14} />{i.parentNumber}
								</span>
							{/if}
							{#if i.typeName}<IssueTypeTag name={i.typeName} color={i.typeColor} />{/if}
							<a href={`/projects/${i.projectKey}/issues/${i.number}`} class="title">{i.title}</a>
						</span>
						<span role="cell" class="truncate" title={i.projectName}>{i.projectName}</span>
						<span role="cell">
							<StatusPill
								status={i.status}
								statuses={i.statusName
									? [{ key: i.status, name: i.statusName, color: i.statusColor ?? 'gray' }]
									: []}
							/>
						</span>
						<span role="cell" class={[assignees && 'who']} title={assignees || undefined}>
							{#if assignees}<AvatarStack users={i.assignees} /><span class="truncate">
									{assignees}
								</span>{:else}{m.list_unassigned()}{/if}
						</span>
						<span role="cell" class={['date', isDueAlert(i.dueDate, i.status) && 'overdue']}>
							{formatDue(i.dueDate)}
						</span>
						<span role="cell" class="date" title={formatDateTime(i.updatedAt)}>
							{formatDate(i.updatedAt)}
						</span>
						<span role="cell" class="note-cell">
							{#if editingNote === issueKey}
								<form method="POST" action="?/note" {@attach enhance(saveNote)} class="note-form">
									<input type="hidden" name="key" value={i.projectKey} />
									<input type="hidden" name="number" value={i.number} />
									<!-- svelte-ignore a11y_autofocus -->
									<input
										class="input h-8"
										name="note"
										value={i.note}
										maxlength={NOTE_MAX}
										aria-label={m.watching_note_label({ key: issueKey })}
										autofocus
										onkeydown={(e) => {
											if (e.key === 'Escape') editingNote = null;
										}}
									/>
									<button type="submit" class="btn btn-sm">{m.watching_save()}</button>
									<button
										type="button"
										class="btn btn-ghost btn-sm"
										onclick={() => (editingNote = null)}
									>
										{m.list_cancel()}
									</button>
								</form>
							{:else}
								<span class="note" title={i.note || undefined}>{i.note}</span>
								<button
									type="button"
									class="btn btn-ghost btn-sm"
									aria-label={m.watching_edit_note_label({ key: issueKey })}
									title={m.watching_edit_note()}
									onclick={() => (editingNote = issueKey)}
								>
									<Pencil />
								</button>
							{/if}
						</span>
						<span role="cell" class="actions">
							<form method="POST" action="?/unwatch" {@attach enhance(unwatch)}>
								<input type="hidden" name="key" value={i.projectKey} />
								<input type="hidden" name="number" value={i.number} />
								<button
									type="submit"
									class="btn btn-outline btn-sm"
									aria-label={m.watching_unwatch_label({ key: issueKey })}
								>
									{m.watching_unwatch()}
								</button>
							</form>
						</span>
					</div>
				{/each}
			</div>
		</div>
		<Pager current={data.page} {last} href={pageHref} />
	{/if}
</section>

<style>
	/* 更新日（2026/11/22）の列。文字サイズの設定に合わせて広げる */
	.grid-table {
		--stamp-col: 6rem;
	}
	.key {
		display: flex;
		align-items: center;
		gap: 0.375rem;
	}
	.unread-dot {
		flex-shrink: 0;
		width: 8px;
		height: 8px;
		border-radius: 9999px;
		background: var(--primary);
	}
	.unread .title {
		font-weight: 700;
	}
	/* 行全体のリンク（.title::after）より上に出して、メモとウォッチの操作を押せるようにする */
	.note-cell,
	.actions {
		position: relative;
		z-index: 1;
	}
	.note-cell {
		display: flex;
		min-width: 0;
		align-items: center;
		gap: 0.25rem;
	}
	.note {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--foreground);
	}
	.note-form {
		display: flex;
		flex: 1;
		min-width: 0;
		align-items: center;
		gap: 0.25rem;
	}
	.note-form .input {
		min-width: 0;
		flex: 1;
	}
</style>
