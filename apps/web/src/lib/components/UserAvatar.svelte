<script lang="ts">
	import { avatarInitial, avatarUrl } from '#lib/avatar.ts';
	import { colorFor } from '#lib/labels.ts';

	let {
		name,
		image,
		size = 20,
		src
	}: {
		name: string;
		/** アイコン写真の ID。なければ名前の 1 文字目を出す */
		image?: string | null;
		size?: number;
		/** 画像の URL を直接指定する（アカウント設定のプレビュー用） */
		src?: string | null;
	} = $props();

	const url = $derived(src ?? (image ? avatarUrl(image) : null));
	/** 読めなかった写真の URL（開いたままの画面で、ほかの人が写真を差し替え・外したとき）。そのときは文字を出す */
	let failed = $state<string | null>(null);
</script>

<!-- 名前は隣に書くので、アイコンは読み上げない。写真がないときの文字は CSS で出し、名前の文字列（コピー・テストの表示の確かめ）に混ぜない -->
{#if url && url !== failed}
	<img
		class="avatar user-avatar"
		style:--size={size === 20 ? undefined : `${size}px`}
		src={url}
		alt=""
		width={size}
		height={size}
		loading="lazy"
		decoding="async"
		onerror={() => (failed = url)}
	/>
{:else}
	<span
		class="avatar user-avatar"
		style:--size={size === 20 ? undefined : `${size}px`}
		style:--c={colorFor(name)}
		data-initial={avatarInitial(name)}
		aria-hidden="true"
	></span>
{/if}

<style>
	/* 一覧の行ごとに出すので、既定の大きさ（20px）は style に書かない（HTML を小さくする） */
	.user-avatar {
		--size: 20px;
	}
	img.user-avatar {
		object-fit: cover;
	}
	span.user-avatar::before {
		content: attr(data-initial);
	}
</style>
