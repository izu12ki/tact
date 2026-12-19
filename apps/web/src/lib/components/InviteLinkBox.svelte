<script lang="ts">
	import { Check, Copy, TriangleAlert } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';

	// mailError: 招待メールを送れなかったときの説明（送れたとき・送らないときは null）
	let { url, mailError = null }: { url: string; mailError?: string | null } = $props();
	const inputId = $props.id();
	let copied = $state(false);
	let timer: ReturnType<typeof setTimeout>;

	async function copy() {
		try {
			await navigator.clipboard.writeText(url);
			copied = true;
			clearTimeout(timer);
			timer = setTimeout(() => (copied = false), 2000);
		} catch {
			// クリップボードが使えない環境では手動コピーに任せる
		}
	}
</script>

<div role="status" class="field">
	{#if mailError}
		<div class="alert mb-2" data-testid="invite-mail-error">
			<TriangleAlert color="var(--c-amber)" />
			<p class="m-0">{mailError}{m.admin_invite_mail_error_hint()}</p>
		</div>
	{/if}
	<label class="label" for={inputId}>{m.admin_invite_link()}</label>
	<div class="box">
		<input
			id={inputId}
			readonly
			value={url}
			class="mono"
			onfocus={(e) => e.currentTarget.select()}
		/>
		<button type="button" onclick={copy}>
			{#if copied}<Check size={16} />{m.admin_copied()}{:else}<Copy
					size={16}
				/>{m.admin_copy()}{/if}
		</button>
	</div>
	<p class="hint">
		{mailError ? m.admin_invite_link_valid() : m.admin_invite_link_valid_no_mail()}
	</p>
</div>

<style>
	.box {
		display: flex;
		height: 2rem;
		border: 1px solid var(--input);
		border-radius: var(--radius-sm);
		overflow: hidden;
	}
	input {
		flex: 1;
		min-width: 0;
		border: none;
		padding: 0 12px;
		background: var(--muted);
		font-size: 0.8125rem;
		outline: none;
	}
	button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 0 12px;
		border: none;
		border-left: 1px solid var(--input);
		background: var(--background);
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
	}
	button:hover {
		background: var(--accent);
	}
</style>
