<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import UserAvatar from './UserAvatar.svelte';

	interface Props {
		/** 見出しの要素には `${id}-label` の id を付けること */
		id: string;
		/** フォームに送るチェックボックスの name（選んだ数だけ同じ name で送る） */
		name: string;
		/** avatar を付けると、選択肢と選んだものの前にその人のアイコンを出す（担当者など） */
		options: { value: string; label: string; avatar?: { name: string; image?: string | null } }[];
		selected?: string[];
		placeholder?: string;
		disabled?: boolean;
		'aria-describedby'?: string;
		/** 選択肢を開く向き。画面の下に固定した欄の中では上に開く（下に開くと画面の外に出る） */
		placement?: 'below' | 'above';
	}
	let {
		id,
		name,
		options,
		selected = $bindable([]),
		placeholder = m.select_placeholder(),
		disabled = false,
		'aria-describedby': describedBy,
		placement = 'below'
	}: Props = $props();

	let root: HTMLDetailsElement;
	const chosen = $derived(options.filter((o) => selected.includes(o.value)));
	const summary = $derived(chosen.map((o) => o.label).join(m.list_name_separator()));
	const withAvatars = $derived(chosen.some((o) => o.avatar));

	function closeOnOutside(e: PointerEvent) {
		if (root.open && !root.contains(e.target as Node)) root.open = false;
	}
	function closeOnEscape(e: KeyboardEvent) {
		if (e.key === 'Escape' && root.open) {
			root.open = false;
			root.querySelector('summary')?.focus();
		}
	}
</script>

<svelte:window onpointerdown={closeOnOutside} onkeydown={closeOnEscape} />

<details class={['multi', { disabled }]} bind:this={root}>
	<summary
		class="select"
		{id}
		aria-disabled={disabled || undefined}
		onclick={(e) => {
			if (disabled) e.preventDefault();
		}}
		aria-labelledby={`${id}-label ${id}-value`}
		aria-describedby={describedBy}
	>
		{#if withAvatars}
			<!-- 区切りの「、」も文字で書き、名前の並び（読み上げ・表示の確かめ）は文字だけのときと同じにする -->
			<span id={`${id}-value`} class="chips">
				{#each chosen as o, i (o.value)}
					{#if i > 0}<span>{m.list_name_separator()}</span>{/if}<span class="chip">
						{#if o.avatar}<UserAvatar name={o.avatar.name} image={o.avatar.image} />{/if}<span
							class="truncate"
						>
							{o.label}
						</span>
					</span>
				{/each}
			</span>
		{:else}
			<span id={`${id}-value`} class={['truncate', { 'text-muted-foreground': !summary }]}>
				{summary || placeholder}
			</span>
		{/if}
	</summary>
	<div
		class={['menu', { above: placement === 'above' }]}
		role="group"
		aria-labelledby={`${id}-label`}
	>
		{#each options as o (o.value)}
			<label class="option">
				<input type="checkbox" {name} value={o.value} bind:group={selected} {disabled} />
				{#if o.avatar}<UserAvatar name={o.avatar.name} image={o.avatar.image} />{/if}
				<span class="truncate">{o.label}</span>
			</label>
		{:else}
			<p class="m-0 px-2 py-1.5 text-[0.8125rem] text-muted-foreground">
				{m.select_no_options()}
			</p>
		{/each}
	</div>
</details>

<style>
	.multi {
		position: relative;
	}
	summary {
		display: flex;
		align-items: center;
		cursor: pointer;
		list-style: none;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	.chips {
		display: flex;
		align-items: center;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
	}
	.chip {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}
	.multi.disabled summary {
		background-color: var(--muted);
		color: var(--muted-foreground);
		cursor: not-allowed;
	}
	.multi[open] summary {
		border-color: var(--ring);
		box-shadow: 0 0 0 3px var(--ring-soft);
	}
	.menu {
		position: absolute;
		z-index: 20;
		top: calc(100% + 4px);
		left: 0;
		right: 0;
		display: grid;
		max-height: 260px;
		overflow-y: auto;
		padding: 4px;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--popover);
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.12);
	}
	.menu.above {
		top: auto;
		bottom: calc(100% + 4px);
	}
	.option {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		padding: 6px 8px;
		border-radius: var(--radius-sm);
		cursor: pointer;
	}
	.option:hover {
		background: var(--accent);
	}
	.option input {
		flex-shrink: 0;
		accent-color: var(--primary);
	}
</style>
