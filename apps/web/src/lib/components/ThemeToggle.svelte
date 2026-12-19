<script lang="ts">
	import { onMount } from 'svelte';
	import { Moon, Sun } from '@lucide/svelte';
	import { theme } from '#lib/theme.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { class: className = 'icon-btn icon-btn-bordered' }: { class?: string } = $props();

	onMount(() => theme.init());
</script>

<button
	type="button"
	class={className}
	aria-label={m.shell_toggle_theme()}
	title={m.shell_toggle_theme()}
	onclick={() => theme.toggle()}
>
	{#if theme.current === 'dark'}<Moon />{:else}<Sun />{/if}
</button>
