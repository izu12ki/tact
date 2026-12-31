<script lang="ts">
	import { CornerDownRight, Inbox } from '@lucide/svelte';
	import { page } from '$app/state';
	import AvatarStack from '#lib/components/AvatarStack.svelte';
	import IssueTypeTag from '#lib/components/IssueTypeTag.svelte';
	import Pager from '#lib/components/Pager.svelte';
	import PriorityPill from '#lib/components/PriorityPill.svelte';
	import StatusPill from '#lib/components/StatusPill.svelte';
	import { fieldLabel, formatDate, formatDateTime, formatDue, isDueAlert } from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ISSUE_PAGE_SIZE, lastPage, withPage } from '#lib/pagination.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const last = $derived(lastPage(data.total, ISSUE_PAGE_SIZE));
	const pageHref = (p: number) => `/issues${withPage(page.url.searchParams, p)}`;
	const firstShown = $derived((data.page - 1) * ISSUE_PAGE_SIZE + 1);
	const count = (n: number) => n.toLocaleString('ja-JP');
	// キー列の幅は課題一覧と同じ考え方。プロジェクトごとにキーの長さが違うので、いちばん長いものに合わせる
	const keyColumnWidth = $derived.by(() => {
		const chars = data.issues.reduce(
			(max, i) => Math.max(max, `${i.projectKey}-${i.number}`.length),
			0
		);
		return `max(96px, calc(${chars} * 0.6 * 0.8125rem + 18px))`;
	});
</script>

<section class="grid gap-4">
	<div class="grid gap-1">
		<h1 class="page-title">{m.my_issues_title()}</h1>
		<p class="page-desc">{m.my_issues_desc()}</p>
	</div>

	<form
		method="GET"
		class="flex flex-wrap items-end gap-3"
		onchange={(e) => e.currentTarget.requestSubmit()}
	>
		<div class="field w-40 gap-1.5">
			<label class="label text-[0.8125rem]" for="my-role">{m.my_issues_role()}</label>
			<select class="select" id="my-role" name="role">
				<option value="">{m.my_issues_assigned()}</option>
				<option value="reporter" selected={data.filters.role === 'reporter'}>
					{m.my_issues_reported()}
				</option>
			</select>
		</div>
		<div class="field w-40 gap-1.5">
			<label class="label text-[0.8125rem]" for="my-status">{fieldLabel('status')}</label>
			<select class="select" id="my-status" name="status">
				<option value="">{m.filter_not_done()}</option>
				<option value="done" selected={data.filters.status === 'done'}>{m.status_done()}</option>
				<option value="all" selected={data.filters.status === 'all'}>{m.list_all()}</option>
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
					to: count(firstShown + data.issues.length - 1)
				})}
			{:else}
				{m.list_count({ count: count(data.total) })}
			{/if}
		</span>
	</form>

	{#if data.issues.length === 0}
		<div class="empty">
			<span class="empty-icon"><Inbox /></span>
			<div class="grid gap-1">
				<div class="empty-title">{m.my_issues_empty()}</div>
				<div class="text-muted-foreground">
					{data.filters.role === 'reporter'
						? m.my_issues_empty_reported()
						: m.my_issues_empty_assigned()}
				</div>
			</div>
		</div>
	{:else}
		<div
			class="grid-table"
			style:--key-col={keyColumnWidth}
			style="--cols: var(--key-col) minmax(240px, 1fr) 160px 120px 80px 128px 76px var(--stamp-col)"
		>
			<div
				role="table"
				aria-label={m.my_issues_title()}
				style="min-width: calc(var(--key-col) + 820px + var(--stamp-col))"
			>
				<div role="row" class="grid-table-head">
					<span role="columnheader">{m.list_col_key()}</span>
					<span role="columnheader">{fieldLabel('title')}</span>
					<span role="columnheader">{m.list_col_project()}</span>
					<span role="columnheader">{fieldLabel('status')}</span>
					<span role="columnheader">{fieldLabel('priority')}</span>
					<span role="columnheader">{fieldLabel('assignee')}</span>
					<span role="columnheader">{m.list_col_due()}</span>
					<span role="columnheader">{m.list_col_updated()}</span>
				</div>
				<!-- セルの見た目は layout.css の .issue-row の規則で付ける（HTML を小さくするため） -->
				{#each data.issues as i (`${i.projectKey}-${i.number}`)}
					{const base = $derived(`/projects/${i.projectKey}`)}
					{const assignees = $derived(i.assignees.map((u) => u.name).join(m.list_name_separator()))}
					<div role="row" class="issue-row">
						<span role="cell" class="key">{i.projectKey}-{i.number}</span>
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
							<a href={`${base}/issues/${i.number}`} class="title">{i.title}</a>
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
						<span role="cell"><PriorityPill priority={i.priority} /></span>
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
</style>
