<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { CircleCheck, TriangleAlert } from '@lucide/svelte';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import {
		carryOver,
		formatIssueImportResult,
		formatIssueRange,
		MAX_CSV_BYTES,
		readBacklogIssues,
		type BacklogIssueRow
	} from '#lib/backlog-issues.ts';
	import { convertBacklogRows, keysWithBacklogNotation } from '#lib/backlog-notation.ts';
	import { decodeCsv } from '#lib/csv.ts';
	import { fieldLabel } from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { previewIssueImport, runIssueImport } from './issue-import.remote';

	let { projectKey }: { projectKey: string } = $props();

	type Plan = Awaited<ReturnType<typeof previewIssueImport>>;
	type Person = Plan['people'][number];
	type Notation = 'markdown' | 'backlog';

	const MATCH_LABEL: Record<Person['match'], () => string> = {
		auto: m.import_match_auto,
		ambiguous: m.import_match_ambiguous,
		pending: m.import_match_pending,
		none: m.import_match_none,
		same_name: m.import_match_same_name
	};

	let input = $state<HTMLInputElement>();
	/** CSV から読んだままの行 */
	let read = $state.raw<BacklogIssueRow[]>([]);
	/** 本文とコメントの書き方。Backlog 記法なら Markdown に変換して送る */
	let notation = $state<Notation>('markdown');
	/** Backlog 記法が見つかった課題のキー */
	let notationKeys = $state.raw<string[]>([]);
	/** 確認画面。rows は送る行（変換済み）。実行時は行・人の対応表・リリース予定日を送る（サーバーが計画を作り直す） */
	let preview = $state.raw<{ plan: Plan; rows: BacklogIssueRow[] } | null>(null);
	/** 人のキー（Person.key。Backlog のユーザー ID か名前）ごとの対応先の user id。'' は不明なユーザー */
	let chosen = $state<Record<string, string>>({});
	/** 新しく作るマイルストーンの名前ごとのリリース予定日（'YYYY-MM-DD'。'' は日付なし） */
	let releaseDates = $state<Record<string, string>>({});
	let pending = $state(false);
	let message = $state('');
	let result = $state('');

	const usersById = $derived(new Map((preview?.plan.users ?? []).map((u) => [u.id, u])));
	const unmatched = $derived((preview?.plan.people ?? []).filter((p) => !chosen[p.key]));
	const created = $derived.by(() => {
		const c = preview?.plan.created;
		if (!c) return [];
		const kinds: [string, string[]][] = [
			[fieldLabel('status'), c.statuses],
			[fieldLabel('type'), c.types],
			[fieldLabel('category'), c.categories]
		];
		return kinds.filter(([, names]) => names.length > 0);
	});
	const summary = $derived.by(() => {
		if (!preview) return '';
		const { issues, comments, firstNumber, lastNumber } = preview.plan;
		if (issues === 0) return m.import_issues_none();
		const range = formatIssueRange(firstNumber, lastNumber);
		return m.import_issues_summary({ issues, range, comments });
	});
	/** 「、」で並べる（多いときは先頭だけ） */
	const keyList = (keys: string[]) =>
		[
			...keys.slice(0, 10),
			...(keys.length > 10 ? [m.import_more({ count: keys.length - 10 })] : [])
		].join(m.admin_list_sep());

	/** Backlog と違う番号になる課題を、理由ごとに「PROJ-2 → #10」の形で並べる */
	const renumbered = $derived.by(() => {
		const list = preview?.plan.renumbered ?? [];
		const text = (reason: Plan['renumbered'][number]['reason']) =>
			keyList(list.filter((x) => x.reason === reason).map((x) => `${x.key} → #${x.number}`));
		return { taken: text('taken'), key: text('key') };
	});

	const usesText = (u: Person['uses']) =>
		[
			u.reporter > 0 && m.import_uses_reporter({ count: u.reporter }),
			u.assignee > 0 && m.import_uses_assignee({ count: u.assignee }),
			u.comment > 0 && m.import_uses_comment({ count: u.comment })
		]
			.filter(Boolean)
			.join(m.admin_dot_sep());

	/** 400・409 はサーバーの文言を出し、それ以外は fallback を出す */
	const failure = (err: unknown, fallback: string) => {
		const { status, body } = (err ?? {}) as { status?: number; body?: { message?: string } };
		return (status === 400 || status === 409) && body?.message ? body.message : fallback;
	};

	/** 確認画面を閉じる。同じ CSV を選び直しても読み込めるように選択も空にする */
	function close() {
		preview = null;
		read = [];
		if (input) input.value = '';
	}

	/** 選んだ書き方で行を作り、確認画面を作り直す。人の対応付けとリリース予定日は入れた分を保つ */
	async function load() {
		const rows = notation === 'backlog' ? convertBacklogRows(read) : read;
		pending = true;
		message = '';
		try {
			const plan = await previewIssueImport({ key: projectKey, rows });
			const auto = new Map(plan.people.map((p) => [p.key, p.userId ?? '']));
			chosen = carryOver(chosen, [...auto.keys()], (key) => auto.get(key) ?? '');
			releaseDates = carryOver(releaseDates, plan.created.milestones, () => '');
			preview = { plan, rows };
		} catch (err) {
			message = failure(err, m.import_load_failed());
			close();
		} finally {
			pending = false;
		}
	}

	async function pick(file: File | undefined) {
		preview = null;
		message = '';
		result = '';
		if (!file) return;
		if (file.size > MAX_CSV_BYTES) {
			message = m.import_csv_too_large();
			close();
			return;
		}
		const parsed = readBacklogIssues(decodeCsv(new Uint8Array(await file.arrayBuffer())));
		if (!parsed.ok) {
			message = parsed.message;
			close();
			return;
		}
		read = parsed.rows;
		notationKeys = keysWithBacklogNotation(read);
		notation = notationKeys.length > 0 ? 'backlog' : 'markdown';
		chosen = {};
		releaseDates = {};
		await load();
	}

	async function run() {
		if (!preview) return;
		pending = true;
		message = '';
		try {
			const r = await runIssueImport({
				key: projectKey,
				rows: preview.rows,
				people: preview.plan.people.map((p) => ({ key: p.key, userId: chosen[p.key] || null })),
				milestones: preview.plan.created.milestones.map((name) => ({
					name,
					releaseDate: releaseDates[name] ?? ''
				}))
			});
			close();
			result = formatIssueImportResult(r);
			// 作ったステータス・カテゴリーや参加者を、同じ画面の一覧に出す
			await invalidateAll();
		} catch (err) {
			message = failure(err, m.import_issues_failed());
		} finally {
			pending = false;
		}
	}
</script>

<div class="card">
	<div class="card-head">
		<h2 class="card-title">{m.import_issues_title()}</h2>
		<p class="card-desc">{m.import_issues_desc()}</p>
	</div>
	<div class="field max-w-[420px]">
		<label class="label" for="backlog-issues-csv">{m.import_issues_csv()}</label>
		<input
			bind:this={input}
			class="input"
			id="backlog-issues-csv"
			type="file"
			accept=".csv,text/csv"
			disabled={pending}
			onchange={(e) => pick(e.currentTarget.files?.[0])}
		/>
	</div>
	{#if message}<FormAlert {message} />{/if}
	{#if result}
		<div role="status" class="alert" data-testid="issue-import-result">
			<CircleCheck color="var(--c-green)" />
			<div class="grid gap-1">
				<p class="m-0">{result}</p>
				<a class="link" href={`/projects/${projectKey}`}>{m.import_view_issues()}</a>
			</div>
		</div>
	{/if}

	{#if preview}
		{const { plan } = $derived(preview)}
		<div class="grid gap-4">
			<p class="m-0 font-medium" data-testid="issue-import-summary">{summary}</p>

			{#if plan.alreadyImported.length > 0}
				<FormAlert
					message={m.import_already_imported({
						keys: plan.alreadyImported.join(m.admin_list_sep())
					})}
				/>
			{/if}
			{#if plan.backlogProjects.length > 1}
				<div class="alert">
					<TriangleAlert color="var(--c-amber)" />
					<p class="m-0">
						{m.import_multiple_projects()}
						<span class="mono">{plan.backlogProjects.join(m.admin_list_sep())}</span>
					</p>
				</div>
			{/if}

			<div class="field max-w-[420px]">
				<label class="label" for="backlog-notation">{m.import_notation()}</label>
				<select
					class="select w-full"
					id="backlog-notation"
					value={notation}
					disabled={pending}
					onchange={(e) => {
						notation = e.currentTarget.value as Notation;
						load();
					}}
				>
					<option value="markdown">{m.import_notation_markdown()}</option>
					<option value="backlog">{m.import_notation_backlog()}</option>
				</select>
				<p class="m-0 text-[0.8125rem] text-muted-foreground">
					{m.import_notation_hint()}
				</p>
			</div>
			{#if notationKeys.length > 0}
				<div class="alert" data-testid="issue-import-notation">
					<TriangleAlert color="var(--c-amber)" />
					<p class="m-0">
						{#if notation === 'backlog'}
							{m.import_notation_converting({ code: '{code}' })}
						{:else}
							{m.import_notation_found({ code: '{code}' })}
						{/if}
						<span class="mono">{keyList(notationKeys)}</span>
					</p>
				</div>
			{/if}

			{#if renumbered.taken || renumbered.key}
				<div class="alert" data-testid="issue-import-renumbered">
					<TriangleAlert color="var(--c-amber)" />
					<div class="grid gap-1">
						{#if renumbered.taken}
							<p class="m-0">
								{m.import_renumbered_taken()}
								<span class="mono">{renumbered.taken}</span>
							</p>
						{/if}
						{#if renumbered.key}
							<p class="m-0">
								{m.import_renumbered_key({ key: projectKey })}
								<span class="mono">{renumbered.key}</span>
							</p>
						{/if}
						<p class="m-0 text-[0.8125rem] text-muted-foreground">
							{m.import_renumbered_hint()}
						</p>
					</div>
				</div>
			{/if}

			{#if created.length > 0 || plan.created.milestones.length > 0}
				<div class="grid gap-1" data-testid="issue-import-created">
					<p class="m-0 text-[0.8125rem] font-medium">{m.import_created_title()}</p>
					{#each created as [label, names] (label)}
						<p class="m-0 text-[0.8125rem]">{label}: {names.join(m.admin_list_sep())}</p>
					{/each}
					{#if plan.created.milestones.length > 0}
						<div class="grid gap-1.5" data-testid="issue-import-milestones">
							<p class="m-0 text-[0.8125rem]">{m.import_milestones_release()}</p>
							{#each plan.created.milestones as name (name)}
								<div class="flex flex-wrap items-center gap-2 pl-3">
									<span class="min-w-[96px] text-[0.8125rem]">{name}</span>
									<input
										class="input w-auto"
										type="date"
										aria-label={m.import_release_date_label({ name })}
										bind:value={releaseDates[name]}
										disabled={pending}
									/>
								</div>
							{/each}
							<p class="m-0 text-[0.8125rem] text-muted-foreground">
								{m.import_milestones_hint()}
							</p>
						</div>
					{/if}
				</div>
			{/if}

			{#if plan.customFieldColumns.length > 0}
				<div class="grid gap-1" data-testid="issue-import-custom-field-columns">
					<p class="m-0 text-[0.8125rem] font-medium">{m.import_custom_field_columns()}</p>
					<p class="m-0 text-[0.8125rem]">
						{m.import_custom_field_columns_desc({
							columns: plan.customFieldColumns.join(m.admin_list_sep())
						})}
					</p>
				</div>
			{/if}

			{#if plan.extraColumns.length > 0}
				<div class="grid gap-1" data-testid="issue-import-extra-columns">
					<p class="m-0 text-[0.8125rem] font-medium">{m.import_extra_columns()}</p>
					<p class="m-0 text-[0.8125rem]">
						{m.import_extra_columns_desc({ columns: plan.extraColumns.join(m.admin_list_sep()) })}
					</p>
				</div>
			{/if}

			{#if plan.rowErrors.length > 0}
				<div class="alert">
					<TriangleAlert color="var(--c-amber)" />
					<div class="grid gap-1" data-testid="issue-import-row-errors">
						<p class="m-0">{m.import_row_errors()}</p>
						<ul class="m-0 grid gap-0.5 pl-5 text-[0.8125rem]">
							{#each plan.rowErrors as e (e.rowNumber)}
								<li>
									{m.import_row_error({
										row: e.rowNumber,
										key: e.key || m.import_no_key(),
										reason: e.reason
									})}
								</li>
							{/each}
						</ul>
					</div>
				</div>
			{/if}

			{#if plan.adjusted.length > 0}
				<div class="alert">
					<TriangleAlert color="var(--c-amber)" />
					<div class="grid gap-1" data-testid="issue-import-adjusted">
						<p class="m-0">
							{m.import_adjusted()}
						</p>
						<ul class="m-0 grid gap-0.5 pl-5 text-[0.8125rem]">
							{#each plan.adjusted as a (a.key)}
								<li><span class="mono">{a.key}</span>: {a.notes.join(m.admin_list_sep())}</li>
							{/each}
						</ul>
					</div>
				</div>
			{/if}

			{#if plan.people.length > 0}
				{#if unmatched.length > 0}
					<div class="alert">
						<TriangleAlert color="var(--c-amber)" />
						<div class="grid gap-1">
							<p class="m-0">{m.import_unmatched()}</p>
							{#if unmatched.some((p) => p.sameName)}
								<p class="m-0">{m.import_unmatched_same_name()}</p>
							{/if}
							{#if unmatched.some((p) => p.match === 'pending')}
								<p class="m-0">{m.import_unmatched_pending()}</p>
							{/if}
						</div>
					</div>
				{/if}
				<div
					class="grid-table preview"
					style="--cols: minmax(128px, 1fr) minmax(128px, 0.9fr) minmax(220px, 1.4fr) minmax(144px, 1fr)"
				>
					<div role="table" aria-label={m.import_people_table()} style="min-width: 680px">
						<div role="row" class="grid-table-head">
							<span role="columnheader">{m.import_backlog_name()}</span>
							<span role="columnheader">{m.import_appears()}</span>
							<span role="columnheader">{m.import_tool_user()}</span>
							<span role="columnheader">{m.import_note()}</span>
						</div>
						{#each plan.people as person (person.key)}
							{const selected = $derived(usersById.get(chosen[person.key]))}
							{const label = $derived(
								person.sameName
									? m.admin_name_paren({
											name: person.name,
											detail: person.samples.join(m.admin_list_sep())
										})
									: person.name
							)}
							<div role="row" class="row">
								<span role="cell" class="grid min-w-0">
									<span class="truncate font-medium">{person.name}</span>
									<!-- 同じ名前の別人を見分けられるよう、出てくる課題のキーを出す -->
									<span class="mono truncate text-[0.75rem] text-muted-foreground">
										{person.samples.join(m.admin_list_sep())}
									</span>
								</span>
								<span role="cell" class="text-[0.8125rem] text-muted-foreground">
									{usesText(person.uses)}
								</span>
								<span role="cell">
									<select
										class="select w-full"
										aria-label={m.import_target_label({ label })}
										bind:value={chosen[person.key]}
										disabled={pending}
									>
										<option value="">{m.import_unknown_user()}</option>
										{#each plan.users as u (u.id)}
											<option value={u.id}>
												{m.admin_name_paren({ name: u.name, detail: u.email })}
											</option>
										{/each}
									</select>
								</span>
								<span role="cell" class="grid text-[0.8125rem]">
									<span>{MATCH_LABEL[person.match]()}</span>
									{#if selected && !selected.member}
										<span class="text-muted-foreground">{m.import_will_join()}</span>
									{/if}
								</span>
							</div>
						{/each}
					</div>
				</div>
			{/if}

			<div class="flex gap-2">
				<button
					type="button"
					class="btn btn-primary"
					disabled={pending || plan.issues === 0 || plan.alreadyImported.length > 0}
					onclick={run}
				>
					{m.import_run({ count: plan.issues })}
				</button>
				<button type="button" class="btn btn-outline" disabled={pending} onclick={close}>
					{m.import_cancel()}
				</button>
			</div>
		</div>
	{/if}
</div>

<style>
	/* 人が多くても実行ボタンが遠くならないよう、表の中でスクロールする */
	.preview {
		max-height: 480px;
		overflow-y: auto;
	}
	.preview .grid-table-head {
		position: sticky;
		top: 0;
		z-index: 1;
		background: color-mix(in oklch, var(--muted) 70%, var(--card));
	}
	.row {
		min-height: 52px;
		padding-block: 8px;
	}
</style>
