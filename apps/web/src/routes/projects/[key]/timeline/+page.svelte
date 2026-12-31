<script lang="ts">
	import { ChevronLeft, ChevronRight, ExternalLink, SearchX } from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		fieldLabel,
		issueTypeLabel,
		milestoneLabel,
		statusLabel,
		todayJst
	} from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { toast } from '#lib/toast.svelte.ts';
	import {
		addDays,
		groupItems,
		lastDate,
		parseView,
		rememberStarts,
		timelineArg,
		viewRange,
		type Dated,
		type GroupBy,
		type Scale
	} from '#lib/timeline.ts';
	import MeFilterButton from '#lib/components/MeFilterButton.svelte';
	import PersonSelect from '#lib/components/PersonSelect.svelte';
	import IssueSheet from '../IssueSheet.svelte';
	import { getIssueCore } from '../issues/[number=int]/issue.remote';
	import TimelineGrid from './TimelineGrid.svelte';
	import { getTimeline, setIssueDates } from './timeline.remote';
	import type { PageProps } from './$types';

	let { data, params }: PageProps = $props();
	const today = todayJst();
	const view = $derived(parseView(new URLSearchParams(page.url.search), today));
	// 絞り込みと表示の開始日はサーバーで使う（課題の多いプロジェクトで、終わった課題をすべて送らないため）
	const ref = $derived(timelineArg(params.key, view));
	const timeline = $derived(await getTimeline(ref));

	/** 右側のシートで開いている課題の番号 */
	let opened = $state<number | null>(null);
	// プロジェクトを切り替えたらシートを閉じる
	$effect.pre(() => {
		void params.key;
		opened = null;
	});

	/** 保存中の楽観的な日付（issue id → 日付）。保存が終われば消す */
	let pending = $state<Record<string, Dated>>({});
	const scheduled = $derived(
		timeline.scheduled
			.map((i) => (pending[i.id] ? { ...i, ...pending[i.id] } : i))
			.filter((i) => i.startDate || i.dueDate)
	);
	const filtering = $derived(Object.values(view.filters).some(Boolean));
	// 「自分」のボタンは、自分が担当者の候補にいるときだけ出す
	const me = $derived(
		timeline.assignees.some((u) => u.id === data.user?.id) ? data.user?.id : undefined
	);
	// 行の並びは画面を開いたときの日付で決め、日付を変えても入れ替えない（開き直すと今の日付で並ぶ）
	const startsOf = $derived.by(() => {
		void params.key;
		return rememberStarts();
	});
	const groups = $derived(
		groupItems(scheduled, view.group, timeline.milestones, startsOf(timeline.scheduled))
	);
	// 最後の期限日の課題まで右に広げる
	const range = $derived(viewRange(view.from, view.scale, lastDate(scheduled)));
	// 日付のない課題は課題一覧で見る。タイムラインの絞り込みを引き継ぐ（ステータスが「すべて」なら一覧の既定の完了以外）
	const unscheduledHref = $derived(
		`/projects/${params.key}?${new URLSearchParams([
			['dates', 'none'],
			...Object.entries(view.filters).filter(([, v]) => v)
		])}`
	);

	const GROUP_OPTIONS: [GroupBy, string][] = [
		['assignee', fieldLabel('assignee')],
		['milestone', fieldLabel('milestone')],
		['none', m.timeline_group_none()]
	];
	const SCALE_OPTIONS: [Scale, string][] = [
		['day', m.timeline_scale_day()],
		['week', m.timeline_scale_week()]
	];

	/** 400/409 は業務エラーなのでサーバーのメッセージを出し、それ以外は汎用文言にする */
	function failure(err: unknown): string {
		const { status, body } = (err ?? {}) as { status?: number; body?: { message?: string } };
		return (status === 400 || status === 409) && body?.message
			? body.message
			: m.timeline_dates_failed();
	}

	async function save(item: { id: string; number: number }, next: Dated) {
		pending[item.id] = next;
		try {
			// 保存と最新の再取得を 1 往復で行う（サーバー側で getTimeline を refresh）
			await setIssueDates({
				ref,
				number: item.number,
				startDate: next.startDate ?? '',
				dueDate: next.dueDate ?? ''
			});
			// シートで開いている課題なら、表示中の日付と履歴も取り直す（変わるのは課題と変更履歴だけ）
			if (item.number === opened) {
				getIssueCore({ key: params.key, number: item.number })
					.refresh()
					.catch(() => {});
			}
		} catch (err) {
			toast.error(failure(err));
			getTimeline(ref)
				.refresh()
				.catch(() => {});
		} finally {
			delete pending[item.id];
		}
	}

	/** 値が '' のキーはクエリから消す（既定値に戻る） */
	type QueryKey =
		'group' | 'scale' | 'from' | 'type' | 'status' | 'assignee' | 'category' | 'milestone';
	function setQuery(patch: Partial<Record<QueryKey, string>>) {
		const url = new URL(page.url.href);
		for (const [k, v] of Object.entries(patch)) {
			if (v) url.searchParams.set(k, v);
			else url.searchParams.delete(k);
		}
		goto(url, { replace: true, reset: false });
	}
</script>

<section class="grid gap-4">
	<div class="grid gap-3">
		<div class="flex flex-wrap items-end gap-3">
			{#if data.issueTypes.length > 0}
				<div class="field w-36 gap-1.5">
					<label class="label text-[0.8125rem]" for="tl-type">{fieldLabel('type')}</label>
					<select
						class="select"
						id="tl-type"
						value={view.filters.type}
						onchange={(e) => setQuery({ type: e.currentTarget.value })}
					>
						<option value="">{m.list_all()}</option>
						<option value="none">{m.list_not_set()}</option>
						{#each data.issueTypes as t (t.id)}
							<option value={t.id}>{issueTypeLabel(t.name)}</option>
						{/each}
					</select>
				</div>
			{/if}
			<div class="field w-40 gap-1.5">
				<label class="label text-[0.8125rem]" for="tl-status">{fieldLabel('status')}</label>
				<select
					class="select"
					id="tl-status"
					value={view.filters.status}
					onchange={(e) => setQuery({ status: e.currentTarget.value })}
				>
					<option value="">{m.list_all()}</option>
					<option value="open">{m.filter_not_done()}</option>
					{#each data.statuses as s (s.key)}
						<option value={s.key}>{statusLabel(s)}</option>
					{/each}
				</select>
			</div>
			{#if timeline.categories.length > 0}
				<div class="field w-40 gap-1.5">
					<label class="label text-[0.8125rem]" for="tl-category">{fieldLabel('category')}</label>
					<select
						class="select"
						id="tl-category"
						value={view.filters.category}
						onchange={(e) => setQuery({ category: e.currentTarget.value })}
					>
						<option value="">{m.list_all()}</option>
						<option value="none">{m.list_not_set()}</option>
						{#each timeline.categories as c (c.id)}
							<option value={c.id}>{c.name}</option>
						{/each}
					</select>
				</div>
			{/if}
			{#if timeline.milestones.length > 0}
				<div class="field w-48 gap-1.5">
					<label class="label text-[0.8125rem]" for="tl-milestone">{fieldLabel('milestone')}</label>
					<select
						class="select"
						id="tl-milestone"
						value={view.filters.milestone}
						onchange={(e) => setQuery({ milestone: e.currentTarget.value })}
					>
						<option value="">{m.list_all()}</option>
						<option value="none">{m.list_not_set()}</option>
						{#each timeline.milestones as ms (ms.id)}
							<option value={ms.id}>
								{ms.completedAt
									? m.filter_milestone_completed({ name: milestoneLabel(ms) })
									: milestoneLabel(ms)}
							</option>
						{/each}
					</select>
				</div>
			{/if}
			<div class="field gap-1.5">
				<span class="label text-[0.8125rem]" id="tl-assignee-label">{fieldLabel('assignee')}</span>
				<div class="flex items-center gap-1.5">
					<PersonSelect
						class="w-40"
						id="tl-assignee"
						value={view.filters.assignee ?? ''}
						options={[
							{ value: '', label: m.list_all() },
							{ value: 'none', label: m.list_unassigned() },
							...timeline.assignees.map((u) => ({ value: u.id, label: u.name, avatar: u }))
						]}
						onchange={(assignee) => setQuery({ assignee })}
					/>
					{#if me}
						<MeFilterButton
							pressed={view.filters.assignee === me}
							onclick={() => setQuery({ assignee: view.filters.assignee === me ? '' : me })}
						/>
					{/if}
				</div>
			</div>
		</div>

		<div class="flex flex-wrap items-end gap-3">
			<div class="field gap-1.5">
				<label class="label text-[0.8125rem]" for="tl-from">{m.timeline_from()}</label>
				<div class="flex items-center gap-1">
					<input
						class="input w-40"
						id="tl-from"
						type="date"
						value={view.from}
						onchange={(e) => setQuery({ from: e.currentTarget.value })}
					/>
					<!-- 既定の開始日（先週の月曜）ではなく、今日から表示する -->
					<button
						type="button"
						class="btn btn-outline"
						onclick={() => setQuery({ from: todayJst() })}
					>
						{m.timeline_today()}
					</button>
					<button
						type="button"
						class="icon-btn"
						aria-label={m.timeline_prev()}
						onclick={() => setQuery({ from: addDays(range.from, -range.step) })}
					>
						<ChevronLeft size={18} />
					</button>
					<button
						type="button"
						class="icon-btn"
						aria-label={m.timeline_next()}
						onclick={() => setQuery({ from: addDays(range.from, range.step) })}
					>
						<ChevronRight size={18} />
					</button>
				</div>
			</div>
			<div class="field w-24 gap-1.5">
				<label class="label text-[0.8125rem]" for="tl-scale">{m.timeline_scale()}</label>
				<select
					class="select"
					id="tl-scale"
					value={view.scale}
					onchange={(e) =>
						setQuery({ scale: e.currentTarget.value === 'day' ? '' : e.currentTarget.value })}
				>
					{#each SCALE_OPTIONS as [value, label] (value)}
						<option {value}>{label}</option>
					{/each}
				</select>
			</div>
			<div class="field w-40 gap-1.5">
				<label class="label text-[0.8125rem]" for="tl-group">{m.timeline_group()}</label>
				<select
					class="select"
					id="tl-group"
					value={view.group}
					onchange={(e) =>
						setQuery({
							group: e.currentTarget.value === 'assignee' ? '' : e.currentTarget.value
						})}
				>
					{#each GROUP_OPTIONS as [value, label] (value)}
						<option {value}>{label}</option>
					{/each}
				</select>
			</div>
		</div>
	</div>

	{#if timeline.hasUnscheduled}
		<p class="hint">
			{m.timeline_unscheduled_hint()}
			<a
				href={unscheduledHref}
				class="link inline-flex items-center gap-1 font-bold"
				target="_blank"
				rel="noopener"
				title={m.timeline_new_tab()}
			>
				{m.timeline_unscheduled_link()}<ExternalLink size={12} aria-hidden="true" />
			</a>
		</p>
	{/if}
	{#if groups.length === 0}
		<div class="empty">
			{#if filtering}
				<span class="empty-icon"><SearchX /></span>
				<div class="grid gap-1">
					<div class="empty-title">{m.list_no_match()}</div>
					<div class="text-muted-foreground">{m.list_change_filters()}</div>
				</div>
				<button
					type="button"
					class="btn btn-outline"
					onclick={() =>
						setQuery({ type: '', status: '', assignee: '', category: '', milestone: '' })}
				>
					{m.list_clear_filters()}
				</button>
			{:else}
				<div class="empty-title">{m.timeline_empty()}</div>
			{/if}
		</div>
	{:else}
		{#if timeline.scheduledMore}
			<p class="hint">
				{m.timeline_too_many({ count: timeline.scheduled.length })}
			</p>
		{/if}
		<TimelineGrid
			projectKey={params.key}
			{groups}
			{range}
			{today}
			onsave={save}
			onopen={(item) => (opened = item.number)}
			selected={opened}
		/>
	{/if}
	{#if opened !== null}
		<IssueSheet
			projectKey={params.key}
			number={opened}
			statuses={data.statuses}
			issueTypes={data.issueTypes}
			onclose={() => (opened = null)}
			onsaved={() =>
				getTimeline(ref)
					.refresh()
					.catch(() => {})}
		/>
	{/if}
</section>
