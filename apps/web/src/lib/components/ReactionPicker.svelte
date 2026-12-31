<script lang="ts">
	import { SmilePlus } from '@lucide/svelte';
	import { page } from '$app/state';
	import { customEmojiCode, normalizeEmojiName } from '#lib/custom-emoji.ts';
	import { getCustomEmojis } from '#lib/custom-emoji.remote.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { REACTION_EMOJIS } from '#lib/reactions.ts';

	interface Props {
		/** 自分が付けている絵文字 */
		selected: string[];
		/** メニューをボタンのどちら端に揃えるか */
		align?: 'start' | 'end';
		onpick: (emoji: string) => void;
	}
	let { selected, align = 'start', onpick }: Props = $props();

	let root: HTMLDetailsElement;
	let filter = $state('');

	// カスタム絵文字の一覧は、ピッカーを初めて開いたときに取る。課題を開くたびにリクエストを増やさないため
	// （Workers の無料プランはリクエスト数に上限がある）
	let wanted = $state(false);
	// query の戻り値は $derived に持っておく。`.current` を読んで手放すと、SvelteKit は戻り値が GC で消えたときに
	// キャッシュから外し、取得中だと届いた一覧がピッカーに出ない
	const emojiQuery = $derived(wanted ? getCustomEmojis() : undefined);
	const customEmojis = $derived(emojiQuery?.current ?? []);
	const shownCustom = $derived(
		customEmojis.filter((e) => e.name.includes(normalizeEmojiName(filter)))
	);

	function close(focus = false) {
		root.open = false;
		filter = '';
		if (focus) root.querySelector('summary')?.focus();
	}
	function closeOnOutside(e: PointerEvent) {
		if (root.open && !root.contains(e.target as Node)) close();
	}
	function closeOnEscape(e: KeyboardEvent) {
		if (e.key === 'Escape' && root.open) close(true);
	}
	function pick(emoji: string) {
		onpick(emoji);
		close(true);
	}
</script>

<svelte:window onpointerdown={closeOnOutside} onkeydown={closeOnEscape} />

{#snippet option(emoji: string, label: string, img?: string)}
	<button
		type="button"
		class={['option', { on: selected.includes(emoji) }]}
		aria-pressed={selected.includes(emoji)}
		aria-label={label}
		title={img ? label : undefined}
		onclick={() => pick(emoji)}
	>
		{#if img}<img src={img} alt="" />{:else}{emoji}{/if}
	</button>
{/snippet}

<details class="picker" bind:this={root} ontoggle={() => (wanted ||= root.open)}>
	<summary class="icon-btn" aria-label={m.reaction_add()} title={m.reaction_add()}>
		<SmilePlus />
	</summary>
	<div class={['menu', { end: align === 'end' }]} role="group" aria-label={m.reaction_group()}>
		<div class="grid">
			{#each REACTION_EMOJIS as emoji (emoji)}
				{@render option(emoji, emoji)}
			{/each}
		</div>
		{#if customEmojis.length > 0}
			<div class="custom">
				<input
					class="input search"
					type="search"
					placeholder={m.reaction_search()}
					aria-label={m.reaction_search()}
					bind:value={filter}
				/>
				<div class="scroll grid">
					{#each shownCustom as e (e.name)}
						{@render option(customEmojiCode(e.name), customEmojiCode(e.name), e.url)}
					{:else}
						<p class="empty">{m.reaction_no_match()}</p>
					{/each}
				</div>
			</div>
		{/if}
		{#if page.data.user?.role !== 'guest'}
			<a href="/emoji" class="manage">{m.reaction_add_custom()}</a>
		{/if}
	</div>
</details>

<style>
	.picker {
		position: relative;
	}
	summary {
		list-style: none;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	.picker[open] summary {
		background: var(--accent);
		color: var(--foreground);
	}
	.menu {
		position: absolute;
		z-index: 20;
		top: calc(100% + 4px);
		left: 0;
		display: grid;
		gap: 4px;
		width: max-content;
		padding: 4px;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--popover);
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.12);
	}
	.menu.end {
		left: auto;
		right: 0;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(8, 32px);
		gap: 2px;
	}
	.custom {
		display: grid;
		gap: 4px;
		padding-top: 4px;
		border-top: 1px solid var(--border);
	}
	.search {
		height: 1.75rem;
		padding: 0 8px;
		font-size: 0.8125rem;
	}
	.scroll {
		max-height: 172px;
		overflow-y: auto;
	}
	.empty {
		grid-column: 1 / -1;
		margin: 0;
		padding: 6px 4px;
		font-size: 0.75rem;
		color: var(--muted-foreground);
	}
	.option {
		display: grid;
		place-items: center;
		height: 32px;
		padding: 0;
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		background: transparent;
		font-size: 1.125rem;
		line-height: 1;
		cursor: pointer;
	}
	.option img {
		width: 22px;
		height: 22px;
		object-fit: contain;
	}
	.option:hover {
		background: var(--accent);
	}
	.option.on {
		border-color: var(--primary);
		background: var(--primary-soft);
	}
	.manage {
		padding: 4px 6px;
		border-top: 1px solid var(--border);
		font-size: 0.75rem;
		color: var(--muted-foreground);
	}
	.manage:hover {
		color: var(--foreground);
		text-decoration: underline;
	}
</style>
