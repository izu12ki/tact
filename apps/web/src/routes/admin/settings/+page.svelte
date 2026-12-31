<script lang="ts">
	import { enhance } from '#lib/forms.ts';
	import { appIconUrl } from '#lib/app-icon.ts';
	import { shrinkAvatar } from '#lib/avatar.ts';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import TactLogo from '#lib/components/TactLogo.svelte';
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

	/** 選んだ画像のプレビュー（object URL） */
	let iconPreview = $state<string | null>(null);
	/** 選んだ画像を縮めている間は「設定」を押せない */
	let shrinking = $state(false);
	const iconSrc = $derived(iconPreview ?? (data.appIconId ? appIconUrl(data.appIconId) : null));

	/** 選んだ画像をアイコン写真と同じく縮めて（avatar.ts の shrinkAvatar）、送るファイルを差し替える。縮められなければそのまま送る */
	async function pickIcon(e: Event & { currentTarget: HTMLInputElement }) {
		const input = e.currentTarget;
		const file = input.files?.[0];
		if (iconPreview) URL.revokeObjectURL(iconPreview);
		iconPreview = null;
		if (!file) return;
		shrinking = true;
		try {
			const small = await shrinkAvatar(file);
			if (small && input.files?.[0] === file) {
				const dt = new DataTransfer();
				dt.items.add(small);
				input.files = dt.files;
			}
			iconPreview = URL.createObjectURL(input.files?.[0] ?? file);
		} finally {
			shrinking = false;
		}
	}
</script>

<section class="grid w-full max-w-[960px] gap-6">
	<div class="grid gap-1">
		<h1 class="page-title">{m.admin_settings_title()}</h1>
		<p class="page-desc">{m.admin_settings_desc()}</p>
	</div>

	{#if form?.message}<FormAlert message={form.message} />{/if}

	<div class="card">
		<div class="card-head">
			<h2 class="card-title">{m.admin_settings_app_icon_title()}</h2>
			<p class="card-desc">{m.admin_settings_app_icon_desc()}</p>
		</div>
		<div class="flex flex-wrap items-end gap-4">
			{#if iconSrc}
				<img src={iconSrc} alt="" width="64" height="64" class="app-icon" />
			{:else}
				<TactLogo size={64} />
			{/if}
			<form
				method="POST"
				action="?/setAppIcon"
				enctype="multipart/form-data"
				class="flex flex-wrap items-end gap-2"
				{@attach enhance(() => async ({ result, update }) => {
					await update();
					if (result.type === 'success') {
						if (iconPreview) URL.revokeObjectURL(iconPreview);
						iconPreview = null;
					}
				})}
			>
				<div class="field">
					<label class="label" for="app-icon">{m.admin_settings_app_icon_file()}</label>
					<input
						class="input"
						id="app-icon"
						name="image"
						type="file"
						accept="image/png,image/jpeg,image/gif,image/webp"
						required
						onchange={pickIcon}
					/>
				</div>
				<button type="submit" class="btn btn-primary" disabled={shrinking}>
					{m.admin_settings_app_icon_set()}
				</button>
			</form>
			{#if data.appIconId}
				<form method="POST" action="?/removeAppIcon" {@attach enhance()}>
					<button type="submit" class="btn btn-outline">
						{m.admin_settings_app_icon_remove()}
					</button>
				</form>
			{/if}
		</div>
	</div>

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
			action="?/policy"
			{@attach enhance(
				() =>
					async ({ update }) =>
						update({ reset: false })
			)}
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

<style>
	/* サイドバーと同じ角の丸み（Tact のロゴと同じ、辺の 1/4） */
	.app-icon {
		width: 64px;
		height: 64px;
		border-radius: 16px;
		object-fit: cover;
	}
</style>
