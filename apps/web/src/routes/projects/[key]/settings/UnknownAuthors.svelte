<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { CircleCheck } from '@lucide/svelte';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import { findUnknownAuthors, reassignUnknown } from './unknown-authors.remote';

	let { projectKey }: { projectKey: string } = $props();

	type Found = Awaited<ReturnType<typeof findUnknownAuthors>>;

	/** 探した結果。null はまだ探していない */
	let found = $state.raw<Found | null>(null);
	/** 元の名前ごとの付け替え先の user id（'' は未選択） */
	let chosen = $state<Record<string, string>>({});
	let pending = $state(false);
	let message = $state('');
	let result = $state('');

	const countText = (a: Found['authors'][number]) =>
		[a.issues > 0 && `登録 ${a.issues}`, a.comments > 0 && `コメント ${a.comments}`]
			.filter(Boolean)
			.join('・');

	/** 400・409 はサーバーの文言を出し、それ以外は fallback を出す */
	const failure = (err: unknown, fallback: string) => {
		const { status, body } = (err ?? {}) as { status?: number; body?: { message?: string } };
		return (status === 400 || status === 409) && body?.message ? body.message : fallback;
	};

	async function find() {
		pending = true;
		message = '';
		try {
			found = await findUnknownAuthors({ key: projectKey });
		} catch (err) {
			message = failure(err, '探せませんでした');
		} finally {
			pending = false;
		}
	}

	async function reassign(name: string) {
		const userId = chosen[name];
		if (!userId) return;
		const target = found?.users.find((u) => u.id === userId);
		pending = true;
		message = '';
		result = '';
		try {
			const r = await reassignUnknown({ key: projectKey, name, userId });
			result = `${name} を ${target?.name ?? '選んだユーザー'} に付け替えました（課題 ${r.issues} 件・コメント ${r.comments} 件）`;
			delete chosen[name];
			found = await findUnknownAuthors({ key: projectKey });
			// 参加させたユーザーを、同じ画面のメンバーの一覧に出す
			await invalidateAll();
		} catch (err) {
			message = failure(err, '付け替えられませんでした');
		} finally {
			pending = false;
		}
	}
</script>

<div class="card">
	<div class="card-head">
		<h2 class="card-title">不明なユーザーを本人に付け替える</h2>
		<p class="card-desc">
			Backlog
			から取り込むときに不明なユーザーにした登録者とコメントの投稿者を、後から本人に付け替えます。本文・コメントの先頭に残した元の名前で探し、付け替えると先頭の名前を消します。プロジェクトに参加していないユーザーは参加させます。
		</p>
		<p class="card-desc">
			担当者は付け替えません。課題一覧のキーワードで「担当者（Backlog）:
			名前」を探し、まとめて操作で担当者を変えてください。
		</p>
	</div>
	<div>
		<button type="button" class="btn btn-outline" disabled={pending} onclick={find}>
			{found ? '探し直す' : '探す'}
		</button>
	</div>
	{#if message}<FormAlert {message} />{/if}
	{#if result}
		<div role="status" class="alert" data-testid="unknown-authors-result">
			<CircleCheck color="var(--c-green)" />
			<p class="m-0">{result}</p>
		</div>
	{/if}
	{#if found}
		{#if found.authors.length === 0}
			<p class="m-0 text-[0.8125rem] text-muted-foreground" data-testid="unknown-authors-empty">
				不明なユーザーにした登録者・投稿者はいません
			</p>
		{:else}
			<div
				class="grid-table"
				style="--cols: minmax(128px, 1fr) minmax(120px, 0.8fr) minmax(220px, 1.4fr) auto"
			>
				<div role="table" aria-label="不明なユーザーの付け替え" style="min-width: 640px">
					<div role="row" class="grid-table-head">
						<span role="columnheader">Backlog の名前</span>
						<span role="columnheader">件数</span>
						<span role="columnheader">付け替え先</span>
						<span role="columnheader"><span class="sr-only">操作</span></span>
					</div>
					{#each found.authors as author (author.name)}
						<div role="row" class="row">
							<span role="cell" class="truncate font-medium">{author.name}</span>
							<span role="cell" class="text-[0.8125rem] text-muted-foreground">
								{countText(author)}
							</span>
							<span role="cell">
								<select
									class="select w-full"
									aria-label={`${author.name} の付け替え先`}
									bind:value={chosen[author.name]}
									disabled={pending}
								>
									<option value="">選んでください</option>
									{#each found.users as u (u.id)}
										<option value={u.id}>{u.name}（{u.email}）</option>
									{/each}
								</select>
							</span>
							<span role="cell">
								<button
									type="button"
									class="btn btn-primary"
									disabled={pending || !chosen[author.name]}
									onclick={() => reassign(author.name)}
								>
									付け替える
								</button>
							</span>
						</div>
					{/each}
				</div>
			</div>
		{/if}
	{/if}
</div>

<style>
	.row {
		min-height: 52px;
		padding-block: 8px;
	}
</style>
