<script lang="ts">
	import UserAvatar from './UserAvatar.svelte';

	/**
	 * 1 つ選ぶプルダウン。選択肢の前にその人のアイコンを出せる（ネイティブの select は選択肢に画像を出せない）。
	 * フォームには送らず、選んだら onchange を呼ぶ（タイムラインの担当者の絞り込み）。見た目は MultiSelect に合わせる
	 */
	interface Props {
		/** 見出しの要素には `${id}-label` の id を付けること */
		id: string;
		value: string;
		/** avatar を付けると、その人のアイコンを出す */
		options: { value: string; label: string; avatar?: { name: string; image?: string | null } }[];
		onchange: (value: string) => void;
		class?: string;
	}
	let { id, value, options, onchange, class: className }: Props = $props();

	let root: HTMLDetailsElement;
	const current = $derived(options.find((o) => o.value === value) ?? options[0]);

	function pick(v: string) {
		root.open = false;
		root.querySelector('summary')?.focus();
		if (v !== value) onchange(v);
	}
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

<details class={['single', className]} bind:this={root}>
	<summary class="select" {id} aria-labelledby={`${id}-label ${id}-value`}>
		<span id={`${id}-value`} class="chip">
			{#if current?.avatar}<UserAvatar
					name={current.avatar.name}
					image={current.avatar.image}
				/>{/if}<span class="truncate">{current?.label ?? ''}</span>
		</span>
	</summary>
	<div class="menu" role="radiogroup" aria-labelledby={`${id}-label`}>
		{#each options as o (o.value)}
			<label class="option">
				<input
					type="radio"
					name={`${id}-choice`}
					value={o.value}
					checked={o.value === value}
					onchange={() => pick(o.value)}
				/>
				{#if o.avatar}<UserAvatar name={o.avatar.name} image={o.avatar.image} />{/if}
				<span class="truncate">{o.label}</span>
			</label>
		{/each}
	</div>
</details>

<style>
	.single {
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
	.single[open] summary {
		border-color: var(--ring);
		box-shadow: 0 0 0 3px var(--ring-soft);
	}
	.chip {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}
	.menu {
		position: absolute;
		z-index: 20;
		top: calc(100% + 4px);
		left: 0;
		min-width: 100%;
		width: max-content;
		max-width: 280px;
		display: grid;
		max-height: 260px;
		overflow-y: auto;
		padding: 4px;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--popover);
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.12);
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
