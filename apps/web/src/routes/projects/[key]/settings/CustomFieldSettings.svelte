<script lang="ts">
	import type { SubmitFunction } from '$app/forms';
	import { ChevronDown, ChevronUp, Pencil, SquarePen } from '@lucide/svelte';
	import ConfirmAction from '#lib/components/ConfirmAction.svelte';
	import {
		CUSTOM_FIELD_TYPES,
		MAX_CUSTOM_FIELDS,
		hasItems,
		type CustomFieldDef,
		type CustomFieldType
	} from '#lib/custom-fields.ts';
	import { enhance } from '#lib/forms.ts';
	import { issueTypeLabel } from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import CustomFieldItemsEditor from './CustomFieldItemsEditor.svelte';

	/** 形式の画面に出す名前 */
	const TYPE_MESSAGE: Record<CustomFieldType, () => string> = {
		text: m.settings_cf_type_text,
		textarea: m.settings_cf_type_textarea,
		number: m.settings_cf_type_number,
		date: m.settings_cf_type_date,
		select: m.settings_cf_type_select,
		multiSelect: m.settings_cf_type_multi_select,
		checkbox: m.settings_cf_type_checkbox,
		radio: m.settings_cf_type_radio
	};
	const typeLabel = (t: CustomFieldType) => TYPE_MESSAGE[t]();

	let {
		customFields,
		issueTypes,
		writable
	}: {
		customFields: CustomFieldDef[];
		issueTypes: { id: string; name: string }[];
		writable: boolean;
	} = $props();

	/** 追加フォームの形式（選択肢の入力欄を出すかどうか）。追加できたら初期に戻す */
	let newType = $state<CustomFieldType>('text');
	/** 追加できたら選択肢の入力欄を作り直す */
	let addCount = $state(0);
	const trackAdd: SubmitFunction =
		() =>
		async ({ result, update }) => {
			await update();
			if (result.type === 'success') {
				newType = 'text';
				addCount++;
			}
		};

	/** 編集フォームを保存できたら、開いていた details を閉じる */
	const closeOnSuccess: SubmitFunction =
		({ formElement }) =>
		async ({ result, update }) => {
			await update({ reset: false });
			if (result.type === 'success') formElement.closest('details')?.removeAttribute('open');
		};

	const typeNames = (ids: string[]) =>
		issueTypes
			.filter((t) => ids.includes(t.id))
			.map((t) => issueTypeLabel(t.name))
			.join(m.admin_dot_sep());
	/** 種別を絞っているのに、選んでいた種別がすべて削除されている（どの課題にも出ない） */
	const noLiveType = (f: CustomFieldDef) =>
		f.issueTypeIds.length > 0 && typeNames(f.issueTypeIds) === '';
</script>

{#snippet issueTypeChecks(selected: string[], idPrefix: string)}
	<fieldset class="types">
		<legend class="label">{m.settings_cf_issue_types_legend()}</legend>
		{#each issueTypes as t (t.id)}
			<label class="check">
				<!-- defaultChecked: 追加できた後のフォームのリセット（form.reset）で、未選択に戻す -->
				<input
					type="checkbox"
					name="issueTypeIds"
					value={t.id}
					id={`${idPrefix}-${t.id}`}
					defaultChecked={selected.includes(t.id)}
				/>
				{issueTypeLabel(t.name)}
			</label>
		{/each}
		<p class="hint w-full">{m.settings_cf_issue_types_hint()}</p>
	</fieldset>
{/snippet}

{#snippet requiredCheck(checked: boolean)}
	<label class="check">
		<input type="checkbox" name="required" defaultChecked={checked} />
		{m.settings_cf_required_check()}
	</label>
{/snippet}

<div class="card">
	<div class="card-head">
		<h2 class="card-title">{m.settings_cf_title()}</h2>
		<p class="card-desc">{m.settings_cf_desc()}</p>
	</div>
	{#if customFields.length > 0}
		<ul class="list" aria-label={m.settings_cf_list()}>
			{#each customFields as f, i (f.id)}
				<li class="option-row">
					<SquarePen size={16} class="row-icon shrink-0 text-muted-foreground" />
					{#if writable}
						<details class="edit">
							<summary>
								<span class="truncate">{f.name}</span>
								<Pencil size={14} class="shrink-0 text-muted-foreground" />
								<span class="sr-only">{m.admin_edit_suffix()}</span>
							</summary>
							<form
								method="POST"
								action="?/updateCustomField"
								{@attach enhance(closeOnSuccess)}
								class="edit-form"
							>
								<input type="hidden" name="id" value={f.id} />
								<p class="text-[0.8125rem] text-muted-foreground">
									{m.settings_cf_type_fixed({ type: typeLabel(f.type) })}
								</p>
								<div class="field">
									<label class="label" for={`cf-name-${f.id}`}>{m.settings_cf_name()}</label>
									<input
										class="input"
										id={`cf-name-${f.id}`}
										name="name"
										required
										maxlength={50}
										value={f.name}
									/>
								</div>
								<div class="field">
									<label class="label" for={`cf-desc-${f.id}`}>{m.settings_description()}</label>
									<input
										class="input"
										id={`cf-desc-${f.id}`}
										name="description"
										maxlength={200}
										value={f.description}
									/>
								</div>
								{@render requiredCheck(f.required)}
								{#if noLiveType(f)}
									<p class="warn text-[0.8125rem]">
										{m.settings_cf_no_live_type_warning()}
									</p>
								{/if}
								{@render issueTypeChecks(f.issueTypeIds, `cf-type-${f.id}`)}
								{#if hasItems(f.type)}
									<!-- 保存後はサーバーの選択肢（新しい id）で作り直す。古い行のまま保存すると id が空で送られ、課題の値が外れる -->
									{#key JSON.stringify(f.items)}
										<CustomFieldItemsEditor initial={f.items} label={f.name} />
									{/key}
								{/if}
								<div>
									<button type="submit" class="btn btn-outline">{m.admin_save()}</button>
								</div>
							</form>
						</details>
					{:else}
						<span class="min-w-0 flex-1 truncate">{f.name}</span>
					{/if}
					<span class="row-meta min-w-0 shrink truncate text-[0.8125rem] text-muted-foreground">
						{typeLabel(f.type)}{f.required ? ` · ${m.settings_cf_required()}` : ''}{f.issueTypeIds
							.length > 0
							? ` · ${noLiveType(f) ? m.settings_cf_no_live_type() : typeNames(f.issueTypeIds)}`
							: ''}
					</span>
					{#if writable}
						<form
							method="POST"
							action="?/moveCustomField"
							{@attach enhance()}
							class="row-meta flex"
						>
							<input type="hidden" name="id" value={f.id} />
							<button
								type="submit"
								name="dir"
								value="up"
								class="icon-btn"
								disabled={i === 0}
								aria-label={m.admin_move_up_label({ name: f.name })}
								title={m.admin_move_up()}
							>
								<ChevronUp />
							</button>
							<button
								type="submit"
								name="dir"
								value="down"
								class="icon-btn"
								disabled={i === customFields.length - 1}
								aria-label={m.admin_move_down_label({ name: f.name })}
								title={m.admin_move_down()}
							>
								<ChevronDown />
							</button>
						</form>
						<ConfirmAction
							action="?/deleteCustomField"
							fields={{ id: f.id }}
							title={m.settings_cf_delete_title()}
							description={m.settings_cf_delete_desc({ name: f.name })}
							confirmLabel={m.admin_delete_confirm()}
							triggerClass="btn btn-ghost btn-xs"
						>
							{#snippet trigger()}{m.admin_delete()}{/snippet}
						</ConfirmAction>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	{#if writable}
		{#if customFields.length >= MAX_CUSTOM_FIELDS}
			<p class="hint">{m.settings_cf_max({ max: MAX_CUSTOM_FIELDS })}</p>
		{:else}
			<form method="POST" action="?/addCustomField" {@attach enhance(trackAdd)} class="grid gap-3">
				<div class="add-head grid items-end gap-3">
					<div class="field">
						<label class="label" for="cf-name">{m.settings_cf_name()}</label>
						<input
							class="input"
							id="cf-name"
							name="name"
							required
							maxlength={50}
							placeholder={m.settings_cf_name_placeholder()}
						/>
					</div>
					<div class="field">
						<label class="label" for="cf-type">{m.settings_cf_type()}</label>
						<select class="input" id="cf-type" name="type" bind:value={newType}>
							{#each CUSTOM_FIELD_TYPES as t (t)}
								<option value={t}>{typeLabel(t)}</option>
							{/each}
						</select>
					</div>
				</div>
				<div class="field">
					<label class="label" for="cf-desc">{m.settings_description()}</label>
					<input class="input" id="cf-desc" name="description" maxlength={200} />
				</div>
				{@render requiredCheck(false)}
				{@render issueTypeChecks([], 'cf-new-type')}
				{#if hasItems(newType)}
					{#key addCount}
						<CustomFieldItemsEditor label={m.settings_cf_new_field()} />
					{/key}
				{/if}
				<div>
					<button type="submit" class="btn btn-outline">{m.admin_add()}</button>
				</div>
			</form>
		{/if}
	{/if}
</div>

<style>
	/* 親は grid。min-width を 0 にしないと、一覧の行の最小幅（種別名・矢印・削除）で列が広がり、狭い画面で横にはみ出す */
	.card {
		min-width: 0;
	}
	.list {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.add-head {
		grid-template-columns: minmax(0, 1fr) 160px;
	}
	@media (max-width: 480px) {
		.add-head {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	/* 課題種別の行（+page.svelte）と同じ見た目。親の scoped CSS は子に届かないので、ここにも持つ */
	.option-row {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		padding: 6px 0;
		border-bottom: 1px solid var(--border);
	}
	.option-row:has(details[open]) {
		align-items: flex-start;
	}
	.option-row:has(details[open]) :global(.row-icon),
	.option-row:has(details[open]) .row-meta {
		margin-top: 10px;
	}
	.warn {
		color: var(--destructive);
	}
	.edit {
		flex: 1;
		min-width: 0;
	}
	.edit summary {
		display: flex;
		align-items: center;
		gap: 6px;
		width: fit-content;
		max-width: 100%;
		cursor: pointer;
		list-style: none;
		border-radius: var(--radius-sm);
	}
	.edit summary::-webkit-details-marker {
		display: none;
	}
	.edit summary:hover {
		text-decoration: underline;
	}
	.edit summary:focus-visible {
		outline: 2px solid var(--ring);
		outline-offset: 2px;
	}
	.edit[open] summary {
		margin-bottom: 8px;
	}
	.edit-form {
		display: grid;
		gap: 10px;
		padding-bottom: 8px;
	}
	.edit-form p {
		margin: 0;
	}
	.types {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 14px;
		margin: 0;
		padding: 0;
		border: 0;
	}
	.types legend {
		float: left;
		margin-right: 6px;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 0.875rem;
	}
</style>
