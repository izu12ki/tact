<script lang="ts">
	import { page } from '$app/state';

	let { children } = $props();
	// 起票画面のまま別のプロジェクトや親課題の起票へ移ったとき（SvelteKit は同じ画面を使い回す）、
	// 入力と属性の欄を最初の状態から作り直す。前の入力は、前の画面を閉じるときにそのバックアップに残る
	const target = $derived(`${page.params.key}:${page.url.searchParams.get('parent') ?? ''}`);
</script>

{#key target}
	{@render children()}
{/key}
