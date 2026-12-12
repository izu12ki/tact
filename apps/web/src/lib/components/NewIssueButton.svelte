<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { ChevronDown, Plus } from '@lucide/svelte';
	import { newIssueHref, type NewIssueTarget } from '#lib/new-issue-target.ts';
	import ProjectIcon from './ProjectIcon.svelte';

	type Project = {
		key: string;
		name: string;
		icon: string | null;
		iconImageId: string | null;
		color: string | null;
	};
	let { target }: { target: NewIssueTarget<Project> } = $props();

	let open = $state(false);
	let root = $state<HTMLElement>();
	let trigger = $state<HTMLButtonElement>();
	afterNavigate(() => (open = false));
</script>

<svelte:window
	onpointerdown={(e) => {
		if (open && root && !root.contains(e.target as Node)) open = false;
	}}
	onkeydown={(e) => {
		if (open && e.key === 'Escape') {
			open = false;
			trigger?.focus();
		}
	}}
/>

{#if target.kind === 'link'}
	<a href={target.href} class="btn btn-outline btn-sm new-issue">
		<Plus /><span class="label">課題を追加</span>
	</a>
{:else if target.kind === 'pick'}
	<div class="picker" bind:this={root}>
		<button
			type="button"
			class="btn btn-outline btn-sm new-issue"
			aria-expanded={open}
			aria-controls="new-issue-projects"
			bind:this={trigger}
			onclick={() => (open = !open)}
		>
			<Plus /><span class="label">課題を追加</span><ChevronDown class="chevron" />
		</button>
		{#if open}
			<nav id="new-issue-projects" class="menu" aria-label="課題を追加するプロジェクト">
				<div class="menu-label">プロジェクトを選ぶ</div>
				{#each target.projects as p (p.key)}
					<a href={newIssueHref(p.key)} class="item">
						<ProjectIcon project={p} size={24} />
						<span class="name">{p.name}</span>
						<span class="key mono">{p.key}</span>
					</a>
				{/each}
			</nav>
		{/if}
	</div>
{/if}

<style>
	.picker {
		position: relative;
	}
	.new-issue[aria-expanded='true'] {
		background: var(--accent);
	}
	.new-issue :global(.chevron) {
		margin-left: -4px;
		color: var(--muted-foreground);
	}
	/* 狭い画面ではアイコンだけにする（読み上げには名前を残す） */
	@media (max-width: 639px) {
		.new-issue {
			padding: 0 8px;
			gap: 4px;
		}
		.label {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
	}
	.menu {
		position: absolute;
		top: calc(100% + 4px);
		right: 0;
		z-index: 60;
		display: grid;
		width: max-content;
		min-width: 240px;
		max-width: min(360px, calc(100vw - 32px));
		max-height: min(420px, calc(100vh - 64px));
		overflow-y: auto;
		padding: 4px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--popover);
		box-shadow: var(--shadow-pop);
	}
	.menu-label {
		padding: 6px 8px;
		font-size: 0.75rem;
		font-weight: 500;
		color: var(--muted-foreground);
	}
	.item {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 2.25rem;
		padding: 4px 8px;
		border-radius: var(--radius-md);
		color: var(--foreground);
	}
	.item:hover,
	.item:focus-visible {
		background: var(--accent);
		text-decoration: none;
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 600;
	}
	.key {
		flex-shrink: 0;
		font-size: 0.75rem;
		color: var(--muted-foreground);
	}
</style>
