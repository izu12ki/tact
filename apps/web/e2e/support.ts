import { execFileSync } from 'node:child_process';
import {
	test as base,
	expect,
	type BrowserContext,
	type BrowserContextOptions,
	type Locator,
	type Page,
	type Request,
	type Route
} from '@playwright/test';

// テストは並行して流れ、同じサーバーと D1 を使う。どのテストも、プロジェクト（キーと名前）と利用者（名前とメールアドレス）を
// 自分で作り、ほかのテストと同じものを使わない（管理者の一覧・チームの追加・Backlog の取り込みは、全員から名前で探す）。
// 共有するのは初期セットアップ（admin.setup.ts）で作る管理者だけ。管理者はログアウトしてもほかのテストのセッションは切れない

/** 1x1 の透明 PNG */
export const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
	'base64'
);
/** E2E でアップロードする PDF。ダウンロードしたファイルの中身がこのバイト列と同じか確かめる */
export const SPEC_PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

export const PW = 'password-1234';
/** 初期セットアップで作る管理者（名前は「管理者」） */
export const ADMIN = 'admin@example.com';
// 接続先。既定は scripts/e2e-server.sh が起動する手元の vite preview（ポートは E2E_PORT。既定 4173）。
// E2E_BASE_URL で別の環境（scripts/free-plan-check.sh の検証用 Worker）に向けられる
export const BASE_URL =
	process.env.E2E_BASE_URL ?? `http://localhost:${process.env.E2E_PORT ?? '4173'}`;
export const ORIGIN = new URL(BASE_URL).origin;
export const HOME = new RegExp(`^${ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/$`);

export async function logout(page: Page) {
	await page.getByTestId('user-menu-trigger').click();
	await page.getByRole('button', { name: 'ログアウト' }).click();
	await expect(page).toHaveURL(/\/login/);
}

export async function login(page: Page, email: string, password = PW) {
	await page.goto('/login');
	await page.getByLabel('メールアドレス').fill(email);
	await page.getByLabel('パスワード').fill(password);
	await page.getByRole('button', { name: 'ログイン' }).click();
	await expect(page).toHaveURL(HOME);
}

/**
 * E2E のサーバーが使う D1 で SQL（1 文）を流し、結果の行を返す。既定は手元のサーバー（scripts/e2e-server.sh）に送り、
 * サーバーの D1 の接続で流す（hooks.server.ts の e2eSql）。cf d1 raw --local で同じ SQLite のファイルを別のプロセスから
 * 開くと、並行して流れるほかのテストの書き込みとぶつかって SQLITE_BUSY になる。
 * E2E_D1_ARGS を指定したときは scripts/d1.ts に渡す（検証用 Worker の D1 なら --remote --mode free-check）
 */
const D1_ARGS = process.env.E2E_D1_ARGS?.split(' ');
export async function d1Local(sql: string): Promise<Record<string, unknown>[]> {
	if (D1_ARGS) {
		const out = execFileSync('node', ['scripts/d1.ts', 'sql', ...D1_ARGS, sql], {
			encoding: 'utf8'
		});
		return JSON.parse(out);
	}
	// JSON で送る（text/plain はフォームの送信として、SvelteKit が別のオリジンからの POST を拒む）
	const res = await fetch(`${BASE_URL}/__e2e/sql`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ sql })
	});
	if (!res.ok) throw new Error(`d1Local: ${res.status} ${await res.text()}`);
	return res.json();
}

/** SQL の文字列リテラル（' を重ねる） */
const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;

/** プロジェクトの number 番の課題の ID（SQL の式）。ほかのテストの課題の行を読まないよう、D1 を読むときはこれで絞る */
export const issueIdSql = (key: string, number: number) =>
	`(select i.id from issue i join project p on p.id = i.project_id where p.key = ${quote(key)} and i.number = ${number})`;

/** email の人に届いた、いちばん新しいパスワード再設定のトークン。E2E のメールは送らずログに出すだけなので、D1 から読む */
export async function latestResetToken(email: string): Promise<string> {
	const [row] = await d1Local(
		`SELECT identifier FROM verification WHERE identifier LIKE 'reset-password:%' AND value = (SELECT id FROM user WHERE email = ${quote(email)}) ORDER BY created_at DESC LIMIT 1`
	);
	return String(row.identifier).slice('reset-password:'.length);
}

/**
 * ブラウザのガベージコレクションを走らせ、FinalizationRegistry の後始末（SvelteKit の query のキャッシュから
 * 外す処理。次の tick に行う）まで待つ。GC の時刻で変わる不具合を、毎回同じ順で起こすのに使う（Chromium だけ）
 */
export async function collectGarbage(page: Page) {
	const cdp = await page.context().newCDPSession(page);
	for (let i = 0; i < 2; i++) {
		await cdp.send('HeapProfiler.collectGarbage');
		await page.evaluate(() => new Promise((r) => setTimeout(r, 50)));
	}
	await cdp.detach();
}

/**
 * url に一致する最初の通信を、release を呼ぶまで止めておく。requested は通信が出たときに解決する。
 * release は止めた通信を通し終えてから外す（途中で外すと Playwright が先に通し、continue が失敗する）
 */
export async function holdRequests(page: Page, url: RegExp) {
	let release!: () => void;
	const released = new Promise<void>((r) => (release = r));
	let passed: Promise<void> | undefined;
	const requested = page.waitForRequest(url);
	await page.route(url, (route) => (passed = released.then(() => route.continue())), { times: 1 });
	return {
		requested,
		release: async () => {
			release();
			await passed;
		}
	};
}

/**
 * 遠い回線を真似て、一致した通信を ms だけ遅らせる。戻り値で元に戻す。
 * 待たせている途中で外すと、その通信は Playwright が先に通してしまい、後の continue が
 * 「Route is already handled!」で落ちる。なので戻すときは、新しい通信は遅らせずに通し、
 * 待たせている通信を通し終えてから外す
 */
export async function slowDown(page: Page, url: string | RegExp, ms: number) {
	let delaying = true;
	const waiting = new Set<Promise<void>>();
	const handler = async (route: Route) => {
		if (!delaying) return route.continue();
		const passed = new Promise((f) => setTimeout(f, ms)).then(() => route.continue());
		waiting.add(passed);
		try {
			await passed;
		} finally {
			waiting.delete(passed);
		}
	};
	await page.route(url, handler);
	return async () => {
		delaying = false;
		await Promise.allSettled([...waiting]);
		await page.unroute(url, handler);
	};
}

/**
 * 課題詳細で未読数を取り直す通信（GET）があれば、既読コマンドより先にサーバーで件数を読ませ、
 * 応答は既読コマンドの応答より後に返す。取り直しが送られなければ、既読コマンドは少し待ってから通す。
 * 戻り値は、遅らせた応答が画面に届くまで待ってから元に戻す
 */
export async function answerUnreadCountLate(page: Page) {
	const sleep = (ms: number) => new Promise((f) => setTimeout(f, ms));
	let counted!: () => void;
	const countedFirst = new Promise<void>((f) => (counted = f));
	let read!: () => void;
	const readAnswered = new Promise<void>((f) => (read = f));
	let lateCount: Promise<void> | undefined;
	const count = async (route: Route) => {
		const from = (await route.request().headerValue('referer')) ?? '';
		if (!/\/projects\/[^/]+\/issues\/\d+/.test(from)) return route.continue();
		const response = await route.fetch();
		counted();
		lateCount = readAnswered.then(() => sleep(200)).then(() => route.fulfill({ response }));
		await lateCount;
	};
	const markRead = async (route: Route) => {
		await Promise.race([countedFirst, sleep(500)]);
		await route.fulfill({ response: await route.fetch() });
		read();
	};
	await page.route('**/getUnreadCount', count);
	await page.route('**/readIssueNotifications', markRead);
	return async () => {
		await readAnswered;
		await lateCount;
		// 届いた応答が画面に反映されるのを待つ
		await sleep(300);
		await page.unroute('**/getUnreadCount', count);
		await page.unroute('**/readIssueNotifications', markRead);
	};
}

/**
 * 課題の取得が遅くても、待っている間に画面が止まらず（ページ遷移のアニメーションで固めない）、
 * 読み込み中のバーが出ること。open で課題のページへ移る。
 * 一度開いた課題の query はキャッシュに残ることがある（いつ消えるかは GC 次第）ので、呼ぶ前に再読み込みしておく
 */
export async function expectProgressWhileIssueLoads(page: Page, open: () => Promise<void>) {
	const restore = await slowDown(
		page,
		/\/_app\/remote\/[^/]+\/get(IssueDetail|Comments|Changes|Attachments)\b/,
		1500
	);
	await open();
	// 遷移のコードを読み込む間などはアニメーションが始まっていないので、少し待ってから確かめる
	await page.waitForTimeout(400);
	await expect
		.poll(() =>
			page.evaluate(
				() => document.activeViewTransition === null && !!document.querySelector('.nav-progress')
			)
		)
		.toBe(true);
	await expect(page.locator('.nav-progress')).toHaveCount(0);
	await restore();
}

/** 招待を受けて登録する。登録するとログインした状態になる */
export async function acceptInvite(page: Page, url: string, name: string) {
	await page.goto(url);
	await page.getByLabel('名前').fill(name);
	await page.getByLabel('パスワード').fill(PW);
	await page.getByRole('button', { name: '登録する' }).click();
	await expect(page).toHaveURL(HOME);
	await expect(page.getByTestId('user-menu-trigger')).toContainText(name);
}

/** 管理者の画面でプロジェクトを作る */
export async function createProject(page: Page, key: string, name: string) {
	await page.goto('/admin/projects/new');
	await page.getByLabel('キー').fill(key);
	await page.getByLabel('プロジェクト名').fill(name);
	await page.getByRole('button', { name: '作成' }).click();
	await expect(page).toHaveURL(new RegExp(`/projects/${key}$`));
}

/** 管理者の画面（ユーザー管理）から、プロジェクト projectName に参加させて招待し、招待リンクを返す */
export async function invite(
	page: Page,
	email: string,
	role: 'viewer' | 'guest' | 'member' | 'admin',
	projectName: string
) {
	await page.goto('/admin/users');
	await page.getByLabel('メールアドレス').fill(email);
	await page.getByLabel('ロール', { exact: true }).selectOption(role);
	await page.locator('#invite-project').click();
	await page.getByRole('checkbox', { name: projectName, exact: true }).check();
	await expect(page.locator('#invite-project')).toHaveText(projectName);
	await page.getByRole('button', { name: '招待する' }).click();
	return page.getByLabel('招待リンク').inputValue();
}

/** プロジェクトの設定（開いている画面）で、label の欄のフォームの「追加」 */
export const addIn = (page: Page, label: string) =>
	page.locator('form', { has: page.getByLabel(label) }).getByRole('button', { name: '追加' });

/** プロジェクトの設定で、カテゴリーを足す */
export async function addCategories(page: Page, key: string, names: string[]) {
	await page.goto(`/projects/${key}/settings`);
	for (const name of names) {
		await page.getByLabel('カテゴリー名').fill(name);
		await addIn(page, 'カテゴリー名').click();
		await expect(page.getByRole('listitem').filter({ hasText: name })).toBeVisible();
	}
}

/** プロジェクトの設定で、マイルストーン v1.0 を足す（選択肢の表示は「v1.0（11/30 リリース）」） */
export async function addMilestone(page: Page, key: string) {
	await page.goto(`/projects/${key}/settings`);
	await page.getByLabel('マイルストーン名').fill('v1.0');
	await page.getByLabel('リリース日').fill('2026-11-30');
	await addIn(page, 'マイルストーン名').click();
	await expect(page.getByRole('listitem').filter({ hasText: 'v1.0' })).toBeVisible();
}

/**
 * 課題を起票し、課題のページが出るまで待つ。description は Markdown のソースとして入れる。
 * start・due は 'YYYY-MM-DD'。parent を指定すると子課題として起票する
 */
export async function createIssue(
	page: Page,
	key: string,
	title: string,
	opts: { description?: string; start?: string; due?: string; parent?: number } = {}
) {
	await page.goto(`/projects/${key}/issues/new${opts.parent ? `?parent=${opts.parent}` : ''}`);
	await page.getByLabel('タイトル').fill(title);
	if (opts.description) {
		const toggle = page.getByRole('button', { name: 'Markdown ソースのまま編集' });
		await expect(page.getByRole('textbox', { name: '本文' })).toHaveAttribute(
			'contenteditable',
			'true'
		);
		await toggle.click();
		await page.locator('textarea[name="description"]').fill(opts.description);
		// モードは localStorage に残るので、見たまま編集へ戻しておく
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	}
	if (opts.start) await page.getByLabel('開始日').fill(opts.start);
	if (opts.due) await page.getByLabel('期限日').fill(opts.due);
	await page.getByRole('button', { name: '起票する' }).first().click();
	await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

export async function dragTo(page: Page, source: Locator, target: Locator) {
	const s = await source.boundingBox();
	const t = await target.boundingBox();
	if (!s || !t) throw new Error('drag source or target is not visible');
	await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
	await page.mouse.down();
	await page.mouse.move(s.x + s.width / 2 + 10, s.y + s.height / 2 + 10, { steps: 5 });
	await page.mouse.move(t.x + t.width / 2, t.y + 30, { steps: 20 });
	// svelte-dnd-action はポインターの下の列を一定の間隔（200ms）で調べ、移動先の列に影（shadow）の項目を置く。
	// 影が移る前に離すと元の列に落ちる（CPU が混んだ CI で、着いて 6ms 後に離して起きた）ので、影が移ってから離す
	await expect(target.locator('[data-is-dnd-shadow-item-internal="true"]')).toBeAttached();
	await page.mouse.up();
}

/** 今日（日本時間）から offset 日後の 'YYYY-MM-DD' */
export const jstDay = (offset: number) =>
	new Date(Date.now() + offset * 86_400_000).toLocaleDateString('sv-SE', {
		timeZone: 'Asia/Tokyo'
	});

/** リモート関数（command）への POST 応答。ドラッグより先に仕掛けて保存の完了を待つ */
export const savedResponse = (page: Page) =>
	page.waitForResponse(
		(r) => r.request().method() === 'POST' && r.url().includes('/_app/remote') && r.ok()
	);

/**
 * 確かめている操作が通っても見逃しうる問題を problems に集める（最後に空であることを確かめる）。
 * 依存の更新を CI だけで自動マージするので、画面の裏で壊れたものも落とす。
 * - CSP に止められた読み込み・実行。初期化スクリプトは CSP の対象外なので、ページの securitypolicyviolation を拾える
 * - ページで捕まえられなかった例外
 * - サーバーの 5xx 応答（ブラウザからのもの。page.request などの API 呼び出しは各手順で状態を確かめている）
 */
export async function watchProblems(context: BrowserContext, problems: string[]) {
	await context.exposeBinding('reportCspViolation', (_source, v: string) =>
		problems.push(`CSP: ${v}`)
	);
	await context.addInitScript(() => {
		const w = window as unknown as { reportCspViolation: (v: string) => void };
		document.addEventListener('securitypolicyviolation', (e) => {
			w.reportCspViolation(`${e.effectiveDirective} ${e.blockedURI} (${e.documentURI})`);
		});
	});
	const watchPage = (p: Page) =>
		p.on('pageerror', (e) => problems.push(`例外: ${e.message} (${p.url()})`));
	context.pages().forEach(watchPage);
	context.on('page', watchPage);
	context.on('response', (r) => {
		if (r.status() >= 500) problems.push(`${r.status()}: ${r.request().method()} ${r.url()}`);
	});
}

/** 要素の中央を掴んで dx だけ横に動かす */
export async function dragBy(page: Page, target: Locator, dx: number) {
	const b = await target.boundingBox();
	if (!b) throw new Error('drag target is not visible');
	await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
	await page.mouse.down();
	await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2, { steps: 8 });
	await page.mouse.up();
}

/** 課題の詳細を開くときに取りにいきうる query */
const ISSUE_QUERIES = [
	'getAttachments',
	'getComments',
	'getCustomEmojis',
	'getIssueCore',
	'getIssueDetail'
];

/**
 * 課題の詳細を開く操作で取りにいく query が expected だけであること。コメント・変更履歴・添付は詳細と同じ応答で届き、
 * カスタム絵文字の一覧はカスタム絵文字を出すときだけ取る（Workers の無料プランはリクエスト数に上限がある）。
 * ready は詳細が描かれたら出るもの
 */
export async function expectIssueQueries(
	page: Page,
	open: () => Promise<void>,
	ready: Locator,
	expected: string[]
) {
	const requested: string[] = [];
	const onRequest = (r: Request) => {
		const q = ISSUE_QUERIES.find((q) => new URL(r.url()).pathname.endsWith(`/${q}`));
		if (q) requested.push(q);
	};
	page.on('request', onRequest);
	await open();
	await expect(ready).toBeVisible();
	await expect.poll(() => requested.length).toBe(expected.length);
	// 取らないはずのものが後から出ていないかも見る
	await page.waitForTimeout(300);
	page.off('request', onRequest);
	expect(requested.sort()).toEqual(expected);
}

export const test = base.extend<{
	/** 画面の裏の問題（watchProblems）。どのテストでも page と newPage の画面を見張り、終わりに空であることを確かめる */
	problems: string[];
	/**
	 * Cookie を分けた別のブラウザで画面を開く（別の人として操作する）。problems も見張る。
	 * ブラウザの言語は page と同じ（playwright.config.ts の locale）。options で変えられる
	 */
	newPage: (options?: BrowserContextOptions) => Promise<Page>;
}>({
	problems: [
		async ({ page }, use) => {
			const problems: string[] = [];
			await watchProblems(page.context(), problems);
			await use(problems);
			expect(problems).toEqual([]);
		},
		{ auto: true }
	],
	newPage: async ({ browser, baseURL, locale, problems }, use) => {
		const contexts: BrowserContext[] = [];
		await use(async (options = {}) => {
			const context = await browser.newContext({ baseURL, locale, ...options });
			contexts.push(context);
			await watchProblems(context, problems);
			return context.newPage();
		});
		for (const c of contexts) await c.close();
	}
});

export { expect };
