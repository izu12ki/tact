<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { Archive, CircleCheck, TriangleAlert } from '@lucide/svelte';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import RolePill from '#lib/components/RolePill.svelte';
	import {
		formatImportFailure,
		formatImportPreview,
		formatImportResult,
		inviteAllowed,
		MAX_IMPORT_USERS,
		mergeImportResults,
		readBacklogUsers,
		sendImportChunks,
		skipLabel,
		type BacklogUserRow,
		type ImportRole,
		type UserImportResult,
		type UserImportSkip
	} from '#lib/backlog-users.ts';
	import { decodeCsv } from '#lib/csv.ts';
	import { roleLabel } from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { previewUserImport, runUserImport } from './user-import.remote';

	type Plan = Awaited<ReturnType<typeof previewUserImport>>;
	type PlanRow = Plan['rows'][number];

	// 権限が弱い順（ROLES と同じ並び）。Backlog からの取り込みでは閲覧者を選べない
	const roles = ['guest', 'member', 'admin'] as const;

	let input = $state<HTMLInputElement>();
	/** 確認画面。実行時は CSV の行にチェックとロールを足して送る（サーバーが計画を作り直す） */
	let preview = $state.raw<{ plan: Plan; rows: BacklogUserRow[] } | null>(null);
	/** 行番号ごとの招待ロール */
	let roleOf = $state<Record<number, ImportRole>>({});
	/** チェックを外した行番号 */
	let unchecked = $state<Record<number, boolean>>({});
	let pending = $state(false);
	let message = $state('');
	let result = $state('');
	/** 取り込みの進み具合（送り終えた人数と、送る人数）。取り込み中だけ値を持つ */
	let progress = $state<{ sent: number; total: number } | null>(null);

	/** 処理対象になる行か。招待は選んだロールで参加プロジェクトなしでも招待できるかが変わる */
	const importable = (r: PlanRow) =>
		r.action === 'join' ||
		(r.action === 'invite' && inviteAllowed(roleOf[r.rowNumber], r.projects.length));
	/** 取り込まない行はその理由、取り込む行は null */
	const skipOf = (r: PlanRow): UserImportSkip | null =>
		r.reason ?? (!importable(r) ? 'no_projects' : unchecked[r.rowNumber] ? 'unselected' : null);
	/** 確認画面の内訳。実行ボタンの人数と、取り込めない理由の説明に使う */
	const tally = $derived.by(() => {
		const t = { invite: 0, join: 0, skipped: {} as Partial<Record<UserImportSkip, number>> };
		for (const r of preview?.plan.rows ?? []) {
			const skip = skipOf(r);
			if (skip) t.skipped[skip] = (t.skipped[skip] ?? 0) + 1;
			else if (r.action === 'invite') t.invite += 1;
			else t.join += 1;
		}
		return t;
	});
	const count = $derived(tally.invite + tally.join);
	/** チェックを付けられる行のうち、付いている数 */
	const selectable = $derived((preview?.plan.rows ?? []).filter(importable));
	const checkedCount = $derived(selectable.filter((r) => !unchecked[r.rowNumber]).length);

	/** すべて選ぶ／すべて外す。外すときは今選べない行も外し、ロールを変えて選べるようになっても付かないようにする */
	function checkAll(on: boolean) {
		unchecked = on
			? {}
			: Object.fromEntries((preview?.plan.rows ?? []).map((r) => [r.rowNumber, true]));
	}

	/** 400・409 はサーバーの文言を出し、それ以外は fallback を出す */
	const failure = (err: unknown, fallback: string) => {
		const { status, body } = (err ?? {}) as { status?: number; body?: { message?: string } };
		return (status === 400 || status === 409) && body?.message ? body.message : fallback;
	};

	/** 確認画面を閉じる。同じ CSV を選び直しても読み込めるように選択も空にする */
	function close() {
		preview = null;
		if (input) input.value = '';
	}

	async function pick(file: File | undefined) {
		preview = null;
		message = '';
		result = '';
		if (!file) return;
		const read = readBacklogUsers(decodeCsv(new Uint8Array(await file.arrayBuffer())));
		if (!read.ok) {
			message = read.message;
			close();
			return;
		}
		pending = true;
		try {
			const plan = await previewUserImport({ rows: read.rows });
			roleOf = Object.fromEntries(plan.rows.map((r) => [r.rowNumber, r.role]));
			unchecked = {};
			preview = { plan, rows: read.rows };
		} catch (err) {
			message = failure(err, m.import_load_failed());
			close();
		} finally {
			pending = false;
		}
	}

	async function run() {
		if (!preview) return;
		pending = true;
		message = '';
		result = '';
		const { plan, rows } = preview;
		// 取り込まない行は送らずにここで理由を数え（確認画面の内訳と同じ）、取り込む行を sendImportChunks で分けて送る。
		// Workers の無料プランでは 1 リクエストの D1 への問い合わせと招待メールの送信が 50 回までのため
		const unsent: UserImportResult = {
			invited: 0,
			joined: 0,
			skipped: {},
			inviteFailed: [],
			mailFailed: []
		};
		const targets: (BacklogUserRow & { include: boolean; role: ImportRole })[] = [];
		rows.forEach((row, i) => {
			const skip = skipOf(plan.rows[i]);
			if (skip) unsent.skipped[skip] = (unsent.skipped[skip] ?? 0) + 1;
			else targets.push({ ...row, include: true, role: roleOf[row.rowNumber] });
		});
		progress = { sent: 0, total: targets.length };
		try {
			const outcome = await sendImportChunks(
				targets,
				(rows) => runUserImport({ rows }),
				(n) => (progress = { sent: n, total: targets.length })
			);
			const done = formatImportResult(mergeImportResults([unsent, ...outcome.results]));
			if (outcome.ok) {
				close();
				result = done;
			} else {
				const cause = failure(outcome.error, m.import_users_failed_midway());
				message = formatImportFailure(cause, targets.length, outcome.sent);
				// 済んだ回があれば、その分の結果も出す
				if (outcome.sent > 0) result = m.import_users_partial_result({ result: done });
			}
			// 途中で失敗しても、それまでの分は招待できているので、招待中の一覧を読み直す
			await invalidateAll();
		} finally {
			progress = null;
			pending = false;
		}
	}
</script>

<div class="card">
	<div class="card-head">
		<h2 class="card-title">{m.import_users_title()}</h2>
		<p class="card-desc">{m.import_users_desc()}</p>
	</div>
	<div class="field max-w-[420px]">
		<label class="label" for="backlog-users-csv">{m.import_users_csv()}</label>
		<input
			bind:this={input}
			class="input"
			id="backlog-users-csv"
			type="file"
			accept=".csv,text/csv"
			disabled={pending}
			onchange={(e) => pick(e.currentTarget.files?.[0])}
		/>
	</div>
	{#if message}<FormAlert {message} />{/if}
	{#if result}
		<div role="status" class="alert">
			<CircleCheck color="var(--c-green)" />
			<div>{result}</div>
		</div>
	{/if}

	{#if preview}
		{const { plan } = $derived(preview)}
		<div class="grid gap-4">
			{#if plan.missingKeys.length > 0}
				<div class="alert">
					<TriangleAlert color="var(--c-amber)" />
					<div class="grid gap-1">
						<p class="m-0">{m.import_users_missing_projects()}</p>
						<p class="mono m-0 text-[0.8125rem]" data-testid="missing-keys">
							{plan.missingKeys.join(m.admin_list_sep())}
						</p>
						<p class="m-0 text-[0.8125rem] text-muted-foreground">
							{m.import_users_missing_before()}<a class="link" href="/admin/projects/new">
								{m.import_users_missing_link()}
							</a>{m.import_users_missing_after()}
						</p>
					</div>
				</div>
			{/if}
			{#if plan.archivedKeys.length > 0}
				<div class="alert">
					<Archive class="text-muted-foreground" />
					<p class="m-0">
						{m.import_users_archived()}
						<span class="mono">{plan.archivedKeys.join(m.admin_list_sep())}</span>
					</p>
				</div>
			{/if}

			<div
				class="grid-table preview"
				style="--cols: 96px minmax(104px, 0.9fr) minmax(176px, 1.2fr) 232px minmax(144px, 1fr) 152px"
			>
				<div role="table" aria-label={m.import_users_table()} style="min-width: 920px">
					<div role="row" class="grid-table-head">
						<span role="columnheader">
							<label class="flex items-center gap-2">
								<input
									type="checkbox"
									aria-label={m.import_users_select_all()}
									checked={selectable.length > 0 && checkedCount === selectable.length}
									indeterminate={checkedCount > 0 && checkedCount < selectable.length}
									disabled={selectable.length === 0 || pending}
									onchange={(e) => checkAll(e.currentTarget.checked)}
								/>
								{m.import_users_include_col()}
							</label>
						</span>
						<span role="columnheader">{m.admin_name()}</span>
						<span role="columnheader">{m.admin_email()}</span>
						<span role="columnheader">{m.admin_role()}</span>
						<span role="columnheader">{m.import_users_projects_col()}</span>
						<span role="columnheader">{m.import_users_action_col()}</span>
					</div>
					{#each plan.rows as row (row.rowNumber)}
						{const ok = $derived(importable(row))}
						{const label = $derived(row.name || row.email)}
						<div role="row" class={['row', { 'text-muted-foreground': !ok }]}>
							<span role="cell">
								<input
									type="checkbox"
									aria-label={m.import_users_include({ label })}
									checked={ok && !unchecked[row.rowNumber]}
									disabled={!ok || pending}
									onchange={(e) => (unchecked[row.rowNumber] = !e.currentTarget.checked)}
								/>
							</span>
							<span role="cell" class="truncate font-medium">{row.name}</span>
							<span
								role="cell"
								class="truncate text-[0.8125rem] text-muted-foreground"
								title={row.email}
							>
								{row.email}
							</span>
							<span role="cell" class="flex items-center gap-2">
								{#if row.action === 'invite'}
									<select
										class="select w-28 shrink-0"
										aria-label={m.import_users_role_label({ label })}
										bind:value={roleOf[row.rowNumber]}
										disabled={pending}
									>
										{#each roles as value (value)}
											<option {value}>{roleLabel(value)}</option>
										{/each}
									</select>
									<span class="truncate text-xs text-muted-foreground">{row.backlogRole}</span>
								{:else if row.action === 'join'}
									<RolePill role={row.role} />
								{:else}
									<span class="truncate text-xs">{row.backlogRole}</span>
								{/if}
							</span>
							<span role="cell" class="text-[0.8125rem]">
								{(ok && row.projects.map((p) => p.name).join(m.admin_list_sep())) || '—'}
							</span>
							<span role="cell" class="text-[0.8125rem]">
								{#if row.reason}
									{skipLabel(row.reason)}
								{:else if !ok}
									{skipLabel('no_projects')}
								{:else if row.action === 'invite'}
									{m.import_users_invite()}
								{:else}
									{m.import_users_join()}
								{/if}
							</span>
						</div>
					{/each}
				</div>
			</div>

			{#if count > MAX_IMPORT_USERS}
				<FormAlert message={m.import_users_max({ max: MAX_IMPORT_USERS })} />
			{/if}
			<div class="grid gap-1" id="backlog-import-summary" data-testid="import-summary">
				<p class="m-0">{formatImportPreview(tally)}</p>
				{#if tally.skipped.no_projects}
					<p class="m-0 text-[0.8125rem] text-muted-foreground">
						{m.import_users_no_projects_hint()}
					</p>
				{/if}
			</div>
			<div class="flex gap-2">
				<button
					type="button"
					class="btn btn-primary"
					aria-describedby="backlog-import-summary"
					disabled={pending || count === 0 || count > MAX_IMPORT_USERS}
					onclick={run}
				>
					{m.import_users_run({ count })}
				</button>
				<button type="button" class="btn btn-outline" disabled={pending} onclick={close}>
					{m.import_cancel()}
				</button>
			</div>
			{#if progress}
				<p role="status" class="m-0 text-[0.8125rem] text-muted-foreground">
					{m.import_users_progress({ sent: progress.sent, total: progress.total })}
				</p>
			{/if}
		</div>
	{/if}
</div>

<style>
	/* 1,000 行でも実行ボタンが遠くならないよう、表の中でスクロールする */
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
	.preview input[type='checkbox'] {
		accent-color: var(--primary);
	}
</style>
