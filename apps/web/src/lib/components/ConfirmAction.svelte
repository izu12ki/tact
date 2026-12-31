<script lang="ts">
	import type { Snippet } from 'svelte';
	import { X } from '@lucide/svelte';
	import type { ActionResult } from '$app/forms';
	import { enhance } from '#lib/forms.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		action,
		onconfirm,
		fields = {},
		title,
		description,
		confirmLabel,
		cancelLabel,
		triggerClass = 'btn btn-outline btn-sm',
		triggerLabel,
		trigger,
		dialog = $bindable(),
		onclose,
		onresult,
		confirmText
	}: {
		/** 送信先の form action（onconfirm を渡す場合は不要） */
		action?: string;
		/** 渡すと form action の代わりに確定時に呼ぶ（remote function の command 用） */
		onconfirm?: () => Promise<void>;
		fields?: Record<string, string>;
		/** 見出しバーの短い名前（例: 課題の削除） */
		title: string;
		/** 中央に出す確認文。改行（\n）はそのまま改行になる */
		description?: string;
		confirmLabel: string;
		/** 取りやめるボタンの文言 */
		cancelLabel?: string;
		triggerClass?: string;
		/** アイコンのみのトリガーに付けるアクセシブルネーム */
		triggerLabel?: string;
		/** 省略すると既定のトリガーボタンを出さない（dialog を bind して外から開く） */
		trigger?: Snippet;
		/** 確認ダイアログ本体。外のコントロールから showModal() するために bind する */
		dialog?: HTMLDialogElement;
		/** ダイアログが閉じたとき（キャンセル・確定のどちらでも）に呼ぶ */
		onclose?: () => void;
		/** form action の応答が返ったときに呼ぶ */
		onresult?: (result: ActionResult) => void;
		/**
		 * 渡すと、この文字を打つまで確定ボタンを押せない（完全削除などの取り返しのつかない操作）。
		 * 打った値は confirm の名前で送るので、サーバーでも確かめる
		 */
		confirmText?: string;
	} = $props();

	const titleId = $props.id();
	let pending = $state(false);
	let typed = $state('');
	const blocked = $derived(confirmText !== undefined && typed !== confirmText);
</script>

{#snippet body()}
	{#each Object.entries(fields) as [name, value] (name)}
		<input type="hidden" {name} {value} />
	{/each}
	{#if trigger}
		<button
			type="button"
			class={triggerClass}
			aria-label={triggerLabel}
			title={triggerLabel}
			onclick={() => dialog?.showModal()}
		>
			{@render trigger()}
		</button>
		<noscript><button type="submit" class={triggerClass}>{@render trigger()}</button></noscript>
	{/if}

	<dialog
		bind:this={dialog}
		onclose={() => {
			typed = '';
			onclose?.();
		}}
		role="alertdialog"
		aria-modal="true"
		aria-labelledby={titleId}
	>
		<header>
			<h2 id={titleId}>{title}</h2>
			<button
				type="button"
				class="close"
				aria-label={m.confirm_close()}
				onclick={() => dialog?.close()}
			>
				<X />
			</button>
		</header>
		{#if description}<p>{description}</p>{/if}
		{#if confirmText !== undefined}
			<label class="confirm-text">
				<span class="label">{m.confirm_type_to_confirm({ text: confirmText })}</span>
				<input
					class="input mono"
					name="confirm"
					autocomplete="off"
					spellcheck="false"
					bind:value={typed}
				/>
			</label>
		{/if}
		<div class="actions">
			<button type="button" class="btn btn-outline" onclick={() => dialog?.close()}>
				{cancelLabel ?? m.confirm_cancel()}
			</button>
			<button type="submit" class="btn btn-primary" disabled={pending || blocked}>
				{confirmLabel}
			</button>
		</div>
	</dialog>
{/snippet}

{#if onconfirm}
	<form
		style="display: contents"
		onsubmit={async (e) => {
			e.preventDefault();
			pending = true;
			try {
				await onconfirm();
			} finally {
				dialog?.close();
				pending = false;
			}
		}}
	>
		{@render body()}
	</form>
{:else}
	<form
		method="POST"
		{action}
		style="display: contents"
		{@attach enhance(() => {
			pending = true;
			return async ({ result, update }) => {
				dialog?.close();
				pending = false;
				onresult?.(result);
				await update();
			};
		})}
	>
		{@render body()}
	</form>
{/if}

<style>
	dialog {
		margin: auto;
		width: calc(100% - 32px);
		max-width: 420px;
		padding: 0;
		border: none;
		border-radius: var(--radius-md);
		overflow: hidden;
		background: var(--background);
		color: var(--foreground);
		box-shadow: 0 16px 48px rgb(0 0 0 / 0.2);
	}
	dialog[open] {
		animation: pop 0.15s ease;
	}
	dialog::backdrop {
		background: var(--overlay);
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 8px 8px 8px 16px;
		background: var(--primary);
		color: var(--primary-foreground);
	}
	h2 {
		margin: 0;
		font-size: 0.9375rem;
		font-weight: 600;
	}
	.close {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: inherit;
		cursor: pointer;
	}
	.close:hover {
		background: rgb(255 255 255 / 0.15);
	}
	.close :global(svg) {
		width: 20px;
		height: 20px;
	}
	p {
		margin: 0;
		padding: 24px 20px 0;
		font-size: 0.9375rem;
		font-weight: 600;
		line-height: 1.7;
		text-align: center;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.confirm-text {
		display: grid;
		gap: 6px;
		padding: 16px 20px 0;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 12px;
		padding: 20px;
	}
	.actions .btn {
		min-width: 104px;
	}
	@keyframes pop {
		from {
			opacity: 0;
			transform: scale(0.97);
		}
	}
</style>
