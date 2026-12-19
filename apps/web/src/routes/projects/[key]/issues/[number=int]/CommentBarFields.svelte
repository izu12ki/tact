<script lang="ts">
	import {
		Calendar,
		CalendarClock,
		CircleCheck,
		CircleDot,
		Hourglass,
		Milestone,
		Timer,
		UsersRound
	} from '@lucide/svelte';
	import MultiSelect from '#lib/components/MultiSelect.svelte';
	import type { BAR_FIELDS } from '#lib/comment-bar.ts';
	import {
		RESOLUTIONS,
		fieldLabel,
		milestoneLabel,
		resolutionLabel,
		statusLabel,
		type StatusDef
	} from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { getIssueDetail, postActivity } from './issue.remote';

	// 課題の詳細の下の欄で変えられる属性（IssueView が広げている間だけ描く）。欄の名前と入力は右の属性カードと同じ。
	// 開くたび・右か下で保存するたびに作り直し、課題の今の値から始める

	type BarField = (typeof BAR_FIELDS)[number];
	type Detail = NonNullable<ReturnType<typeof getIssueDetail>['current']>;
	interface Props {
		/** 下の欄のフォーム（postActivity.for(...)）。送る項目の name に使う */
		form: ReturnType<(typeof postActivity)['for']>;
		/** 表示中の課題の値（変えていない項目に出す。送るときは、これと同じ項目を IssueView が外す） */
		shown: Record<BarField, string>;
		assigneeIds: readonly string[];
		statuses: StatusDef[];
		assignees: Detail['assignees'];
		milestones: Detail['milestones'];
		perms: { changeStatus: boolean; assign: boolean; edit: boolean };
		/** 欄の id の頭（右の属性カードの欄と重ならないように） */
		idPrefix: string;
	}
	let { form, shown, assigneeIds, statuses, assignees, milestones, perms, idPrefix }: Props =
		$props();

	// 変えた項目の値。変えていない項目は課題の今の値を出す（開いた後にボードなどで変わっても追いつき、送らない）
	let picked = $state<Partial<Record<BarField, string>>>({});
	const value = (f: BarField) => picked[f] ?? shown[f];
	const pick =
		(f: BarField) => (e: Event & { currentTarget: HTMLInputElement | HTMLSelectElement }) => {
			picked[f] = e.currentTarget.value;
		};
	// 送る name は remote form が作るもの（値は自分で持つ。remote form は一度入力した項目の値を持ち続けるため）
	const name = (f: BarField) => form.fields[f].as('text').name;
	const assigneeName = $derived(form.fields.assigneeIds.as('checkbox', 'x').name);
	const id = (f: string) => `${idPrefix}-${f}`;
</script>

<div class="bar-fields">
	<div class="bar-field">
		<label class="prop-label" for={id('status')}>
			<CircleDot style="--c: var(--c-blue)" />{fieldLabel('status')}
		</label>
		<select
			class="select"
			id={id('status')}
			name={name('status')}
			value={value('status')}
			onchange={pick('status')}
			disabled={!perms.changeStatus}
		>
			{#each statuses as s (s.key)}
				<option value={s.key}>{statusLabel(s)}</option>
			{/each}
		</select>
	</div>
	<div class="bar-field">
		<span class="prop-label" id={`${id('assignee')}-label`}>
			<UsersRound style="--c: var(--c-pink)" />{fieldLabel('assignee')}
		</span>
		<div class="min-w-0">
			<!-- 全員外したときも送るための空の値（サービス側で除く） -->
			{#if perms.assign}<input type="hidden" name={assigneeName} value="" />{/if}
			<MultiSelect
				id={id('assignee')}
				name={assigneeName}
				options={assignees
					.filter((u) => !u.disabled || assigneeIds.includes(u.id))
					.map((u) => ({
						value: u.id,
						label: u.disabled ? m.issue_user_disabled({ name: u.name }) : u.name,
						avatar: u
					}))}
				selected={[...assigneeIds]}
				placeholder={m.issue_unassigned()}
				disabled={!perms.assign}
				placement="above"
			/>
		</div>
	</div>
	<div class="bar-field">
		<label class="prop-label" for={id('milestone')}>
			<Milestone style="--c: var(--c-teal)" />{fieldLabel('milestone')}
		</label>
		<select
			class="select"
			id={id('milestone')}
			name={name('milestoneId')}
			value={value('milestoneId')}
			onchange={pick('milestoneId')}
			disabled={!perms.edit}
		>
			<option value="">{m.issue_unset()}</option>
			{#each milestones as ms (ms.id)}
				<option value={ms.id}>
					{ms.completedAt
						? m.issue_milestone_done({ name: milestoneLabel(ms) })
						: milestoneLabel(ms)}
				</option>
			{/each}
		</select>
	</div>
	<div class="bar-field">
		<label class="prop-label" for={id('resolution')}>
			<CircleCheck style="--c: var(--c-green)" />{fieldLabel('resolution')}
		</label>
		<select
			class="select"
			id={id('resolution')}
			name={name('resolution')}
			value={value('resolution')}
			onchange={pick('resolution')}
			disabled={!perms.edit}
		>
			<option value="">{m.issue_unset()}</option>
			{#each RESOLUTIONS as r (r)}
				<option value={r}>{resolutionLabel(r)}</option>
			{/each}
		</select>
	</div>
	<div class="bar-field">
		<label class="prop-label" for={id('start')}>
			<Calendar style="--c: var(--c-lime)" />{fieldLabel('startDate')}
		</label>
		<input
			class="input"
			type="date"
			id={id('start')}
			name={name('startDate')}
			value={value('startDate')}
			oninput={pick('startDate')}
			disabled={!perms.edit}
		/>
	</div>
	<div class="bar-field">
		<label class="prop-label" for={id('due')}>
			<CalendarClock style="--c: var(--c-red)" />{fieldLabel('dueDate')}
		</label>
		<input
			class="input"
			type="date"
			id={id('due')}
			name={name('dueDate')}
			value={value('dueDate')}
			oninput={pick('dueDate')}
			disabled={!perms.edit}
		/>
	</div>
	<!-- 右の属性カードと同じく step="any"（小数も入力でき、矢印キーは 1 時間ずつ） -->
	<div class="bar-field">
		<label class="prop-label" for={id('estimated-hours')}>
			<Hourglass style="--c: var(--c-violet)" />{fieldLabel('estimatedHours')}
		</label>
		<div class="hours-field">
			<input
				class="input"
				type="number"
				id={id('estimated-hours')}
				name={name('estimatedHours')}
				value={value('estimatedHours')}
				oninput={pick('estimatedHours')}
				inputmode="decimal"
				min="0"
				max="9999.99"
				step="any"
				disabled={!perms.edit}
			/>
			<span>{m.issue_hours_unit()}</span>
		</div>
	</div>
	<div class="bar-field">
		<label class="prop-label" for={id('actual-hours')}>
			<Timer style="--c: var(--c-blue)" />{fieldLabel('actualHours')}
		</label>
		<div class="hours-field">
			<input
				class="input"
				type="number"
				id={id('actual-hours')}
				name={name('actualHours')}
				value={value('actualHours')}
				oninput={pick('actualHours')}
				inputmode="decimal"
				min="0"
				max="9999.99"
				step="any"
				disabled={!perms.edit}
			/>
			<span>{m.issue_hours_unit()}</span>
		</div>
	</div>
</div>

<style>
	/* 幅が足りれば 2 列（エディタの右に置いたときも、下に並べたときも） */
	.bar-fields {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
		gap: 10px 16px;
		align-content: start;
	}
	.bar-field {
		display: grid;
		gap: 4px;
		min-width: 0;
		font-size: 0.8125rem;
	}
	.bar-field :global(.select),
	.bar-field .input {
		width: 100%;
	}
</style>
