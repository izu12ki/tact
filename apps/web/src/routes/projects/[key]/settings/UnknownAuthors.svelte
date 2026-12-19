<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { CircleCheck } from '@lucide/svelte';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import { m } from '#lib/paraglide/messages.js';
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
		[
			a.issues > 0 && m.import_uses_reporter({ count: a.issues }),
			a.assigned > 0 && m.import_uses_assignee({ count: a.assigned }),
			a.comments > 0 && m.import_uses_comment({ count: a.comments })
		]
			.filter(Boolean)
			.join(m.admin_dot_sep());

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
			message = failure(err, m.import_unknown_find_failed());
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
			result = m.import_unknown_reassigned({
				name,
				target: target?.name ?? m.import_unknown_selected_user(),
				issues: r.issues,
				assigned: r.assigned,
				comments: r.comments
			});
			delete chosen[name];
		} catch (err) {
			message = failure(err, m.import_unknown_reassign_failed());
			pending = false;
			return;
		}
		// 付け替えた後の読み直しに失敗しても、付け替えは済んでいる（「探し直す」で読み直せる）
		try {
			found = await findUnknownAuthors({ key: projectKey });
			// 参加させたユーザーを、同じ画面のメンバーの一覧に出す
			await invalidateAll();
		} catch {
			found = null;
		} finally {
			pending = false;
		}
	}
</script>

<div class="card">
	<div class="card-head">
		<h2 class="card-title">{m.import_unknown_title()}</h2>
		<p class="card-desc">{m.import_unknown_desc()}</p>
	</div>
	<div>
		<button type="button" class="btn btn-outline" disabled={pending} onclick={find}>
			{found ? m.import_unknown_search_again() : m.import_unknown_search()}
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
				{m.import_unknown_empty()}
			</p>
		{:else}
			<div
				class="grid-table"
				style="--cols: minmax(128px, 1fr) minmax(120px, 0.8fr) minmax(220px, 1.4fr) auto"
			>
				<div role="table" aria-label={m.import_unknown_table()} style="min-width: 640px">
					<div role="row" class="grid-table-head">
						<span role="columnheader">{m.import_backlog_name()}</span>
						<span role="columnheader">{m.import_unknown_count()}</span>
						<span role="columnheader">{m.import_unknown_target()}</span>
						<span role="columnheader"><span class="sr-only">{m.admin_actions()}</span></span>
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
									aria-label={m.import_unknown_target_label({ name: author.name })}
									bind:value={chosen[author.name]}
									disabled={pending}
								>
									<option value="">{m.import_unknown_choose()}</option>
									{#each found.users as u (u.id)}
										<option value={u.id}>
											{m.admin_name_paren({ name: u.name, detail: u.email })}
										</option>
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
									{m.import_unknown_reassign()}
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
