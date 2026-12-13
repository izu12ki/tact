<script lang="ts">
	import IssueView from './IssueView.svelte';
	import type { PageProps } from './$types';

	let { data, params }: PageProps = $props();
	// 一覧の「新規課題」と同じ条件（起票できる人で、アーカイブ済みでないプロジェクト）
	const newIssueHref = $derived(
		data.canCreateIssue && !data.project.archivedAt
			? `/projects/${params.key}/issues/new`
			: undefined
	);
</script>

<IssueView
	projectKey={params.key}
	number={params.number}
	statuses={data.statuses}
	issueTypes={data.issueTypes}
	hoursEnabled={data.project.hoursEnabled}
	{newIssueHref}
/>
