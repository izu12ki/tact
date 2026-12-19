<script lang="ts">
	import { enhance } from '#lib/forms.ts';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import type { HeavyOp, MinRole } from '#lib/heavy-ops.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { toast } from '#lib/toast.svelte.ts';

	let { data, form } = $props();

	const ALL: [MinRole, string][] = [
		['admin', m.admin_settings_admin_only()],
		['member', m.admin_settings_admin_member()],
		['guest', m.admin_settings_admin_member_guest()]
	];
	// CSV 出力はゲストに広げない（顧客に課題とコメントをまとめて持ち出させない）
	const OPS: { op: HeavyOp; label: string; desc: string; choices: [MinRole, string][] }[] = [
		{
			op: 'api',
			label: m.admin_settings_api(),
			desc: m.admin_settings_api_desc(),
			choices: ALL
		},
		{
			op: 'export',
			label: m.admin_settings_export(),
			desc: m.admin_settings_export_desc(),
			choices: ALL.slice(0, 2)
		},
		{
			op: 'bulkEdit',
			label: m.admin_settings_bulk_edit(),
			desc: m.admin_settings_bulk_edit_desc(),
			choices: ALL
		}
	];

	$effect(() => {
		if (form?.saved) toast.success(m.admin_saved());
	});
</script>

<section class="grid w-full max-w-[960px] gap-6">
	<div class="grid gap-1">
		<h1 class="page-title">{m.admin_settings_title()}</h1>
		<p class="page-desc">{m.admin_settings_desc()}</p>
	</div>

	{#if form?.message}<FormAlert message={form.message} />{/if}

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.admin_settings_heavy_title()}</h2>
			<p class="card-desc">{m.admin_settings_heavy_desc()}</p>
			<p class="card-desc">{m.admin_settings_heavy_viewer_note()}</p>
		</div>
		<!-- 保存の後にフォームを初期の選択肢に戻さない（select の value は属性ではないので、戻すと最初の選択肢になり、
		     次の保存でその値を書いてしまう） -->
		<form
			method="POST"
			use:enhance={() =>
				async ({ update }) =>
					update({ reset: false })}
			class="grid gap-5"
		>
			{#each OPS as { op, label, desc, choices } (op)}
				<div class="field">
					<label class="label" for="heavy-{op}">{label}</label>
					<select class="select w-64" id="heavy-{op}" name={op} value={data.policy[op]}>
						{#each choices as [value, text] (value)}
							<option {value}>{text}</option>
						{/each}
					</select>
					<p class="hint">{desc}</p>
				</div>
			{/each}
			<div>
				<button type="submit" class="btn btn-primary">{m.admin_save()}</button>
			</div>
		</form>
	</div>
</section>
