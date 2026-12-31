<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance, withPasswordKeys } from '#lib/forms.ts';
	import { Check, Copy, Eye } from '@lucide/svelte';
	import ConfirmAction from '#lib/components/ConfirmAction.svelte';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import PasswordInput from '#lib/components/PasswordInput.svelte';
	import PasswordSubmit from '#lib/components/PasswordSubmit.svelte';
	import UserAvatar from '#lib/components/UserAvatar.svelte';
	import { MAX_ROMAJI_LENGTH, shrinkAvatar } from '#lib/avatar.ts';
	import { FONT_SIZES, fontSize } from '#lib/font-size.svelte.ts';
	import { formatDate, formatDateTime } from '#lib/labels.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import { LOCALE_NAMES, saveLocale } from '#lib/locale.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, locales, type Locale } from '#lib/paraglide/runtime.js';
	import { saveAccountLocale } from './account.remote';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	onMount(() => fontSize.init());

	// 言語を変えると saveLocale が Cookie に書いて画面を読み込み直すので、表示中は変わらない
	const currentLocale = getLocale();
	let chosenLocale = $state(currentLocale);

	/** アカウントに保存してから（通知のメール・Slack の言語）、Cookie に書いて読み込み直す。保存できなければ選択を戻す */
	async function changeLocale(l: Locale) {
		try {
			await saveAccountLocale(l);
		} catch {
			chosenLocale = currentLocale;
			toast.error(m.account_language_save_failed());
			return;
		}
		saveLocale(l);
	}

	// 選択肢の見本「あ」は、今の設定に関係なく大きさの違いがわかるように見せる
	const SAMPLE_PX = { normal: 15, large: 18, xlarge: 21 } as const;

	$effect(() => {
		if (form?.nameSaved) toast.success(m.account_saved());
	});
	$effect(() => {
		if (form?.avatarSaved) toast.success(m.account_avatar_saved());
	});
	$effect(() => {
		if (form?.avatarRemoved) toast.success(m.account_avatar_removed());
	});

	/** 選んだアイコン写真のプレビュー（object URL） */
	let avatarPreview = $state<string | null>(null);
	/** 選んだ写真を縮めている間は「設定」を押せない */
	let shrinking = $state(false);

	/** 選んだ写真を縮めて（avatar.ts の shrinkAvatar）、送るファイルを差し替える。縮められなければそのまま送る */
	async function pickAvatar(e: Event & { currentTarget: HTMLInputElement }) {
		const input = e.currentTarget;
		const file = input.files?.[0];
		if (avatarPreview) URL.revokeObjectURL(avatarPreview);
		avatarPreview = null;
		if (!file) return;
		shrinking = true;
		try {
			const small = await shrinkAvatar(file);
			if (small && input.files?.[0] === file) {
				const dt = new DataTransfer();
				dt.items.add(small);
				input.files = dt.files;
			}
			avatarPreview = URL.createObjectURL(input.files?.[0] ?? file);
		} finally {
			shrinking = false;
		}
	}
	$effect(() => {
		if (form?.passwordSaved) toast.success(m.account_password_saved());
	});
	$effect(() => {
		if (form?.slackEnabled) toast.success(m.account_slack_enabled());
	});
	$effect(() => {
		if (form?.slackDisabled) toast.success(m.account_slack_disabled());
	});
	$effect(() => {
		if (form?.emailEnabled) toast.success(m.account_email_enabled());
	});
	$effect(() => {
		if (form?.emailDisabled) toast.success(m.account_email_disabled());
	});
	$effect(() => {
		if (form?.apiKeyRevoked) toast.success(m.account_api_key_revoked());
	});

	// 作成直後のトークン。画面を離れる（再読み込み・遷移）と消える
	let token = $derived(form && 'apiKeyToken' in form ? form.apiKeyToken : null);
	let copied = $state(false);
	async function copyToken() {
		if (!token) return;
		try {
			await navigator.clipboard.writeText(token);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			// クリップボードが使えない環境では手動コピーに任せる
		}
	}
</script>

<section class="grid w-full max-w-[640px] gap-6">
	<div class="grid gap-1">
		<h1 class="page-title">{m.account_title()}</h1>
		<p class="page-desc">{data.user?.email}</p>
	</div>

	{#if form?.message && !(form && ('slack' in form || 'apiKey' in form))}<FormAlert
			message={form.message}
		/>{/if}

	{#if !data.canModifyAccount}
		<div role="status" class="alert">
			<Eye />
			<div>{m.account_view_only()}</div>
		</div>
	{:else}
		<!-- 保存の後に欄を空にしない。Svelte は読み込み後に欄の初期値（value 属性）を外すため、form.reset() で空になり、
			変えなかった欄は読み直した値が前と同じなので書き戻されない -->
		<form
			method="POST"
			action="?/updateName"
			{@attach enhance(
				() =>
					({ update }) =>
						update({ reset: false })
			)}
			class="card"
		>
			<div class="card-head">
				<h2 class="card-title">{m.account_name_title()}</h2>
				<p class="card-desc">{m.account_name_desc()}</p>
			</div>
			<div class="field">
				<label class="label" for="account-name">{m.account_name_label()}</label>
				<input
					class="input"
					id="account-name"
					name="name"
					required
					maxlength={50}
					value={data.user?.name}
				/>
			</div>
			<div class="field">
				<label class="label" for="account-romaji">{m.account_romaji_label()}</label>
				<input
					class="input"
					id="account-romaji"
					name="romaji"
					maxlength={MAX_ROMAJI_LENGTH}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder="yamada taro"
					aria-describedby="account-romaji-hint"
					value={data.romaji ?? ''}
				/>
				<p class="hint" id="account-romaji-hint">{m.account_romaji_hint()}</p>
			</div>
			<div><button type="submit" class="btn btn-primary">{m.account_save()}</button></div>
		</form>

		<div class="card">
			<div class="card-head">
				<h2 class="card-title">{m.account_avatar_title()}</h2>
				<p class="card-desc">{m.account_avatar_desc()}</p>
			</div>
			<div class="flex flex-wrap items-end gap-4">
				<UserAvatar name={data.user?.name ?? ''} image={data.image} src={avatarPreview} size={64} />
				<form
					method="POST"
					action="?/setAvatar"
					enctype="multipart/form-data"
					class="flex flex-wrap items-end gap-2"
					{@attach enhance(() => async ({ result, update }) => {
						await update();
						if (result.type === 'success') {
							if (avatarPreview) URL.revokeObjectURL(avatarPreview);
							avatarPreview = null;
						}
					})}
				>
					<div class="field">
						<label class="label" for="account-avatar">{m.account_avatar_image()}</label>
						<input
							class="input"
							id="account-avatar"
							name="image"
							type="file"
							accept="image/png,image/jpeg,image/gif,image/webp"
							required
							onchange={pickAvatar}
						/>
					</div>
					<button type="submit" class="btn btn-primary" disabled={shrinking}>
						{m.account_avatar_set()}
					</button>
				</form>
				{#if data.image}
					<form method="POST" action="?/removeAvatar" {@attach enhance()}>
						<button type="submit" class="btn btn-outline">{m.account_avatar_remove()}</button>
					</form>
				{/if}
			</div>
		</div>
	{/if}

	<div class="card">
		<div class="card-head">
			<h2 class="card-title" id="font-size-title">{m.account_font_size_title()}</h2>
			<p class="card-desc">{m.account_font_size_desc()}</p>
		</div>
		<div class="sizes" role="radiogroup" aria-labelledby="font-size-title">
			{#each FONT_SIZES as s (s.value)}
				<label class="size">
					<input
						type="radio"
						name="font-size"
						value={s.value}
						checked={fontSize.current === s.value}
						onchange={() => fontSize.set(s.value)}
					/>
					<span class="sample" style:font-size="{SAMPLE_PX[s.value]}px">
						{m.account_font_size_sample()}
					</span>
					{s.label()}
				</label>
			{/each}
		</div>
	</div>

	<div class="card">
		<div class="card-head">
			<h2 class="card-title" id="locale-title">{m.account_language_title()}</h2>
			<p class="card-desc">{m.account_language_desc()}</p>
		</div>
		<div class="sizes" role="radiogroup" aria-labelledby="locale-title">
			{#each locales as l (l)}
				<label class="size" lang={l}>
					<input
						type="radio"
						name="locale"
						value={l}
						bind:group={chosenLocale}
						onchange={() => changeLocale(l)}
					/>
					{LOCALE_NAMES[l]}
				</label>
			{/each}
		</div>
	</div>

	{#if data.canModifyAccount}
		<form
			method="POST"
			action="?/changePassword"
			{@attach enhance(
				withPasswordKeys({
					email: data.user?.email ?? '',
					fields: [{ name: 'currentPassword' }, { name: 'newPassword' }]
				})
			)}
			class="card"
		>
			<div class="card-head">
				<h2 class="card-title">{m.account_password_title()}</h2>
				<p class="card-desc">{m.account_password_desc()}</p>
			</div>
			<div class="grid gap-4">
				<div class="field">
					<label class="label" for="current-password">{m.account_password_current()}</label>
					<PasswordInput
						id="current-password"
						name="currentPassword"
						autocomplete="current-password"
						required
					/>
				</div>
				<div class="field">
					<label class="label" for="new-password">{m.account_password_new()}</label>
					<PasswordInput
						id="new-password"
						name="newPassword"
						autocomplete="new-password"
						required
						minlength={10}
						maxlength={128}
						aria-describedby="new-password-hint"
					/>
					<p class="hint" id="new-password-hint">{m.password_min_length()}</p>
				</div>
			</div>
			<div><PasswordSubmit>{m.account_save()}</PasswordSubmit></div>
		</form>

		<div class="card">
			<div class="card-head">
				<h2 class="card-title">{m.account_email_title()}</h2>
				<p class="card-desc">{m.account_email_desc({ email: data.user?.email ?? '' })}</p>
			</div>
			<form
				method="POST"
				action={data.email.on ? '?/disableEmail' : '?/enableEmail'}
				{@attach enhance()}
				class="flex items-center gap-3"
			>
				<button
					type="submit"
					class="btn {data.email.on ? 'btn-outline' : 'btn-primary'}"
					role="switch"
					aria-checked={data.email.on}
					aria-label={m.account_email_title()}
				>
					{data.email.on ? m.account_turn_off() : m.account_turn_on()}
				</button>
				<span class="text-sm text-muted-foreground">
					{#if !data.email.configured}{m.account_email_not_configured()}{:else if data.email.on}{m.account_on()}{:else}{m.account_off()}{/if}
				</span>
			</form>
		</div>

		<div class="card">
			<div class="card-head">
				<h2 class="card-title">{m.account_slack_title()}</h2>
				<p class="card-desc">{m.account_slack_desc({ email: data.user?.email ?? '' })}</p>
			</div>
			{#if form && 'slack' in form && form.message}<FormAlert message={form.message} />{/if}
			<form
				method="POST"
				action={data.slack.linked ? '?/disableSlack' : '?/enableSlack'}
				{@attach enhance()}
				class="flex items-center gap-3"
			>
				<button
					type="submit"
					class="btn {data.slack.linked ? 'btn-outline' : 'btn-primary'}"
					role="switch"
					aria-checked={data.slack.linked}
					aria-label={m.account_slack_title()}
					disabled={!data.slack.available && !data.slack.linked}
				>
					{data.slack.linked ? m.account_turn_off() : m.account_turn_on()}
				</button>
				<span class="text-sm text-muted-foreground">
					{#if data.slack.linked}{m.account_slack_linked()}{:else if !data.slack.available}{m.account_slack_not_configured()}{:else}{m.account_off()}{/if}
				</span>
			</form>
		</div>
	{/if}

	{#if data.apiKeys}
		<div class="card">
			<div class="card-head">
				<h2 class="card-title">{m.account_api_key_title()}</h2>
				<p class="card-desc">{m.account_api_key_desc()}</p>
			</div>
			{#if form && 'apiKey' in form && form.message}<FormAlert message={form.message} />{/if}
			{#if token}
				<div class="field" role="status">
					<label class="label" for="api-key-token">{m.account_api_key_new()}</label>
					<div class="flex gap-2">
						<input
							class="input mono"
							id="api-key-token"
							data-testid="api-key-token"
							readonly
							value={token}
							onfocus={(e) => e.currentTarget.select()}
						/>
						<button type="button" class="btn btn-outline" onclick={copyToken}>
							{#if copied}<Check size={16} />{m.account_api_key_copied()}{:else}<Copy
									size={16}
								/>{m.account_api_key_copy()}{/if}
						</button>
					</div>
					<p class="hint">{m.account_api_key_shown_once()}</p>
				</div>
			{/if}
			{#if !data.canCreateApiKey}
				<p class="hint" role="note">
					{m.account_api_restricted_note()}{#if data.apiKeys.length}{m.account_api_restricted_existing()}{/if}
				</p>
			{:else}
				<form
					method="POST"
					action="?/createApiKey"
					{@attach enhance()}
					class="flex items-end gap-3"
				>
					<div class="field flex-1">
						<label class="label" for="api-key-name">{m.account_api_key_name()}</label>
						<input
							class="input"
							id="api-key-name"
							name="name"
							required
							maxlength={50}
							placeholder={m.account_api_key_name_placeholder()}
						/>
					</div>
					<button type="submit" class="btn btn-primary">{m.account_api_key_create()}</button>
				</form>
			{/if}
			{#if data.apiKeys.length}
				<ul class="grid gap-2" aria-label={m.account_api_key_list()}>
					{#each data.apiKeys as key (key.id)}
						<li class="flex items-center justify-between gap-3 text-sm">
							<div class="grid min-w-0 gap-0.5">
								<span class="font-medium break-all">{key.name}</span>
								<span class="text-xs text-muted-foreground">
									<code>{key.prefix}…</code> ・ {m.account_api_key_created_at({
										date: formatDate(key.createdAt)
									})} ・
									{key.lastUsedAt
										? m.account_api_key_last_used({ date: formatDateTime(key.lastUsedAt) })
										: m.account_api_key_never_used()}
								</span>
							</div>
							<ConfirmAction
								action="?/revokeApiKey"
								fields={{ id: key.id }}
								title={m.account_api_key_revoke_title()}
								description={m.account_api_key_revoke_desc({ name: key.name })}
								confirmLabel={m.account_api_key_revoke_confirm()}
								triggerClass="btn btn-danger btn-sm"
								triggerLabel={m.account_api_key_revoke_label({ name: key.name })}
							>
								{#snippet trigger()}{m.account_api_key_revoke()}{/snippet}
							</ConfirmAction>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-sm text-muted-foreground">{m.account_api_key_none()}</p>
			{/if}
		</div>
	{/if}
</section>

<style>
	.sizes {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.size {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		position: relative;
		min-width: 6rem;
		height: 2.5rem;
		padding: 0 14px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--card);
		cursor: pointer;
	}
	.size:hover {
		background: var(--accent);
	}
	.size:has(:checked) {
		border-color: var(--primary);
		background: var(--primary-soft);
		color: var(--primary-ink);
		font-weight: 700;
	}
	.size:has(:focus-visible) {
		outline: 2px solid var(--ring);
		outline-offset: 2px;
	}
	.size input {
		position: absolute;
		opacity: 0;
		pointer-events: none;
	}
	.sample {
		width: 1.5em;
		text-align: center;
		font-weight: 700;
		line-height: 1;
	}
</style>
