<script lang="ts">
	import { Archive, ChevronDown, ChevronRight, FolderOpen, Plus } from '@lucide/svelte';
	import ProjectIcon from '#lib/components/ProjectIcon.svelte';
	import { formatDate } from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const isAdmin = $derived(data.user?.role === 'admin');
	let archOpen = $state(false);

	/** Markdown の説明をカード用の 1 段落テキストにする */
	const plain = (md: string) =>
		md
			.replace(/[#>*_`~[\]()-]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
</script>

<section class="grid gap-6">
	<div class="flex flex-wrap items-end justify-between gap-4">
		<div class="grid gap-1">
			<h1 class="page-title">{m.home_title()}</h1>
			<p class="page-desc">{m.home_desc()}</p>
		</div>
		{#if isAdmin}
			<a href="/admin/projects/new" class="btn btn-primary"><Plus />{m.home_new_project()}</a>
		{/if}
	</div>

	{#if data.active.length === 0}
		<div class="empty">
			<span class="empty-icon"><FolderOpen /></span>
			<div class="grid gap-1">
				<div class="empty-title">{m.home_empty()}</div>
				<div class="text-muted-foreground">
					{isAdmin ? m.home_empty_admin() : m.home_empty_member()}
				</div>
			</div>
		</div>
	{:else}
		<ul class="projects">
			{#each data.active as p (p.id)}
				<li>
					<a href={`/projects/${p.key}`} class="card project">
						<div class="grid gap-1.5">
							<div class="mb-1.5 flex items-center gap-2.5">
								<ProjectIcon project={p} />
								<span class="mono text-xs font-medium text-muted-foreground">{p.key}</span>
							</div>
							<h2 class="m-0 text-base font-bold">{p.name}</h2>
							{#if p.description}
								<p class="desc">{plain(p.description)}</p>
							{/if}
						</div>
						<div class="mt-auto text-[0.8125rem] text-muted-foreground">
							{m.home_updated({ date: formatDate(p.updatedAt) })}
						</div>
					</a>
				</li>
			{/each}
		</ul>
	{/if}

	{#if data.archived.length > 0}
		<div class="grid gap-3">
			<button
				type="button"
				class="btn btn-ghost btn-sm -ml-2.5 justify-self-start"
				aria-expanded={archOpen}
				onclick={() => (archOpen = !archOpen)}
			>
				{#if archOpen}<ChevronDown />{:else}<ChevronRight />{/if}<Archive />{m.home_archived({
					count: data.archived.length
				})}
			</button>
			{#if archOpen}
				<ul class="projects">
					{#each data.archived as p (p.id)}
						<li>
							<a href={`/projects/${p.key}`} class="archived">
								<div class="flex items-center gap-2">
									<span class="mono text-xs">{p.key}</span>
									<span class="tag">{m.home_archived_tag()}</span>
								</div>
								<div class="font-semibold text-foreground">{p.name}</div>
								{#if p.description}<div class="desc text-[0.8125rem]">
										{plain(p.description)}
									</div>{/if}
							</a>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}
</section>

<style>
	.projects {
		margin: 0;
		padding: 0;
		list-style: none;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
		gap: 16px;
	}
	.project {
		height: 100%;
		padding: 20px;
	}
	.project:hover {
		border-color: var(--primary);
		text-decoration: none;
	}
	.desc {
		margin: 0;
		color: var(--muted-foreground);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.archived {
		display: grid;
		gap: 6px;
		padding: 16px 20px;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--muted);
		color: var(--muted-foreground);
	}
	.archived:hover {
		color: var(--foreground);
		text-decoration: none;
	}
	.tag {
		display: inline-flex;
		align-items: center;
		height: 20px;
		padding: 0 6px;
		border-radius: var(--radius-pill);
		background: var(--background);
		font-size: 0.6875rem;
		font-weight: 500;
	}
</style>
