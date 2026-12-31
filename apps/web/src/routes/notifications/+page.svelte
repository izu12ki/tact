<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { colorFor, formatDateTime } from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { toast } from '#lib/toast.svelte.ts';
	import {
		getNotifications,
		openNotification,
		readAllNotifications
	} from '#lib/notifications.remote.ts';

	type NotificationItem = Awaited<ReturnType<typeof getNotifications>>['items'][number];

	// 1 ページ目（25 件）。query の取り直し（すべて既読にする）でも同じものを使うので、組み立てた query を持っておく
	const firstQuery = getNotifications({});
	const first = $derived(await firstQuery);
	/** 「さらに表示」で読み込んだページの数 */
	let extra = $state(0);
	/**
	 * 続きのページ（境目 before と query）。各ページは前のページの境目（nextBefore）より古い 25 件で、前のページが届いてから作る。
	 * 1 ページ目を取り直して境目が変わると（新しい通知が届いていた）、続きのページも新しい境目から取り直すので、
	 * 重複も抜けも出ない。query は $derived で持つ（その場で .current を読むだけだと、取得中に捨てられることがある）。
	 * getNotifications は呼ぶたびに別のオブジェクトを返すので、画面の行は境目で見分ける（作り直さない）
	 */
	const olderPages = $derived.by(() => {
		const pages: { before: string; query: ReturnType<typeof getNotifications> }[] = [];
		let next = first.nextBefore;
		while (pages.length < extra && next !== null) {
			const query = getNotifications({ before: next });
			pages.push({ before: next, query });
			if (!query.current) break;
			next = query.current.nextBefore;
		}
		return pages;
	});
	const olderQueries = $derived(olderPages.map((p) => p.query));
	const failed = $derived(olderQueries.find((q) => q.error));
	const loadingMore = $derived(!failed && olderQueries.some((q) => !q.current));
	const lastPage = $derived(olderQueries.length > 0 ? olderQueries.at(-1)!.current : first);
	const canLoadMore = $derived(
		!loadingMore && olderQueries.length === extra && lastPage?.hasMore === true
	);
	// 1 ページ目の hasUnread は、読み込んでいない分も含めた未読の有無（サーバーが未読数の行を読む）
	const hasUnread = $derived(first.hasUnread);
	// 閲覧者（共用アカウント）の通知は既読にならないので、まとめて既読にするボタンを出さない
	const canMarkRead = $derived(page.data.user?.role !== 'viewer');

	function more() {
		if (failed) void failed.refresh();
		else extra++;
	}

	async function open(id: string) {
		try {
			const { href } = await openNotification({ id });
			// 続きのページの通知は、手元の値も既読にしておく（サーバーが取り直すのは 1 ページ目だけ。戻ってきて同じページを
			// 出したとき、読み込んだ値が残っていると未読に見える）。閲覧者の通知は既読にならないので変えない
			if (canMarkRead) {
				for (const q of olderQueries) {
					const cur = q.current;
					if (cur?.items.some((n) => n.id === id))
						q.set({
							...cur,
							items: cur.items.map((n) => (n.id === id ? { ...n, read: true } : n))
						});
				}
			}
			await goto(href);
		} catch {
			toast.error(m.notifications_open_failed());
		}
	}

	async function readAll() {
		try {
			// 読み込んだページをすべて、同じ応答で取り直す（notifications.remote.ts の readAllNotifications）
			await readAllNotifications().updates(firstQuery, ...olderQueries);
		} catch {
			toast.error(m.notifications_read_failed());
		}
	}
</script>

<svelte:head><title>{m.notifications_title()} | Tact</title></svelte:head>

{#snippet row(n: NotificationItem)}
	<li>
		<button type="button" class={['notif', { unread: !n.read }]} onclick={() => open(n.id)}>
			<span class="avatar" style:--c={colorFor(n.actorName)}>{n.actorName[0]}</span>
			<span class="grid min-w-0 gap-0.5 text-left">
				<span class="truncate">
					<span class="font-medium">{n.actorName}</span>
					{m.notifications_summary({ summary: n.summary })}
				</span>
				<span class="truncate text-xs text-muted-foreground">
					{#if n.issueNumber === null}{n.projectKey}{:else}{n.projectKey}-{n.issueNumber}
						{n.issueTitle}{/if} · {formatDateTime(n.createdAt)}
				</span>
			</span>
			{#if !n.read}<span class="dot" aria-label={m.notifications_unread()}></span>{/if}
		</button>
	</li>
{/snippet}

<section class="grid w-full max-w-[800px] gap-4">
	<div class="flex items-center justify-between gap-4">
		<h1 class="m-0 text-xl font-bold">{m.notifications_title()}</h1>
		{#if canMarkRead}
			<button type="button" class="btn btn-outline btn-sm" disabled={!hasUnread} onclick={readAll}>
				{m.notifications_mark_all()}
			</button>
		{/if}
	</div>
	{#if first.items.length === 0 && !first.hasMore}
		<p class="card m-0 text-muted-foreground">{m.notifications_empty()}</p>
	{:else}
		<ul class="card list notif-list">
			{#each first.items as n (n.id)}{@render row(n)}{/each}
			{#each olderPages as { before, query } (before)}
				{#each query.current?.items ?? [] as n (n.id)}{@render row(n)}{/each}
			{/each}
		</ul>
		{#if failed}
			<p class="m-0 text-center text-sm text-muted-foreground">
				{m.notifications_load_failed()}
				<!-- 読み直している間も error は残る（届くまで）ので、loading で読み込み中を出す -->
				<button type="button" class="more" disabled={failed.loading} onclick={more}>
					{failed.loading ? m.list_loading() : m.notifications_retry()}
				</button>
			</p>
		{:else if loadingMore || canLoadMore}
			<button type="button" class="more" disabled={loadingMore} onclick={more}>
				{loadingMore ? m.list_loading() : m.notifications_more()}
			</button>
		{/if}
	{/if}
</section>

<style>
	.notif-list {
		padding: 0;
	}
	.notif {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		padding: 12px 16px;
		border: none;
		background: transparent;
		color: inherit;
		cursor: pointer;
	}
	.notif:hover {
		background: var(--muted);
	}
	.notif.unread {
		background: var(--ring-soft);
	}
	.dot {
		margin-left: auto;
		flex-shrink: 0;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--primary);
	}
	.more {
		padding: 4px;
		border: 0;
		background: none;
		text-align: center;
		font: inherit;
		font-size: 0.8125rem;
		color: var(--muted-foreground);
		cursor: pointer;
	}
	.more:hover:not(:disabled) {
		color: var(--foreground);
		text-decoration: underline;
	}
	.more:disabled {
		cursor: default;
	}
</style>
