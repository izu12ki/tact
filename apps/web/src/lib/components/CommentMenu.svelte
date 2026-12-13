<script lang="ts">
	import { Ellipsis, Link } from '@lucide/svelte';
	import { toast } from '#lib/toast.svelte.ts';

	interface Props {
		/** コメントの URL（課題のページ + #comment-<id>） */
		url: string;
	}
	let { url }: Props = $props();

	let root: HTMLDetailsElement;

	function close(focus = false) {
		root.open = false;
		if (focus) root.querySelector('summary')?.focus();
	}
	function closeOnOutside(e: PointerEvent) {
		if (root.open && !root.contains(e.target as Node)) close();
	}
	function closeOnEscape(e: KeyboardEvent) {
		if (e.key === 'Escape' && root.open) close(true);
	}
	async function copyUrl() {
		close(true);
		try {
			await navigator.clipboard.writeText(url);
			toast.success('コピーしました');
		} catch {
			toast.error('コピーできませんでした');
		}
	}
</script>

<svelte:window onpointerdown={closeOnOutside} onkeydown={closeOnEscape} />

<details class="comment-menu" bind:this={root}>
	<summary class="icon-btn" aria-label="コメントの操作" title="コメントの操作">
		<Ellipsis />
	</summary>
	<div class="menu">
		<button type="button" class="item" onclick={copyUrl}>
			<Link size={14} />URLをコピー
		</button>
	</div>
</details>

<style>
	.comment-menu {
		position: relative;
	}
	summary {
		list-style: none;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	.comment-menu[open] summary {
		background: var(--accent);
		color: var(--foreground);
	}
	.menu {
		position: absolute;
		z-index: 20;
		top: calc(100% + 4px);
		right: 0;
		width: max-content;
		padding: 4px;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--popover);
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.12);
	}
	.item {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		padding: 6px 10px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--foreground);
		font-size: 0.8125rem;
		text-align: left;
		cursor: pointer;
	}
	.item:hover,
	.item:focus-visible {
		background: var(--accent);
	}
</style>
