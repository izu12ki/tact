<script lang="ts">
	import UserAvatar from './UserAvatar.svelte';

	let {
		users,
		max = 3,
		size = 20
	}: {
		/** image はアイコン写真の ID（UserChip） */
		users: readonly { name: string; image?: string | null }[];
		/** 重ねて出す人数の上限（それより多い人は出さない。名前は隣に書く） */
		max?: number;
		size?: number;
	} = $props();
</script>

<span class="avatar-stack">
	{#each users.slice(0, max) as u, i (i)}<UserAvatar name={u.name} image={u.image} {size} />{/each}
</span>

<style>
	.avatar-stack {
		display: flex;
		flex-shrink: 0;
	}
	.avatar-stack > :global(.avatar + .avatar) {
		margin-left: -6px;
		box-shadow: 0 0 0 2px var(--card);
	}
</style>
