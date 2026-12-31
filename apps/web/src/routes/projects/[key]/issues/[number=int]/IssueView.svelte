<script module lang="ts">
	import { getIssueCore } from './issue.remote';
	import { hasUnknownOptions, newerCore, rememberCore } from './issue-core';
	type RenderMarkdown = typeof import('#lib/markdown/render.ts').renderMarkdown;
	let rendererLoad: Promise<RenderMarkdown> | undefined;
	/**
	 * 本文とコメントの Markdown を HTML にする関数を読み込む。大きい（gzip で約 48KB）ので、ページの JS とは分け、
	 * 課題を開いたときに課題の詳細の取得と並行して読み込む。2 回目以降は同じものを返す
	 */
	function loadRenderer(): Promise<RenderMarkdown> {
		rendererLoad ??= import('#lib/markdown/render.ts').then((mod) => mod.renderMarkdown);
		// 失敗したら次に開いたときに読み込み直す
		rendererLoad.catch(() => (rendererLoad = undefined));
		return rendererLoad;
	}

	/** 表示した課題の詳細の値（同じ課題を開き直したときに、前の表示の値かどうかを見分ける） */
	const shownDetails = new WeakSet<object>();

	type IssueCore = NonNullable<ReturnType<typeof getIssueCore>['current']>;
	/**
	 * 課題ごとの、詳細より新しい getIssueCore の値（キーは「プロジェクトキー-番号」。rememberCore）。保存した課題に戻ったとき、
	 * kit に残っている保存前の詳細でこの値を上書きしない（newerCore）。effect で書き、値を入れる effect で読むだけの控えなので、
	 * 変更を通知しない Map にする（通知すると、書くたびに値を入れ直す）
	 */
	const latestCore = new Map<string, IssueCore>();
</script>

<script lang="ts">
	import {
		Calendar,
		CalendarClock,
		CircleCheck,
		CircleDot,
		Copy,
		CornerLeftUp,
		Eye,
		Flag,
		Hourglass,
		ListTree,
		Milestone,
		Paperclip,
		Pencil,
		Plus,
		Shapes,
		SquarePen,
		Tag,
		TextQuote,
		Timer,
		Trash2,
		UsersRound
	} from '@lucide/svelte';
	import { onMount, tick, untrack } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { SvelteSet } from 'svelte/reactivity';
	import { formatBytes } from '#lib/attachment-rules.ts';
	import CommentMenu from '#lib/components/CommentMenu.svelte';
	import CommentReactions from '#lib/components/CommentReactions.svelte';
	import CustomFieldInputs from '#lib/components/CustomFieldInputs.svelte';
	import DraftBanner from '#lib/components/DraftBanner.svelte';
	import ConfirmAction from '#lib/components/ConfirmAction.svelte';
	import MarkdownEditor from '#lib/components/MarkdownEditor.svelte';
	import MultiSelect from '#lib/components/MultiSelect.svelte';
	import {
		clearDraft,
		draftWriter,
		isStale,
		readDraft,
		restoredValues,
		type Draft,
		type DraftBase,
		type DraftTarget
	} from '#lib/drafts.ts';
	import FormAlert from '#lib/components/FormAlert.svelte';
	import IssueTypeTag from '#lib/components/IssueTypeTag.svelte';
	import PriorityPill from '#lib/components/PriorityPill.svelte';
	import ReactionPicker from '#lib/components/ReactionPicker.svelte';
	import StatusPill from '#lib/components/StatusPill.svelte';
	import {
		DONE_STATUS,
		PRIORITIES,
		RESOLUTIONS,
		changeValueLabel,
		colorFor,
		fieldLabel,
		formatDateTime,
		issueTypeLabel,
		milestoneLabel,
		priorityLabel,
		resolutionLabel,
		statusLabel,
		type StatusDef
	} from '#lib/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import {
		changedCustomFields,
		customFieldsFromForm,
		visibleCustomValues
	} from '#lib/custom-fields.ts';
	import { RECENT_ACTIVITY_COUNT } from '#lib/activity.ts';
	import { BAR_FIELDS, unchangedBarNames } from '#lib/comment-bar.ts';
	import { quoteComment } from '#lib/comment-quote.ts';
	import { toggleReactionIn } from '#lib/reactions.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import { downloadUrl } from '#lib/download.ts';
	import {
		getAllActivity,
		getAttachments,
		getComments,
		getDescriptionDiff,
		getIssueDetail,
		getParentCandidates,
		postActivity,
		reactToComment,
		readIssueNotifications,
		removeAttachment,
		removeComment,
		saveIssue,
		setWatching,
		updateComment
	} from './issue.remote';
	import { getUnreadCount } from '#lib/notifications.remote.ts';
	import { submitOnShortcut, submitShortcut } from '#lib/submit-shortcut.ts';
	import { page } from '$app/state';
	import CommentBarFields from './CommentBarFields.svelte';

	interface Props {
		projectKey: string;
		number: number;
		/** プロジェクトのステータスと課題種別。プロジェクトのレイアウトが読み込んだもの（課題の詳細では取り直さない） */
		statuses: StatusDef[];
		issueTypes: { id: string; name: string; color: string | null }[];
		/** 'sheet' はタイムラインなどの横に出す 1 列表示。削除は詳細ページでだけ行う */
		variant?: 'page' | 'sheet';
		/** 属性の保存に成功したとき（呼び出し側の一覧を取り直すため） */
		onsaved?: () => void;
		/**
		 * 「新規課題」の行き先。起票できるときだけ詳細ページが渡す（一覧と同じボタン。一覧へ戻らずに起票できるように）。
		 * 横に出す表示（sheet）では、後ろの一覧の見出しに同じボタンがあるので出さない
		 */
		newIssueHref?: string;
	}
	let {
		projectKey,
		number,
		statuses,
		issueTypes,
		variant = 'page',
		onsaved,
		newIssueHref
	}: Props = $props();
	const newIssue = $derived(variant === 'page' ? newIssueHref : undefined);
	const ref = $derived({ key: projectKey, number });
	const me = $derived(page.data.user);
	// 同じページで別の課題に切り替えても入力が混ざらないよう、フォームは課題ごとに分ける。
	// 保存のたびにも作り直す。フォームは一度入力した項目の値を持ち続け、後でボードなどで
	// 変わっても表示が追いつかないため
	let saves = $state(0);
	const save = $derived(saveIssue.for(`${projectKey}-${number}-${saves}`));
	// 下の欄（コメントと属性の変更をまとめて登録する）。属性の欄の値は CommentBarFields が持つので、作り直さない
	// （作り直すと、書きかけのコメントが消える）
	const post = $derived(postActivity.for(`${projectKey}-${number}`));
	const detailQuery = $derived(getIssueDetail(ref));
	// 開いた課題に自分宛ての未読（通知・ウォッチ）があれば既読にする（サイドバーの未読数はコマンドが取り直す）。
	// なければリクエストを送らず、詳細と一緒に届いた未読数でサイドバーを更新する。課題ごとに 1 回だけ決める。
	// kit は使わなくなった query の値を少しの間持つので、同じ課題を開き直すと前に表示した値がそのまま出る。
	// その値なら詳細を取り直し、取り直した値で決める（古い表示と古い未読で判断しない）
	let readChecked: object | undefined;
	$effect(() => {
		const q = detailQuery;
		const loaded = q.current;
		if (!loaded) return;
		if (readChecked !== q) {
			if (shownDetails.has(loaded)) {
				untrack(() => void q.refresh());
				return;
			}
			readChecked = q;
			const { key, number } = ref;
			untrack(() => {
				if (loaded.unread) void readIssueNotifications({ key, number }).catch(() => {});
				else getUnreadCount().set(loaded.unreadCounts);
			});
		}
		shownDetails.add(loaded);
	});
	const detail = $derived(await detailQuery);
	// コメント・変更履歴・添付は詳細と同じリクエストで届く（コメントと変更履歴は新しいものだけ）。コメントの投稿・
	// リアクションや添付の削除のあとは getComments・getAttachments だけを、保存のあとは getIssueCore（課題と変更履歴）だけを
	// 取り直す（ほかは取り直さない）ので、届いた値をそれらの query に入れて使う。
	// 値を入れる前に query の値を読むと取りにいく（リクエストが増える）ので、入れた詳細（seeded）が今の詳細のときだけ読む。
	// query は詳細を取った引数で作る（表示中の詳細と別の課題の query を読まない）
	const commentsQuery = $derived(getComments(detail.ref));
	const attachmentsQuery = $derived(getAttachments(detail.ref));
	const coreQuery = $derived(getIssueCore(detail.ref));
	// 詳細の値と同じものかを比べるので、proxy にしない（$state だと proxy が入り、詳細の値と一致しない）
	let seeded = $state.raw<object>();
	$effect.pre(() => {
		const d = detail;
		untrack(() => {
			commentsQuery.set({ items: d.comments, total: d.commentTotal });
			attachmentsQuery.set(d.attachments);
			coreQuery.set(
				newerCore(latestCore.get(`${d.ref.key}-${d.ref.number}`), {
					issue: d.issue,
					changes: d.changes,
					changeTotal: d.changeTotal
				})
			);
		});
		seeded = d;
	});
	const fromQueries = $derived(seeded === detail);
	/** 新しいコメントと、コメントの件数（届いていないものも含む） */
	const recentComments = $derived(
		(fromQueries ? commentsQuery.current : undefined) ?? {
			items: detail.comments,
			total: detail.commentTotal
		}
	);
	const attachments = $derived(
		(fromQueries ? attachmentsQuery.current : undefined) ?? detail.attachments
	);
	/** 課題と新しい変更履歴（保存のあとは取り直した値） */
	const core = $derived(
		(fromQueries ? coreQuery.current : undefined) ?? {
			issue: detail.issue,
			changes: detail.changes,
			changeTotal: detail.changeTotal
		}
	);
	// 取り直した課題を覚える（戻ってきたときに保存前の詳細で上書きしない）。取り直した課題が詳細より新しく、
	// 詳細の選択肢の一覧（開いたときのもの）にない担当者・カテゴリー・マイルストーン・カスタム属性を指していれば、詳細を取り直す
	// （そのままだと欄が「未設定」などになり、次の保存でほかの人の変更を消してしまう）。取り直した詳細は同じだけ新しいので、
	// 一覧にない ID が残っても取り直しは繰り返さない
	$effect(() => {
		const current = fromQueries ? coreQuery.current : undefined;
		if (!current) return;
		const d = detail;
		untrack(() => {
			rememberCore(latestCore, `${d.ref.key}-${d.ref.number}`, current, d);
			if (
				current.issue.updatedAt.getTime() > d.issue.updatedAt.getTime() &&
				hasUnknownOptions(current.issue, d)
			) {
				void detailQuery.refresh();
			}
		});
	});
	// 本文とコメントの Markdown はサーバーの CPU 時間を使わないよう、ブラウザで HTML にする
	let renderMarkdown = $state<RenderMarkdown>();
	let rendererFailed = $state(false);
	loadRenderer().then(
		(render) => (renderMarkdown = render),
		() => (rendererFailed = true)
	);
	const activityLoaded = $derived(renderMarkdown !== undefined);
	const activityFailed = $derived(rendererFailed);
	/**
	 * 課題キー（PROJ-12）をリンクにするプロジェクト。サイドバーと同じく、ルートのレイアウトが読んだ見られるプロジェクトを使う
	 * （課題の詳細のリクエストで一覧を読み直さない）。一覧を取り直しても、キーが同じなら変換し直さないよう文字列で比べる
	 */
	const projectKeyList = $derived(
		((page.data.projects ?? []) as { key: string }[]).map((p) => p.key).join(' ')
	);
	const projectKeys = $derived(new Set(projectKeyList.split(' ').filter(Boolean)));
	/**
	 * コメントの本文の HTML。リアクションや投稿のたびにコメントを取り直すので、同じ本文は変換し直さない。
	 * 課題キーをリンクにするプロジェクト（見られるもの）が変わったら作り直す
	 */
	const commentHtml = $derived.by(() => {
		const render = renderMarkdown;
		const keys = projectKeys;
		const from = projectKey;
		// 描画中に足していくだけの控えなので、変更を通知しない Map でよい
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const cache = new Map<string, string>();
		return (body: string) => {
			if (!render) return '';
			let html = cache.get(body);
			if (html === undefined)
				cache.set(body, (html = render(body, { projectKeys: keys, fromProject: from })));
			return html;
		};
	});
	type CommentView = (typeof detail.comments)[number];
	type ChangeView = (typeof detail.changes)[number];
	/** コメントと編集履歴を時刻順に並べる */
	function mergeActivity(cs: CommentView[], hs: ChangeView[]) {
		return [
			...cs.map((c) => ({ kind: 'comment' as const, id: c.id, at: c.createdAt, c })),
			...hs.map((h) => ({ kind: 'change' as const, id: h.id, at: h.createdAt, h }))
		].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
	}
	// 「コメントのみ表示」にすると編集履歴を隠す。選んだ表示はブラウザごとに覚える
	const COMMENTS_ONLY_KEY = 'issue-comments-only';
	let commentsOnly = $state(false);
	onMount(() => {
		try {
			commentsOnly = localStorage.getItem(COMMENTS_ONLY_KEY) === '1';
		} catch {
			// localStorage が使えない環境ではすべて表示のまま
		}
	});
	function setCommentsOnly(value: boolean) {
		commentsOnly = value;
		try {
			if (value) localStorage.setItem(COMMENTS_ONLY_KEY, '1');
			else localStorage.removeItem(COMMENTS_ONLY_KEY);
		} catch {
			// 覚えられなくても切り替えはできる
		}
	}
	/** 「コメントのみ表示」なら編集履歴を除く */
	const onlyShown = <T extends { kind: 'comment' | 'change' }>(list: T[]) =>
		commentsOnly ? list.filter((e) => e.kind === 'comment') : list;
	// 件数が多いときは新しい 20 件だけを出し、それより前は「以前の◯件を表示」で開く。
	// 開いた状態は課題ごと（シートで別の課題に切り替えたら閉じる）
	let expandedFor = $state<string | null>(null);
	const issueKey = $derived(`${projectKey}-${number}`);
	/** 親課題の候補を取った課題（親課題の欄にフォーカスしたとき） */
	let parentOptionsFor = $state<string | null>(null);
	/** 届いた新しいコメントと変更履歴 */
	const windowActivity = $derived(mergeActivity(recentComments.items, core.changes));
	/** 届いていないコメント・変更履歴がある（それより前は、開いたときに getAllActivity で取る） */
	const windowPartial = $derived(
		recentComments.total > recentComments.items.length || core.changeTotal > core.changes.length
	);
	/** 通知などのリンク先（URL の #） */
	const hashTarget = $derived(page.url.hash.slice(1));
	const isTarget = (e: { kind: string; id: string }) => `${e.kind}-${e.id}` === hashTarget;
	/** リンク先が、届いた新しいもののうち最初に出す分に入っていない（以前のものを取らないと出せない） */
	const targetOlder = $derived(
		windowPartial &&
			/^(comment|change)-/.test(hashTarget) &&
			!(commentsOnly && hashTarget.startsWith('change-')) &&
			!onlyShown(windowActivity).slice(-RECENT_ACTIVITY_COUNT).some(isTarget)
	);
	/** すべてのコメントと変更履歴。以前のものを開いたとき・リンク先が以前のものにあるときだけ取る */
	const allQuery = $derived(
		windowPartial && (expandedFor === issueKey || targetOlder)
			? getAllActivity(detail.ref)
			: undefined
	);
	const all = $derived(allQuery?.current);
	const comments = $derived(all?.comments ?? recentComments.items);
	// すべてを取った後に属性を保存して増えた変更履歴は、取り直した課題（新しいもの）にある。変更履歴は書き換わらないので足すだけでよい
	const changes = $derived.by(() => {
		if (!all) return core.changes;
		const ids = new Set(all.changes.map((h) => h.id));
		return [...all.changes, ...core.changes.filter((h) => !ids.has(h.id))];
	});
	const commentTotal = $derived(all ? all.comments.length : recentComments.total);
	const changeTotal = $derived(all ? changes.length : core.changeTotal);
	/** 出しているのが新しいものだけ（すべてがまだ届いていない） */
	const partial = $derived(windowPartial && !all);
	const loadingAll = $derived(allQuery !== undefined && !all);
	const activity = $derived(all ? mergeActivity(comments, changes) : windowActivity);
	const shownActivity = $derived(onlyShown(activity));
	const hiddenCount = $derived.by(() => {
		const total = commentsOnly ? commentTotal : commentTotal + changeTotal;
		const hidden = total - RECENT_ACTIVITY_COUNT;
		if (hidden <= 0 || expandedFor === issueKey) return 0;
		// 通知などのリンクで開いたコメントが隠れる位置にあるときは折りたたまない（届いていなければ、すべてを取ってから）
		if (!partial && hashTarget && shownActivity.slice(0, hidden).some(isTarget)) return 0;
		return hidden;
	});
	// 新しいものだけのうちは、最初に出す分だけを出す（それより前は、届いた分だけでは途中が抜ける）
	const visibleActivity = $derived(
		hiddenCount > 0 || partial ? shownActivity.slice(-RECENT_ACTIVITY_COUNT) : shownActivity
	);
	/** コメントを変えるコマンドで、すべてのコメント・変更履歴を開いていれば同じ応答で取り直してもらう */
	const activityUpdates = () => (allQuery ? [allQuery] : []);
	// リンク先のコメント（URL の #）は、コメントをブラウザで取った後に描かれるので、
	// ブラウザのスクロールでは届かない。読み込めたときに改めてスクロールする（以前のものなら、すべてが届いてから）。
	// 開いたまま # だけを変えたとき（コピーした URL を同じタブで開いたときなど）も、そのコメントへ移る
	let scrolledTo: string | null = null;
	$effect(() => {
		const target = hashTarget;
		if (!activityLoaded || loadingAll || target === scrolledTo) return;
		scrolledTo = target;
		if (/^(comment|change)-/.test(target)) {
			void tick().then(() => document.getElementById(target)?.scrollIntoView());
		}
	});
	const mentionCandidates = $derived(
		detail.assignees
			.filter((u) => !u.disabled)
			.map(({ id, name, romaji, image }) => ({ id, name, romaji, image }))
	);

	async function deleteAttachment(attachmentId: string) {
		try {
			await removeAttachment({ ...ref, attachmentId });
		} catch {
			failed();
		}
	}
	const issue = $derived(core.issue);
	/** 本文の HTML（コメントと同じくブラウザで変換する）。変換の関数を読み込むまでは undefined */
	const descriptionHtml = $derived(
		renderMarkdown?.(issue.description, { projectKeys, fromProject: projectKey })
	);
	/** 属性フォームの各項目の、表示中の課題での値（入力の初期値と、変えたかどうかの比較に使う） */
	const shown = $derived({
		title: issue.title,
		description: issue.description,
		typeId: issue.typeId ?? '',
		status: issue.status,
		resolution: issue.resolution ?? '',
		priority: issue.priority,
		parentNumber: issue.parent ? String(issue.parent.number) : '',
		milestoneId: issue.milestoneId ?? '',
		startDate: issue.startDate ?? '',
		dueDate: issue.dueDate ?? '',
		estimatedHours: issue.estimatedHours === null ? '' : String(issue.estimatedHours),
		actualHours: issue.actualHours === null ? '' : String(issue.actualHours)
	});
	const perms = $derived(detail.perms);
	/** 保存済みの種別（見出しのタグに出す） */
	const savedType = $derived(issueTypes.find((t) => t.id === issue.typeId));
	// 種別の select で選んだ（まだ保存していない）種別。選んだ種別に出す属性を決める。保存したら課題の値に戻す
	let pickedType = $state<{ issue: string; id: string }>();
	const selectedTypeId = $derived(
		(pickedType?.issue === issueKey ? pickedType.id : shown.typeId) || null
	);
	/** 選んでいる種別で出す属性の今の値（保存済み） */
	const customValues = $derived(
		visibleCustomValues(detail.customFields, selectedTypeId, issue.customValues)
	);
	// ウォッチの付け外しの結果。課題の詳細は取り直さない（本文の HTML をサーバーで作り直さないため）。
	// 同じページで別の課題に切り替えたら使わないよう、課題キーと組にして持つ
	let watchOverride = $state<{ issueKey: string; watching: boolean }>();
	const watching = $derived(
		watchOverride?.issueKey === issueKey ? watchOverride.watching : detail.watching
	);
	let watchBusy = $state(false);
	async function toggleWatch() {
		const target = issueKey;
		watchBusy = true;
		try {
			const res = await setWatching({ ...ref, watching: !watching });
			watchOverride = { issueKey: target, watching: res.watching };
		} catch {
			failed();
		} finally {
			watchBusy = false;
		}
	}
	const canSave = $derived(perms.edit || perms.changeStatus || perms.assign);
	/**
	 * タイトル・本文の編集を始めたときの入力欄の初期値。null なら表示モード。
	 * シートで別の課題に切り替えたら閉じるよう、課題キーと組にして持つ
	 */
	let editStart = $state<{
		issue: string;
		title: string;
		body: string;
		/** 編集を始めたときの保存済みの値（バックアップの後にほかの人が変えたかを見分ける） */
		base: DraftBase;
	} | null>(null);
	const editing = $derived(editStart?.issue === issueKey);
	// 課題を切り替えたら編集を閉じる（課題のページでは、同じコンポーネントのまま別の課題に移る）。
	// 開いたままにすると、戻ってきたときに編集を始めたときの値で入力欄を開き直してしまう。入力は帯から復元する
	$effect.pre(() => {
		void issueKey;
		untrack(() => {
			if (editStart && editStart.issue !== issueKey) editStart = null;
		});
	});
	let editRegion = $state<HTMLElement>();
	let editButton = $state<HTMLButtonElement>();
	let discardDialog = $state<HTMLDialogElement>();
	const savedTitleBody = () => ({ title: shown.title, body: shown.description });
	/** 入力欄を開き、タイトルの欄にフォーカスを移す（押したボタンは隠れるので、移さないとページの先頭に戻る） */
	async function openEdit(values: { title: string; body: string }) {
		editStart = { issue: issueKey, ...values, base: savedTitleBody() };
		await tick();
		editRegion?.querySelector<HTMLInputElement>('#issue-title')?.focus();
	}
	function startEdit() {
		openEdit({ title: shown.title, body: shown.description });
	}
	/**
	 * 入力欄を閉じる。フォーカスが入力欄の中にあって消えたときは「編集」に戻す
	 * （属性の「保存」で閉じたときは、そのボタンに残す）。画面は動かさない
	 */
	async function closeEdit() {
		editStart = null;
		await tick();
		if (!document.activeElement || document.activeElement === document.body) {
			editButton?.focus({ preventScroll: true });
		}
	}
	/** 編集中のタイトル・本文の入力欄の値 */
	function editedValues() {
		return {
			title: editRegion?.querySelector<HTMLInputElement>('#issue-title')?.value ?? '',
			body:
				editRegion?.querySelector<HTMLTextAreaElement>('textarea#issue-description')?.value ?? ''
		};
	}
	/** 保存済みの値から変えていなければそのまま閉じ、変えていれば破棄するかを確かめる */
	function cancelEdit() {
		const { title, body } = editedValues();
		if (title.trim() === shown.title.trim() && body.trim() === shown.description.trim()) {
			// 打って元に戻した分は flush で消える（帯の入力があれば keep で書き戻す）。残ったものを読み直す
			editWriter?.flush();
			editDraft = readEditDraft();
			closeEdit();
		} else discardDialog?.showModal();
	}

	// 保存していないタイトル・本文の入力のバックアップ（$lib/drafts.ts）。ユーザー ID は値で持ち、
	// page.data が取り直されても（ID が同じなら）書き込みを作り直さない
	const userId = $derived(me?.id);
	// 課題の ID も持たせ、同じ番号の別の課題（完全に削除して番号を使い直した）のバックアップを出さない。
	// 表示中の詳細が別の課題のもの（切り替えの途中）なら ID は持たせない（今の課題のバックアップを消さないように）
	const issueId = $derived(
		detail.ref.key === projectKey && detail.ref.number === number ? detail.issue.id : undefined
	);
	const editTarget = $derived<DraftTarget | null>(
		userId ? { kind: 'edit', userId, projectKey, number, issueId } : null
	);
	const editWriter = $derived(editTarget && draftWriter(editTarget));
	// 課題を切り替えたとき・画面を離れるときは、待たずに書く
	$effect(() => {
		const w = editWriter;
		return () => w?.flush();
	});
	/** 表示中の課題のバックアップ（帯に出す）。localStorage はブラウザでだけ読む */
	let editDraft = $state<{ issue: string; draft: Draft } | null>(null);
	/** 表示中の課題のバックアップを、どの課題のものかと組にして読む（課題を切り替えた直後に前の課題の帯を出さない） */
	function readIssueDraft(t: DraftTarget | null) {
		const draft = t && readDraft(t);
		return draft ? { issue: issueKey, draft } : null;
	}
	const readEditDraft = () => readIssueDraft(editTarget);
	$effect(() => {
		void editTarget;
		editDraft = untrack(readEditDraft);
	});
	/** 帯の入力を復元も破棄もしていないうちは、打って元に戻したら帯の入力を残す（keep） */
	const unresolved = (d: { issue: string; draft: Draft } | null) =>
		d?.issue === issueKey ? d.draft : undefined;
	function onEditInput() {
		if (!editStart) return;
		editWriter?.schedule(editedValues(), savedTitleBody(), {
			base: editStart.base,
			keep: unresolved(editDraft)
		});
	}
	function restoreEdit() {
		const d = editDraft?.draft;
		if (!d) return;
		// 注意を見た上で続けるので、次は今の値を元にして比べる（openEdit が base を今の値にする）
		editDraft = null;
		openEdit(restoredValues(d, savedTitleBody()));
	}
	/** 保存・破棄したとき。待っている書き込みも捨てる（画面を離れたときの flush で戻ってこないように） */
	function discardEditBackup() {
		editWriter?.cancel();
		if (editTarget) clearDraft(editTarget);
		editDraft = null;
	}

	// 送っていないコメントのバックアップ。新しいコメントの欄だけ（既存のコメントの編集は対象外）
	const commentTarget = $derived<DraftTarget | null>(
		userId ? { kind: 'comment', userId, projectKey, number, issueId } : null
	);
	const commentWriter = $derived(commentTarget && draftWriter(commentTarget));
	$effect(() => {
		const w = commentWriter;
		return () => w?.flush();
	});
	let commentDraft = $state<{ issue: string; draft: Draft } | null>(null);
	$effect(() => {
		void commentTarget;
		commentDraft = untrack(() => readIssueDraft(commentTarget));
	});
	let commentFormEl = $state<HTMLFormElement>();
	let commentEditor = $state<MarkdownEditor>();
	/** 送信中に本文を空にしている間（バックアップは成功するまで残す） */
	let clearingBody = false;
	function onCommentInput(e: Event) {
		barError = null;
		// 属性の欄の入力は、コメントのバックアップに関係しない
		if (!(e.target instanceof HTMLTextAreaElement) || clearingBody) return;
		// ⌘+Enter で登録してたたんだ後も、フォーカスは欄に残る。続けて打ったら広げる
		if (commentFormEl?.contains(document.activeElement)) openBar();
		commentWriter?.schedule(
			{ body: e.target.value },
			{ body: '' },
			{ keep: unresolved(commentDraft) }
		);
	}
	function restoreComment() {
		const textarea = commentFormEl?.querySelector('textarea');
		if (!commentDraft || !textarea) return;
		// 送信に失敗したときに戻すのと同じく、input を出して remote form とエディタに伝える
		setBarBody(textarea, commentDraft.draft.body);
		commentDraft = null;
		focusCommentEditor();
	}
	function discardCommentBackup() {
		commentWriter?.cancel();
		if (commentTarget) clearDraft(commentTarget);
		commentDraft = null;
	}
	/** コメントを引用して、新しいコメントの欄の末尾に入れる（Backlog の「引用」） */
	function quote(body: string) {
		commentEditor?.appendMarkdown(quoteComment(body));
	}
	/** 帯のボタンは消えるので、コメントの欄にフォーカスを移す（エディタが復元した本文を読み込んでから） */
	async function focusCommentEditor() {
		await tick();
		commentEditor?.focus();
	}
	/** 差分を開いている履歴（差分の計算は開いたときだけ行う） */
	const openDiffs = new SvelteSet<string>();
	let editingComment = $state<string | null>(null);
	const attrFormId = $derived(`issue-attributes-${variant}`);
	// チェックボックスを送る name（リモートフォームの配列フィールド）
	const assigneeName = $derived(save.fields.assigneeIds.as('checkbox', 'x').name);
	const categoryName = $derived(save.fields.categoryIds.as('checkbox', 'x').name);
	const customFieldsName = $derived(save.fields.customFields.as('hidden', '').name);
	/**
	 * カスタム属性の欄は remote form が作った name ではないので、入力・フォーカスのイベントをフォームに伝えない
	 * （伝えると remote form が name を解釈できず例外 form_field_unbound を出す）。値は dropUnchanged が送信のときに読む。
	 * remote form は input をフォームでバブリングのときに、focusout をフォームで捕捉（capture）のときに受ける
	 * （kit 3.5.3 から）。input は欄から外へのバブリングを止め、focusout はフォームより先の document の捕捉で止める
	 */
	const isolateEvents: Attachment<HTMLElement> = (node) => {
		const stop = (e: Event) => e.stopPropagation();
		const stopFocusOut = (e: Event) => {
			if (e.target instanceof Node && node.contains(e.target)) e.stopPropagation();
		};
		node.addEventListener('input', stop);
		document.addEventListener('focusout', stopFocusOut, true);
		return () => {
			node.removeEventListener('input', stop);
			document.removeEventListener('focusout', stopFocusOut, true);
		};
	};
	const issueHref = (n: number) => `/projects/${projectKey}/issues/${n}`;

	// 送るのは表示中の値から変えた項目だけにする。全項目を送ると、開いた後にタイムラインや
	// 他の人が変えた項目まで、画面に残っていた古い値で上書きしてしまう
	function dropUnchanged(e: FormDataEvent) {
		for (const field of Object.keys(shown) as (keyof typeof shown)[]) {
			const { name } = save.fields[field].as('text');
			if (e.formData.get(name) === shown[field]) e.formData.delete(name);
		}
		// 複数選択は、選んだ ID の集まりが変わっていなければ送らない
		for (const [name, current] of [
			[assigneeName, issue.assigneeIds],
			[categoryName, issue.categoryIds]
		] as const) {
			const ids = e.formData.getAll(name).filter(Boolean);
			if (ids.length === current.length && ids.every((id) => current.includes(id as string))) {
				e.formData.delete(name);
			}
		}
		// カスタム属性は、変えたものだけを JSON（{ 属性ID: 値 | null }）で 1 つの項目にして送る
		// 欄は remote form の自前の name ではないので、送信用の項目から外して読む
		const stripped = new FormData();
		for (const [key, value] of [...e.formData.entries()]) {
			if (!key.startsWith('cf:') && !key.startsWith('cfm:')) continue;
			e.formData.delete(key);
			stripped.append(key, value);
		}
		const changed = changedCustomFields(
			detail.customFields,
			selectedTypeId,
			customValues,
			customFieldsFromForm(stripped)
		);
		const customName = customFieldsName;
		if (Object.keys(changed).length > 0) e.formData.set(customName, JSON.stringify(changed));
		else e.formData.delete(customName);
	}

	async function deleteComment(commentId: string) {
		try {
			await removeComment({ ...ref, commentId }).updates(...activityUpdates());
		} catch {
			failed();
		}
	}

	// 押したらすぐ表示を変え、サーバーの結果で置き換える
	async function react(commentId: string, emoji: string) {
		if (!me) return;
		const user = { id: me.id, name: me.name };
		const toggle = (list: CommentView[]) =>
			list.map((c) =>
				c.id === commentId ? { ...c, reactions: toggleReactionIn(c.reactions, emoji, user) } : c
			);
		const opened = allQuery;
		try {
			await reactToComment({ ...ref, commentId, emoji }).updates(
				commentsQuery.withOverride((w) => ({ ...w, items: toggle(w.items) })),
				...(opened
					? [
							opened.current
								? opened.withOverride((a) => ({ ...a, comments: toggle(a.comments) }))
								: opened
						]
					: [])
			);
		} catch {
			failed();
		}
	}

	async function downloadAttachment(a: { url: string; filename: string }) {
		try {
			await downloadUrl(a.url, a.filename);
		} catch {
			toast.error(m.issue_download_failed());
		}
	}

	const failed = () => toast.error(m.issue_error());

	async function copyIssueKey(e: MouseEvent) {
		const key = `${projectKey}-${issue.number}`;
		try {
			await navigator.clipboard.writeText(e.shiftKey ? `${key} ${issue.title}` : key);
			toast.success(m.issue_copied());
		} catch {
			toast.error(m.issue_copy_failed());
		}
	}

	// 送信直後に自分のコメントを仮表示し、サーバーの結果で本物に置き換える
	type PendingComment = { id: number; body: string };
	let pendingComments = $state<PendingComment[]>([]);
	let nextPendingId = 0;

	// 下の欄は、広げている課題でだけ開く（シートで別の課題に切り替えたらたたむ）。広げている間だけ属性の欄を描く
	let barOpenFor = $state<string | null>(null);
	const barOpen = $derived(barOpenFor === issueKey);
	/** 欄の幅（広ければ属性をエディタの右に、狭ければ下に並べる） */
	let barWidth = $state(0);
	const barWide = $derived(barWidth >= 840);
	/** 送らずに止めたときに欄に出す文（コメントも属性の変更もないとき） */
	let barError = $state<string | null>(null);
	/** たたんだ後にフォーカスだけ戻すとき、その focusin で欄を開き直さない（押して開くのは pointerup） */
	let quietFocus = false;
	function openBar() {
		if (barOpen) return;
		barOpenFor = issueKey;
		barError = null;
	}
	function closeBar() {
		barOpenFor = null;
		barError = null;
	}
	/** たたんだ欄の「属性の変更」・余白を押したとき。エディタを押したときと同じく、広げてエディタにフォーカスする */
	function openBarFromOutsideEditor() {
		openBar();
		focusCommentEditor();
	}
	/** たたんだ欄の余白（エディタ・ボタンなどの外）を押して離したとき */
	function onBarPointerUp(e: PointerEvent) {
		if (barOpen || e.button !== 0) return;
		const target = e.target as Element;
		// エディタは自分で広げる（押した位置にキャレットを置く）。帯の「復元する」などのボタンでは広げない
		if (target.closest('.bar-editor, button, a, input, select, textarea, label')) return;
		openBarFromOutsideEditor();
	}
	/** 押した「閉じる」「登録」は消えてフォーカスが body に落ちるので、たたんだエディタに戻す（欄は開かない） */
	async function focusCollapsedEditor() {
		await tick();
		quietFocus = true;
		commentEditor?.focus();
		// エディタは少し遅れてフォーカスを受けるので、focusin が過ぎるまで待ってから戻す
		setTimeout(() => (quietFocus = false), 150);
	}
	const barBodyName = $derived(post.fields.body.as('text').name);
	const barNames = $derived(
		Object.fromEntries(BAR_FIELDS.map((f) => [f, post.fields[f].as('text').name])) as Record<
			(typeof BAR_FIELDS)[number],
			string
		>
	);
	const barAssigneeName = $derived(post.fields.assigneeIds.as('checkbox', 'x').name);
	/** 下の欄も、今の値から変えた属性だけを送る（dropUnchanged と同じ理由） */
	function dropUnchangedBar(e: FormDataEvent) {
		const assignee = { name: barAssigneeName, current: issue.assigneeIds };
		for (const name of unchangedBarNames(e.formData, barNames, shown, assignee)) {
			e.formData.delete(name);
		}
	}
	/**
	 * 下の欄の登録で右の属性カードを作り直す前に、編集中のタイトル・本文の入力を編集の初期値に写す
	 * （作り直したフォームの入力欄は、初期値から始まるため）
	 */
	function keepEditedTitleBody() {
		if (editing && editStart) editStart = { ...editStart, ...editedValues() };
	}

	/** 下の欄の本文を書き換え、input を出して remote form とエディタに伝える */
	function setBarBody(textarea: HTMLTextAreaElement, body: string) {
		textarea.value = body;
		textarea.dispatchEvent(new Event('input', { bubbles: true }));
	}

	const commentForm = $derived(
		post.enhance(async ({ element, submit }) => {
			const textarea = element.querySelector('textarea')!;
			// 送る中身（onformdata が今の値と同じ属性を外した後のもの）
			const data = new FormData(element);
			const body = String(data.get(barBodyName) ?? '').trim();
			const sendsAttributes = [...Object.values(barNames), barAssigneeName].some((n) =>
				data.has(n)
			);
			if (!body && !sendsAttributes) {
				barError = m.comment_bar_empty();
				focusCommentEditor();
				return;
			}
			barError = null;
			const pending = body ? { id: ++nextPendingId, body } : null;
			if (pending) {
				// 送信中は本文を仮表示に移し、エディタは空にする。属性の欄はそのまま（失敗したら残す）
				pendingComments.push(pending);
				clearingBody = true;
				try {
					setBarBody(textarea, '');
				} finally {
					clearingBody = false;
				}
			}
			let ok = false;
			try {
				// コメントを送るときだけ、開いているすべてのコメント・変更履歴を同じ応答で取り直してもらう
				// （属性だけならサーバーは取り直さない。取り直さないものを頼むと失敗扱いになる）
				ok = await submit().updates(...(body ? activityUpdates() : []));
			} catch {
				failed();
			} finally {
				if (pending) pendingComments = pendingComments.filter((c) => c.id !== pending.id);
			}
			if (!ok) {
				// 失敗したら開いたまま入力を残す。本文は戻す（戻すときの input で改めてバックアップされる）。
				// 送っている間に打ち足していたら、送った本文の後ろに続ける
				if (body) {
					const typed = textarea.value.trim();
					setBarBody(textarea, typed ? `${body}\n\n${typed}` : body);
				}
				return;
			}
			// 送っている間に次のコメントを打ち始めていたら（⌘+Enter で送るとフォーカスは欄に残る）、消さずに開いたままにする。
			// そのバックアップは打ったときに書き直されている
			if (!textarea.value.trim()) {
				if (body) discardCommentBackup();
				closeBar();
				await tick();
				if (!element.contains(document.activeElement)) await focusCollapsedEditor();
			}
			// サーバーが実際に変えたときだけ（送った属性が今の値と同じなら、何も変わっていない）
			if ((post.result?.changed.length ?? 0) > 0) {
				// 右の属性カードを、今の保存と同じく作り直して新しい値を出す（編集中のタイトル・本文は残す）
				keepEditedTitleBody();
				pickedType = undefined;
				saves++;
				toast.success(m.issue_saved());
				onsaved?.();
			}
		})
	);
</script>

<svelte:window
	onpagehide={() => {
		editWriter?.flush();
		commentWriter?.flush();
	}}
/>

<!-- 変更の一覧。変更の項目と、変更を一緒に登録したコメントの項目で使う -->
{#snippet changeList(
	id: string,
	createdAt: Date,
	items: NonNullable<CommentView['changes']>,
	hasDescriptionDiff: boolean
)}
	<ul class="change-list">
		{#each items as ch (ch.customFieldId ?? ch.field)}
			<li class={{ full: ch.field === 'description' }}>
				{#if ch.field === 'description' && ch.from !== null && ch.to !== null}
					{const before = $derived(ch.from)}
					{const after = $derived(ch.to)}
					<details
						class="desc-diff"
						ontoggle={(e) => (e.currentTarget.open ? openDiffs.add(id) : openDiffs.delete(id))}
					>
						<summary>{m.issue_change_description_diff()}</summary>
						{#if openDiffs.has(id)}
							{@render descriptionDiff(before, after)}
						{/if}
					</details>
				{:else if ch.field === 'description' && hasDescriptionDiff}
					<!-- 差分は圧縮して別の列にあり、開いたときに取り寄せる -->
					<details
						class="desc-diff"
						ontoggle={(e) => (e.currentTarget.open ? openDiffs.add(id) : openDiffs.delete(id))}
					>
						<summary>{m.issue_change_description_diff()}</summary>
						{#if openDiffs.has(id)}
							{const diffQuery = $derived(
								getDescriptionDiff({
									key: projectKey,
									number,
									changeId: id,
									createdAt: createdAt.getTime()
								})
							)}
							{#if diffQuery.current}
								{const { before, after } = $derived(diffQuery.current)}
								{@render descriptionDiff(before, after)}
							{:else}
								<p class="activity-empty" role="status">
									{diffQuery.error ? m.issue_diff_failed() : m.issue_loading()}
								</p>
							{/if}
						{/if}
					</details>
				{:else if ch.field === 'description'}
					<!-- 差分の保存を始める前の履歴 -->
					<span>{m.issue_change_description()}</span>
				{:else}
					<span class="change-field">
						{ch.label ?? fieldLabel(ch.field)}
					</span>
					<span class="change-value">
						{ch.from === null ? m.issue_unset() : changeValueLabel(ch.field, ch.from)}
					</span>
					<span class="change-arrow" aria-label={m.issue_change_arrow()}>→</span>
					<span class="change-value">
						{ch.to === null ? m.issue_unset() : changeValueLabel(ch.field, ch.to)}
					</span>
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<!-- 差分の表示は開いたときに読み込む -->
{#snippet descriptionDiff(before: string, after: string)}
	<svelte:boundary>
		{const { default: DescriptionDiff } = await import('#lib/components/DescriptionDiff.svelte')}
		<DescriptionDiff {before} {after} />
		{#snippet pending()}
			<p class="activity-empty" role="status">{m.issue_loading()}</p>
		{/snippet}
		{#snippet failed()}
			<p class="activity-empty" role="status">{m.issue_diff_failed()}</p>
		{/snippet}
	</svelte:boundary>
{/snippet}

{#snippet attributes()}
	<form
		id={attrFormId}
		class="card"
		style="padding: 20px"
		onformdata={dropUnchanged}
		{@attach submitOnShortcut()}
		{...save.enhance(async ({ submit }) => {
			// 編集していなかったときの保存（属性だけ）では、タイトル・本文のバックアップを残す
			const titleBodySent = editing;
			try {
				if (await submit()) {
					if (titleBodySent) discardEditBackup();
					closeEdit();
					pickedType = undefined;
					saves++;
					toast.success(m.issue_saved());
					onsaved?.();
				}
			} catch {
				failed();
			}
		})}
	>
		<input {...save.fields.key.as('hidden', ref.key)} />
		<input {...save.fields.number.as('hidden', ref.number)} />
		<!-- 変えたカスタム属性の JSON を入れる欄（dropUnchanged が送信のときに値を決める） -->
		<input {...save.fields.customFields.as('hidden', '')} />
		<h2 class="card-title">{m.issue_fields()}</h2>
		<div class="prop-list">
			{#if issueTypes.length > 0 || issue.typeId}
				<!-- 他の属性と同じく「保存」で保存する。選んだ時点で、下のカスタム属性の欄が選んだ種別のものに替わる -->
				<div class="prop-row">
					<label for={`issue-type-${variant}`}>
						<Shapes style="--c: var(--c-teal)" />{fieldLabel('type')}
					</label>
					<select
						class="select"
						id={`issue-type-${variant}`}
						{...save.fields.typeId.as('select', shown.typeId)}
						disabled={!perms.edit}
						onchange={(e) => (pickedType = { issue: issueKey, id: e.currentTarget.value })}
					>
						{#if !issue.typeId}<option value="">{m.issue_unset()}</option>{/if}
						{#each issueTypes as t (t.id)}
							<option value={t.id}>{issueTypeLabel(t.name)}</option>
						{/each}
					</select>
				</div>
			{/if}
			<div class="prop-row">
				<label for="issue-status">
					<CircleDot style="--c: var(--c-blue)" />{fieldLabel('status')}
				</label>
				<select
					class="select"
					id="issue-status"
					{...save.fields.status.as('select', shown.status)}
					disabled={!perms.changeStatus}
				>
					{#each statuses as s (s.key)}
						<option value={s.key}>{statusLabel(s)}</option>
					{/each}
				</select>
			</div>
			<div class="prop-row">
				<label for="issue-resolution">
					<CircleCheck style="--c: var(--c-green)" />{fieldLabel('resolution')}
				</label>
				<select
					class="select"
					id="issue-resolution"
					{...save.fields.resolution.as('select', shown.resolution)}
					disabled={!perms.edit}
				>
					<option value="">{m.issue_unset()}</option>
					{#each RESOLUTIONS as r (r)}
						<option value={r}>{resolutionLabel(r)}</option>
					{/each}
				</select>
			</div>
			<div class="prop-row">
				<label for="issue-priority">
					<Flag style="--c: var(--c-orange)" />{fieldLabel('priority')}
				</label>
				<select
					class="select"
					id="issue-priority"
					{...save.fields.priority.as('select', shown.priority)}
					disabled={!perms.edit}
				>
					{#each PRIORITIES as p (p)}
						<option value={p}>{priorityLabel(p)}</option>
					{/each}
				</select>
			</div>
			<div class="prop-row">
				<span class="prop-label" id={`issue-assignee-${variant}-label`}>
					<UsersRound style="--c: var(--c-pink)" />{fieldLabel('assignee')}
				</span>
				<div class="min-w-0">
					<!-- 全員外したときも送るための空の値（サービス側で除く） -->
					{#if perms.assign}<input type="hidden" name={assigneeName} value="" />{/if}
					<MultiSelect
						id={`issue-assignee-${variant}`}
						name={assigneeName}
						options={detail.assignees
							.filter((u) => !u.disabled || issue.assigneeIds.includes(u.id))
							.map((u) => ({
								value: u.id,
								label: u.disabled ? m.issue_user_disabled({ name: u.name }) : u.name,
								avatar: u
							}))}
						selected={[...issue.assigneeIds]}
						placeholder={m.issue_unassigned()}
						disabled={!perms.assign}
					/>
				</div>
			</div>
			<div class="prop-row">
				<label for={`issue-parent-${variant}`}>
					<CornerLeftUp style="--c: var(--c-violet)" />{fieldLabel('parent')}
				</label>
				<div class="min-w-0">
					<input
						class="input"
						id={`issue-parent-${variant}`}
						list={`issue-parent-${variant}-options`}
						inputmode="numeric"
						placeholder={detail.children.length > 0
							? m.issue_parent_blocked()
							: m.issue_number_placeholder()}
						{...save.fields.parentNumber.as('text', shown.parentNumber)}
						disabled={!perms.edit || detail.children.length > 0}
						onfocus={() => (parentOptionsFor = issueKey)}
					/>
					<!-- 候補はプロジェクトの課題数だけ増えるので、欄を使うときに取る -->
					<datalist id={`issue-parent-${variant}-options`}>
						{#if parentOptionsFor === issueKey}
							<svelte:boundary>
								{#each await getParentCandidates(ref) as c (c.number)}
									<option value={String(c.number)}>{projectKey}-{c.number} {c.title}</option>
								{/each}
								{#snippet pending()}{/snippet}
								<!-- 取れなくても候補が出ないだけで、番号の入力はできる -->
								{#snippet failed()}{/snippet}
							</svelte:boundary>
						{/if}
					</datalist>
				</div>
			</div>
			<div class="prop-row">
				<span class="prop-label" id={`issue-category-${variant}-label`}>
					<Tag style="--c: var(--c-amber)" />{fieldLabel('category')}
				</span>
				<div class="min-w-0">
					<!-- 全部外したときも送るための空の値（サービス側で除く） -->
					{#if perms.edit}<input type="hidden" name={categoryName} value="" />{/if}
					<MultiSelect
						id={`issue-category-${variant}`}
						name={categoryName}
						options={detail.categories.map((c) => ({ value: c.id, label: c.name }))}
						selected={[...issue.categoryIds]}
						placeholder={m.issue_unset()}
						disabled={!perms.edit}
					/>
				</div>
			</div>
			<div class="prop-row">
				<label for="issue-milestone">
					<Milestone style="--c: var(--c-teal)" />{fieldLabel('milestone')}
				</label>
				<select
					class="select"
					id="issue-milestone"
					{...save.fields.milestoneId.as('select', shown.milestoneId)}
					disabled={!perms.edit}
				>
					<option value="">{m.issue_unset()}</option>
					{#each detail.milestones as ms (ms.id)}
						<option value={ms.id}>
							{ms.completedAt
								? m.issue_milestone_done({ name: milestoneLabel(ms) })
								: milestoneLabel(ms)}
						</option>
					{/each}
				</select>
			</div>
			<div class="prop-row">
				<label for="issue-start">
					<Calendar style="--c: var(--c-lime)" />{fieldLabel('startDate')}
				</label>
				<input
					class="input"
					id="issue-start"
					{...save.fields.startDate.as('date', shown.startDate)}
					disabled={!perms.edit}
				/>
			</div>
			<div class="prop-row">
				<label for="issue-due">
					<CalendarClock style="--c: var(--c-red)" />{fieldLabel('dueDate')}
				</label>
				<input
					class="input"
					id="issue-due"
					{...save.fields.dueDate.as('date', shown.dueDate)}
					disabled={!perms.edit}
				/>
			</div>
			<!-- step="any": 矢印キーは 1 時間ずつ、小数（0.25 など）も入力できる。step="1" だと小数の値で属性フォーム全体を送れなくなる -->
			<div class="prop-row">
				<label for="issue-estimated-hours">
					<Hourglass style="--c: var(--c-violet)" />{fieldLabel('estimatedHours')}
				</label>
				<div class="hours-field">
					<input
						class="input"
						id="issue-estimated-hours"
						{...save.fields.estimatedHours.as('text', shown.estimatedHours)}
						type="number"
						inputmode="decimal"
						min="0"
						max="9999.99"
						step="any"
						disabled={!perms.edit}
					/>
					<span>{m.issue_hours_unit()}</span>
				</div>
			</div>
			<div class="prop-row">
				<label for="issue-actual-hours">
					<Timer style="--c: var(--c-blue)" />{fieldLabel('actualHours')}
				</label>
				<div class="hours-field">
					<input
						class="input"
						id="issue-actual-hours"
						{...save.fields.actualHours.as('text', shown.actualHours)}
						type="number"
						inputmode="decimal"
						min="0"
						max="9999.99"
						step="any"
						disabled={!perms.edit}
					/>
					<span>{m.issue_hours_unit()}</span>
				</div>
			</div>
			<!-- 保存のたびに作り直す（チェックなどの入力の状態を、保存した値に合わせる） -->
			{#key `${issueKey}-${saves}`}
				<div class="contents" {@attach isolateEvents}>
					<CustomFieldInputs
						defs={detail.customFields}
						typeId={selectedTypeId}
						values={customValues}
						disabled={!perms.edit}
					/>
				</div>
			{/key}
		</div>
		{#if canSave}
			<!-- タイトル・本文の編集中なら、それも一緒に保存する（入力欄は form 属性でこのフォームに紐づく） -->
			<button type="submit" class="btn btn-primary" {...submitShortcut(m.issue_save())}>
				{m.issue_save()}
			</button>
		{:else}
			<p class="hint">{m.issue_fields_readonly()}</p>
		{/if}
	</form>
{/snippet}

<section class={['detail', { sheet: variant === 'sheet' }]}>
	<div class="grid min-w-0 grid-cols-1 gap-6">
		{#if issue.deletedAt}
			<div role="status" class="alert">
				<Trash2 />
				<div>
					{m.issue_deleted_notice({
						name: issue.deletedByName ?? '—',
						date: formatDateTime(issue.deletedAt)
					})}
				</div>
			</div>
		{/if}
		<header class="grid gap-2">
			{#if issue.parent}
				<a href={issueHref(issue.parent.number)} class="parent-link">
					<CornerLeftUp size={14} class="shrink-0" />
					<span class="mono shrink-0">{projectKey}-{issue.parent.number}</span>
					<span class="truncate">{issue.parent.title}</span>
				</a>
			{/if}
			<div class="flex flex-wrap items-center gap-2">
				<span class="mono text-[0.8125rem] text-muted-foreground">{projectKey}-{issue.number}</span>
				{#if savedType}<IssueTypeTag name={savedType.name} color={savedType.color} />{/if}
				<StatusPill status={issue.status} {statuses} />
				<PriorityPill priority={issue.priority} />
				{#if newIssue}
					<!-- 1 列の画面では属性の列が下へ回るので、ここに出す（2 列では属性の列の上） -->
					<a href={newIssue} class="btn btn-primary new-issue-narrow ml-auto">
						<Plus />{m.issue_new()}
					</a>
				{/if}
			</div>
			<!-- 編集中は、見出しの位置にタイトル・本文の入力欄を出す（下の section） -->
			<div class="flex items-start gap-2" hidden={editing}>
				<h1 class="page-title" style="font-size: 1.375rem; text-wrap: pretty">{issue.title}</h1>
				{#if perms.edit && !issue.deletedAt}
					<button
						type="button"
						class="btn btn-outline btn-sm mt-0.5 shrink-0"
						bind:this={editButton}
						onclick={startEdit}
					>
						<Pencil />{m.issue_edit()}
					</button>
				{/if}
				{#if !issue.deletedAt}
					<button
						type="button"
						class="btn btn-outline btn-sm mt-0.5 shrink-0"
						aria-pressed={watching}
						title={watching ? m.issue_unwatch_hint() : m.issue_watch_hint()}
						disabled={!perms.watch || watchBusy}
						onclick={toggleWatch}
					>
						<Eye />{watching ? m.issue_watching() : m.issue_watch()}
					</button>
				{/if}
				<button
					type="button"
					class="btn btn-outline btn-sm mt-0.5 shrink-0"
					title={m.issue_copy_key_hint()}
					onclick={copyIssueKey}
				>
					<Copy />{m.issue_copy_key()}
				</button>
			</div>
			<p class="m-0 text-[0.8125rem] text-muted-foreground">
				{m.issue_created_by({ name: issue.reporterName, date: formatDateTime(issue.createdAt) })}
			</p>
		</header>

		{#if editing && editStart}
			<!-- title/description は属性フォーム(id=attrFormId)に form 属性で紐づける。
			     下の「保存」も属性の「保存」も同じフォームを送り、変えた項目をまとめて 1 回で保存する -->
			<section
				class="card"
				aria-label={m.issue_edit_region()}
				bind:this={editRegion}
				oninput={onEditInput}
				{@attach submitOnShortcut(
					() => document.getElementById(attrFormId) as HTMLFormElement | null
				)}
			>
				<div class="field">
					<label class="label" for="issue-title">{fieldLabel('title')}</label>
					<input
						class="input"
						id="issue-title"
						{...save.fields.title.as('text', editStart.title)}
						form={attrFormId}
						required
						maxlength={200}
					/>
				</div>
				<div class="field">
					<label class="label" for="issue-description">{fieldLabel('description')}</label>
					<MarkdownEditor
						id="issue-description"
						{...save.fields.description.as('text', editStart.body)}
						form={attrFormId}
						rows={10}
						label={fieldLabel('description')}
						projectKey={ref.key}
						{mentionCandidates}
					/>
				</div>
				<div class="flex justify-end gap-2">
					<button type="button" class="btn btn-outline" onclick={cancelEdit}>
						{m.issue_cancel()}
					</button>
					<button
						type="submit"
						class="btn btn-primary"
						form={attrFormId}
						{...submitShortcut(m.issue_save())}
					>
						{m.issue_save()}
					</button>
				</div>
				<ConfirmAction
					bind:dialog={discardDialog}
					onconfirm={async () => {
						discardEditBackup();
						await closeEdit();
					}}
					title={m.issue_discard_title()}
					confirmLabel={m.issue_discard_confirm()}
					cancelLabel={m.issue_keep_editing()}
				/>
			</section>
		{/if}

		{#if variant === 'sheet'}{@render attributes()}{/if}

		{#each save.fields.allIssues() ?? [] as i (i.message)}<FormAlert message={i.message} />{/each}

		{#if !editing && editDraft?.issue === issueKey && perms.edit && !issue.deletedAt}
			<DraftBanner
				savedAt={editDraft.draft.savedAt}
				stale={isStale(editDraft.draft, savedTitleBody())}
				onrestore={restoreEdit}
				ondiscard={() => {
					discardEditBackup();
					editButton?.focus();
				}}
			/>
		{/if}

		{#if !editing}
			<div class="card body">
				{#if issue.description && descriptionHtml !== undefined}
					<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown（生の HTML は文字のまま出す）で生成した HTML -->
					<div class="markdown">{@html descriptionHtml}</div>
				{:else if issue.description && rendererFailed}
					<!-- 変換の関数を読み込めなければ、Markdown のまま出す（読めなくはしない） -->
					<p class="m-0 whitespace-pre-wrap">{issue.description}</p>
				{:else if issue.description}
					<p class="m-0 text-muted-foreground" role="status">{m.issue_loading()}</p>
				{:else}
					<p class="m-0 text-muted-foreground">{m.issue_no_description()}</p>
				{/if}
			</div>
		{/if}

		{#if !issue.parent && (detail.children.length > 0 || perms.create)}
			<section class="card children" aria-label={m.issue_subtasks()}>
				<div class="flex items-center gap-2">
					<h2 class="card-title flex items-center gap-1.5">
						<ListTree class="size-4" />
						{m.issue_subtasks()}
						{#if detail.children.length > 0}
							<span class="text-[0.8125rem] font-normal text-muted-foreground">
								{m.issue_subtasks_done({
									done: detail.children.filter((c) => c.status === DONE_STATUS).length,
									total: detail.children.length
								})}
							</span>
						{/if}
					</h2>
					{#if perms.create}
						<a
							href={`/projects/${projectKey}/issues/new?parent=${issue.number}`}
							class="btn btn-outline btn-sm ml-auto"
						>
							<Plus />{m.issue_add_subtask()}
						</a>
					{/if}
				</div>
				<!-- 子課題がないときは見出しと追加ボタンだけにする -->
				{#if detail.children.length > 0}
					<ul>
						{#each detail.children as c (c.id)}
							<li>
								<a href={issueHref(c.number)} class="child-link">
									<span class="mono shrink-0 text-[0.8125rem] text-muted-foreground">
										{projectKey}-{c.number}
									</span>
									<span class="min-w-0 truncate">{c.title}</span>
								</a>
								<span class="ml-auto flex shrink-0 items-center gap-2">
									{#if c.assignees.length > 0}
										<span class="max-w-40 truncate text-xs text-muted-foreground">
											{c.assignees.map((u) => u.name).join(m.issue_list_separator())}
										</span>
									{/if}
									<StatusPill status={c.status} {statuses} />
								</span>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		{/if}

		{#if attachments.length > 0}
			<section class="card attachments" aria-label={m.issue_attachments()}>
				<h2 class="card-title flex items-center gap-1.5">
					<Paperclip class="size-4" />
					{m.issue_attachments_count({ count: attachments.length })}
				</h2>
				<ul>
					{#each attachments as a (a.id)}
						<li>
							{#if a.isImage}
								<!-- 新しいタブで開くと、直接開くのと同じく添付の表示画面が出る -->
								<a href={a.url} target="_blank" rel="noopener">{a.filename}</a>
							{:else}
								<!-- `<a href download>` は使わない。リンクを押すのは直接開くのと同じ扱いで、静的な枠が保存されるおそれがある -->
								<button type="button" class="link-btn" onclick={() => downloadAttachment(a)}>
									{a.filename}
								</button>
							{/if}
							<span class="text-xs text-muted-foreground">
								{formatBytes(a.size)} · {a.uploaderName} · {formatDateTime(a.createdAt)}
							</span>
							{#if a.canDelete}
								<ConfirmAction
									onconfirm={() => deleteAttachment(a.id)}
									title={m.issue_attachment_delete_title()}
									description={m.issue_attachment_delete_desc({ name: a.filename })}
									confirmLabel={m.issue_attachment_delete_confirm()}
									triggerClass="icon-btn danger-hover ml-auto"
									triggerLabel={m.issue_attachment_delete_label({ name: a.filename })}
								>
									{#snippet trigger()}<Trash2 />{/snippet}
								</ConfirmAction>
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if !activityLoaded || activity.length > 0 || pendingComments.length > 0 || perms.comment}
			<section class="activity" aria-labelledby={`activity-title-${variant}`}>
				<div class="activity-head">
					<h2 class="card-title" id={`activity-title-${variant}`}>
						{m.comment_heading()}
						<span class="activity-count">({commentTotal})</span>
					</h2>
					{#if changeTotal > 0}
						<div class="view-toggle" role="group" aria-label={m.comment_view()}>
							<span class="view-toggle-label" aria-hidden="true">{m.comment_view_label()}</span>
							<button
								type="button"
								aria-pressed={!commentsOnly}
								onclick={() => setCommentsOnly(false)}
							>
								{m.comment_view_all()}
							</button>
							<button
								type="button"
								aria-pressed={commentsOnly}
								onclick={() => setCommentsOnly(true)}
							>
								{m.comment_view_comments_only()}
							</button>
						</div>
					{/if}
				</div>
				<div class="card activity-card">
					{#if !activityLoaded}
						<p class="activity-empty" role="status">
							{activityFailed ? m.comment_load_failed() : m.issue_loading()}
						</p>
					{/if}
					{#if loadingAll}
						<p class="activity-empty" role="status">
							{allQuery?.error ? m.comment_older_failed() : m.comment_older_loading()}
						</p>
					{:else if hiddenCount > 0}
						<button type="button" class="show-older" onclick={() => (expandedFor = issueKey)}>
							{m.comment_show_older({ count: hiddenCount })}
						</button>
					{/if}
					{#each visibleActivity as e (`${e.kind}-${e.id}`)}
						{#if e.kind === 'change'}
							{const h = $derived(e.h)}
							<article class="entry change" id={`change-${h.id}`}>
								<span class="avatar" style:--c={colorFor(h.actorName)}>{h.actorName[0]}</span>
								<div class="entry-main">
									<div class="entry-head">
										<div class="entry-meta">
											<span class="entry-author">{h.actorName}</span>
											<span class="entry-time">{formatDateTime(h.createdAt)}</span>
										</div>
									</div>
									{@render changeList(h.id, h.createdAt, h.changes, h.hasDescriptionDiff)}
								</div>
							</article>
						{:else}
							{const c = $derived(e.c)}
							<article class="entry comment" id={`comment-${c.id}`}>
								<span class="avatar" style:--c={colorFor(c.authorName)}>{c.authorName[0]}</span>
								<div class="entry-main">
									<div class="entry-head">
										<div class="entry-meta">
											<span class="entry-author">{c.authorName}</span>
											<span class="entry-time">{formatDateTime(c.createdAt)}</span>
										</div>
										<div class="entry-actions">
											{#if perms.comment}
												<ReactionPicker
													align="end"
													selected={c.reactions
														.filter((g) => g.users.some((u) => u.id === me?.id))
														.map((g) => g.emoji)}
													onpick={(emoji) => react(c.id, emoji)}
												/>
												<button
													type="button"
													class="icon-btn"
													aria-label={m.comment_quote()}
													title={m.comment_quote()}
													onclick={() => quote(c.body)}
												>
													<TextQuote />
												</button>
											{/if}
											{#if c.canModify}
												<button
													type="button"
													class="icon-btn"
													aria-label={m.comment_edit()}
													title={m.comment_edit()}
													aria-expanded={editingComment === c.id}
													onclick={() => (editingComment = editingComment === c.id ? null : c.id)}
												>
													<Pencil />
												</button>
												<ConfirmAction
													onconfirm={() => deleteComment(c.id)}
													title={m.comment_delete_title()}
													description={m.comment_delete_desc()}
													confirmLabel={m.comment_delete_confirm()}
													triggerClass="icon-btn danger-hover"
													triggerLabel={m.comment_delete()}
												>
													{#snippet trigger()}<Trash2 />{/snippet}
												</ConfirmAction>
											{/if}
											<CommentMenu url={`${page.url.origin}${issueHref(number)}#comment-${c.id}`} />
										</div>
									</div>
									{#if editingComment === c.id}
										{const edit = $derived(updateComment.for(c.id))}
										<form
											class="grid gap-2"
											{@attach submitOnShortcut()}
											{...edit.enhance(async ({ submit }) => {
												try {
													if (await submit().updates(...activityUpdates())) editingComment = null;
												} catch {
													failed();
												}
											})}
										>
											{#each edit.fields.allIssues() ?? [] as i (i.message)}<FormAlert
													message={i.message}
												/>{/each}
											<input {...edit.fields.key.as('hidden', ref.key)} />
											<input {...edit.fields.number.as('hidden', ref.number)} />
											<input {...edit.fields.commentId.as('hidden', c.id)} />
											<MarkdownEditor
												{...edit.fields.body.as('text', c.body)}
												rows={4}
												required
												aria-label={m.comment_edit()}
												label={m.comment_edit()}
												projectKey={ref.key}
												{mentionCandidates}
											/>
											<div class="flex justify-end gap-2">
												<button
													type="button"
													class="btn btn-outline btn-sm"
													onclick={() => (editingComment = null)}
												>
													{m.issue_cancel()}
												</button>
												<button
													type="submit"
													class="btn btn-primary btn-sm"
													{...submitShortcut(m.comment_update())}
												>
													{m.comment_update()}
												</button>
											</div>
										</form>
									{:else}
										{#if c.changes?.length}
											<!-- 下の欄で一緒に登録した属性の変更（本文の変更は入らない） -->
											{@render changeList(c.id, c.createdAt, c.changes, false)}
										{/if}
										<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown（生の HTML は文字のまま出す）で生成した HTML -->
										<div class="markdown">{@html commentHtml(c.body)}</div>
									{/if}
									<CommentReactions
										id={`comment-${c.id}`}
										reactions={c.reactions}
										meId={me?.id}
										canReact={perms.comment}
										ontoggle={(emoji) => react(c.id, emoji)}
									/>
								</div>
							</article>
						{/if}
					{/each}
					{#each pendingComments as c (c.id)}
						<article class="entry comment pending" aria-busy="true">
							<span class="avatar" style:--c={colorFor(me?.name ?? '')}>{me?.name[0]}</span>
							<div class="entry-main">
								<div class="entry-head">
									<div class="entry-meta">
										<span class="entry-author">{me?.name}</span>
										<span class="entry-time">{m.comment_sending()}</span>
									</div>
								</div>
								<p class="pending-body">{c.body}</p>
							</div>
						</article>
					{/each}
					{#if activityLoaded && shownActivity.length === 0 && pendingComments.length === 0}
						<!-- コメントのない課題、「コメントのみ表示」で編集履歴だけの課題を見たとき -->
						<p class="activity-empty">{m.comment_none()}</p>
					{/if}
				</div>
			</section>
		{/if}

		{#if perms.comment}
			<!-- 下に固定したコメント欄。フォーカスが入ると広がり、コメントと属性の変更を 1 回の「登録」で送る -->
			<form
				{...commentForm}
				class={['new-comment', { open: barOpen, wide: barWide }]}
				bind:clientWidth={barWidth}
				aria-label={m.comment_bar()}
				bind:this={commentFormEl}
				oninput={onCommentInput}
				onpointerup={onBarPointerUp}
				onformdata={dropUnchangedBar}
				{@attach submitOnShortcut()}
			>
				<input {...post.fields.key.as('hidden', ref.key)} />
				<input {...post.fields.number.as('hidden', ref.number)} />
				{#if commentDraft?.issue === issueKey}
					<DraftBanner
						savedAt={commentDraft.draft.savedAt}
						onrestore={restoreComment}
						ondiscard={() => {
							discardCommentBackup();
							focusCommentEditor();
						}}
					/>
				{/if}
				{#if barOpen}
					{#each post.fields.allIssues() ?? [] as i (i.message)}<FormAlert
							message={i.message}
						/>{/each}
				{/if}
				{#if barOpen && barError}<FormAlert message={barError} />{/if}
				<div class="bar-main">
					<!-- フォーカスがエディタに入ったとき・エディタを押して離したときに広げる（登録の後はフォーカスが
					     たたんだエディタに残るので、押しても focusin が起きない）。欄のほかのボタン（帯の「復元する」など）
					     では広げない（押している間に欄の形が変わると、離した位置がずれてボタンが押されない）。
					     中のエディタから上がってくるイベントを受けるだけなので presentation（キーボードでは入力で広がる） -->
					<div
						class="bar-editor min-w-0"
						role="presentation"
						onfocusin={() => !quietFocus && openBar()}
						onpointerup={openBar}
					>
						<label class="sr-only" for="new-comment">{m.comment_add()}</label>
						<!-- たたんでも同じエディタのまま（1 行の高さにするだけ）。入力・キャレット・下書きはそのまま -->
						<MarkdownEditor
							bind:this={commentEditor}
							id="new-comment"
							{...post.fields.body.as('text')}
							rows={4}
							compact={!barOpen}
							fill={barOpen && barWide}
							placeholder={m.comment_placeholder()}
							label={m.comment_add()}
							projectKey={ref.key}
							{mentionCandidates}
						/>
					</div>
					{#if barOpen}
						<!-- 右・下どちらで保存しても作り直し、課題の今の値から始める -->
						{#key `${issueKey}-${saves}`}
							<CommentBarFields
								form={post}
								{shown}
								assigneeIds={issue.assigneeIds}
								{statuses}
								assignees={detail.assignees}
								milestones={detail.milestones}
								perms={{
									changeStatus: perms.changeStatus,
									assign: perms.assign,
									edit: perms.edit
								}}
								idPrefix={`bar-${variant}`}
							/>
						{/key}
					{:else}
						<!-- たたんだ欄では、エディタの右端に置く。押すとエディタを押したときと同じく広がる -->
						<button type="button" class="bar-hint" onclick={openBarFromOutsideEditor}>
							<SquarePen />{m.comment_change_fields()}
						</button>
					{/if}
				</div>
				{#if barOpen}
					<div class="flex items-center justify-end gap-2">
						<button
							type="button"
							class="btn btn-outline"
							onclick={() => {
								closeBar();
								focusCollapsedEditor();
							}}
						>
							{m.comment_close()}
						</button>
						<button
							type="submit"
							class="btn btn-primary"
							disabled={post.pending > 0}
							{...submitShortcut(m.comment_submit())}
						>
							{m.comment_submit()}
						</button>
					</div>
				{/if}
			</form>
		{/if}
	</div>

	{#if variant === 'page'}
		<aside class="side">
			{#if newIssue}
				<a href={newIssue} class="btn btn-primary new-issue-wide"><Plus />{m.issue_new()}</a>
			{/if}
			{@render attributes()}
			{#if perms.delete}
				<ConfirmAction
					action="?/delete"
					title={m.issue_delete_title()}
					description={m.issue_delete_desc()}
					confirmLabel={m.issue_delete_confirm()}
					triggerClass="btn btn-danger w-full"
				>
					{#snippet trigger()}<Trash2 />{m.issue_delete()}{/snippet}
				</ConfirmAction>
			{/if}
		</aside>
	{/if}
</section>

<style>
	.detail {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 24px;
		align-items: start;
	}
	.side {
		display: grid;
		gap: 16px;
	}
	/* 「新規課題」は、2 列では属性の列の上の右端（一覧の見出しのボタンと同じ、ページの右上）、1 列では課題キーの行の右端 */
	.new-issue-wide {
		display: none;
		justify-self: end;
	}
	@media (min-width: 1100px) {
		.new-issue-wide {
			display: inline-flex;
		}
		.new-issue-narrow {
			display: none;
		}
	}
	@media (min-width: 1100px) {
		.detail:not(.sheet) {
			grid-template-columns: minmax(0, 1fr) 18.75rem;
			column-gap: 40px;
		}
		.side {
			position: sticky;
			top: 80px;
		}
	}
	/* 大きい画面では本文と属性の間を広げ、画面幅を使い切る（+layout の .container も広がる） */
	@media (min-width: 1400px) {
		.detail:not(.sheet) {
			grid-template-columns: minmax(0, 1fr) 21.25rem;
			column-gap: 64px;
		}
	}
	.body {
		padding: 20px 24px;
	}
	@media (min-width: 560px) {
		.sheet .prop-list {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			column-gap: 20px;
		}
	}
	/* コメント欄: 見出しの下に 1 枚のカードを置き、コメントと編集履歴を区切り線で並べる */
	.activity {
		display: grid;
		gap: 12px;
	}
	.activity-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
	}
	.activity-count {
		font-size: 0.875rem;
		font-weight: 400;
		color: var(--muted-foreground);
	}
	.view-toggle {
		display: flex;
		align-items: center;
		gap: 4px;
		margin-left: auto;
		font-size: 0.8125rem;
	}
	.view-toggle-label {
		margin-right: 4px;
		color: var(--muted-foreground);
	}
	.view-toggle button {
		height: 28px;
		padding: 0 12px;
		border: none;
		border-radius: 999px;
		background: transparent;
		color: var(--muted-foreground);
		font: inherit;
		cursor: pointer;
	}
	.view-toggle button:hover {
		background: var(--accent);
		color: var(--foreground);
	}
	.view-toggle button[aria-pressed='true'] {
		background: var(--primary);
		color: var(--primary-foreground);
		font-weight: 700;
	}
	.activity-card {
		--inner-radius: calc(var(--radius-md) - 1px);
		gap: 0;
		padding: 0;
	}
	.activity-card > * + * {
		border-top: 1px solid var(--border);
	}
	/* 先頭と末尾の行の背景（ハイライトやフォーム）がカードの角からはみ出ないようにする */
	.activity-card > :first-child {
		border-radius: var(--inner-radius) var(--inner-radius) 0 0;
	}
	.activity-card > :last-child {
		border-bottom-right-radius: var(--inner-radius);
		border-bottom-left-radius: var(--inner-radius);
	}
	.entry {
		scroll-margin-top: 80px;
		display: grid;
		grid-template-columns: 36px minmax(0, 1fr);
		gap: 14px;
		padding: 18px 24px;
	}
	.entry .avatar {
		--size: 36px;
	}
	.entry:target {
		background: color-mix(in oklch, var(--primary-soft) 60%, transparent);
	}
	.entry-main {
		display: grid;
		gap: 10px;
		min-width: 0;
	}
	.entry-head {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		min-height: 36px;
	}
	.entry-meta {
		display: grid;
		gap: 2px;
		min-width: 0;
		line-height: 1.35;
	}
	.entry-author {
		font-size: 0.875rem;
		font-weight: 700;
		overflow-wrap: anywhere;
	}
	.entry-time {
		font-size: 0.75rem;
		color: var(--muted-foreground);
		font-variant-numeric: tabular-nums;
	}
	.entry-actions {
		display: flex;
		align-items: center;
		margin-left: auto;
	}
	.entry :global(.danger-hover:hover) {
		color: var(--destructive);
	}
	.change-list {
		display: grid;
		gap: 4px;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: 0.8125rem;
	}
	.change-list li {
		position: relative;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 6px;
		min-width: 0;
		padding-left: 16px;
	}
	/* Backlog と同じく、変更した項目は白抜きの丸で並べる */
	.change-list li::before {
		content: '';
		position: absolute;
		top: calc(0.5lh - 4px);
		left: 1px;
		width: 8px;
		height: 8px;
		border: 1.5px solid var(--muted-foreground);
		border-radius: 50%;
		opacity: 0.6;
	}
	.change-list li.full {
		display: block;
	}
	.change-field {
		color: var(--muted-foreground);
	}
	.change-field::after {
		content: ':';
	}
	.change-arrow {
		color: var(--muted-foreground);
	}
	.change-value {
		overflow-wrap: anywhere;
	}
	.desc-diff summary {
		width: fit-content;
		cursor: pointer;
	}
	.desc-diff[open] summary {
		margin-bottom: 6px;
	}
	.comment.pending {
		opacity: 0.6;
	}
	.pending-body {
		margin: 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.show-older {
		width: 100%;
		padding: 12px 16px;
		border: none;
		background: transparent;
		color: var(--primary-ink);
		font: inherit;
		font-size: 0.8125rem;
		cursor: pointer;
	}
	.show-older:hover {
		background: var(--accent);
	}
	.activity-empty {
		margin: 0;
		padding: 18px 24px;
		font-size: 0.8125rem;
		color: var(--muted-foreground);
	}
	/* 狭い画面とシートでは左右の余白を詰める */
	@media (max-width: 559px) {
		.entry,
		.activity-empty {
			padding-right: 16px;
			padding-left: 16px;
		}
		.entry {
			gap: 12px;
		}
	}
	.sheet .entry,
	.sheet .activity-empty {
		padding-right: 16px;
		padding-left: 16px;
	}
	/* 下に固定したコメント欄。左の列（シートでは .scroll）の末尾に置き、スクロールしても画面の下に残る。
	   sticky なので、いちばん下までスクロールすれば元の位置（コメントの後）に戻り、最後のコメントを隠さない */
	.new-comment {
		position: sticky;
		bottom: 0;
		z-index: 5;
		display: grid;
		gap: 10px;
		/* 左右の余白は広げた欄と同じにする（広げてもエディタの左端と幅が変わらないように） */
		padding: 8px 16px;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--card);
		box-shadow: 0 -4px 16px rgb(0 0 0 / 0.08);
	}
	/* 広げた欄は画面の高さを超えない。欄ごとスクロールすると担当者・メンションの選択肢が欄の中で切れるので、
	   エディタの高さに上限を付け（中でスクロールする）、欄の残り（属性・ボタン・下書きの帯）と上のバーが入る高さにする */
	.new-comment.open {
		padding: 14px 16px;
	}
	.new-comment.open .bar-editor {
		--editor-max-height: max(5.1em + 20px, 100dvh - 460px);
	}
	.sheet .new-comment.open .bar-editor {
		--editor-max-height: max(5.1em + 20px, 100dvh - 520px);
	}
	.bar-main {
		display: grid;
		gap: 12px;
	}
	/* たたんだ欄は、エディタの右に「属性の変更」を並べる（幅のある欄は、下の .wide で広げた欄と同じ列にする） */
	.new-comment:not(.open) .bar-main {
		grid-template-columns: minmax(0, 1fr) auto;
	}
	/* 左に区切りの線を引き、エディタと同じ高さにする。中身は右端に寄せる
	   （幅のある欄では右の列いっぱいに広がるので、広げたときの属性・「登録」の右端と揃う） */
	.bar-hint {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 8px;
		align-self: stretch;
		padding: 0 0 0 16px;
		border: none;
		border-left: 1px solid var(--border);
		background: transparent;
		color: var(--muted-foreground);
		font-size: 0.8125rem;
		white-space: nowrap;
		cursor: pointer;
	}
	.bar-hint:hover {
		color: var(--foreground);
	}
	.bar-hint :global(svg) {
		width: 16px;
		height: 16px;
		flex-shrink: 0;
	}
	/* 幅があれば、広げた欄は左にエディタ・右に属性。たたんだ欄も同じ列にして「属性の変更」を右の列に置き、
	   広げてもエディタの幅を変えない。狭ければ、広げた欄は属性をエディタの下に並べる */
	.new-comment.wide .bar-main {
		grid-template-columns: minmax(0, 1fr) minmax(16rem, 20rem);
	}
	.new-comment.wide.open .bar-main {
		align-items: start;
	}
	/* エディタは右の属性の下端（予定時間・実績時間の欄の下）まで伸ばす（MarkdownEditor の fill）。属性は伸ばさない */
	.new-comment.wide.open .bar-editor {
		align-self: stretch;
	}
	.parent-link {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		width: fit-content;
		max-width: 100%;
		font-size: 0.8125rem;
		color: var(--muted-foreground);
	}
	.parent-link:hover {
		color: var(--foreground);
	}
	/* 子課題がないときは見出しと追加ボタンの 1 行だけになるので、上下の余白を詰める */
	.children {
		gap: 12px;
		padding: 14px 24px;
	}
	.children ul {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.children li {
		display: flex;
		align-items: center;
		gap: 12px;
		min-width: 0;
		min-height: 40px;
		border-top: 1px solid var(--border);
	}
	.child-link {
		display: flex;
		align-items: center;
		gap: 12px;
		min-width: 0;
	}
	.attachments ul {
		display: grid;
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.attachments li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
		min-width: 0;
	}
	.attachments li a,
	.attachments li .link-btn {
		overflow-wrap: anywhere;
	}
	/* ダウンロードのボタン。リンクと同じ見た目にする */
	.link-btn {
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		text-align: left;
		color: inherit;
		cursor: pointer;
	}
	.link-btn:hover {
		text-decoration: underline;
	}
</style>
