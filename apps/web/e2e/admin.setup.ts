import { readFile } from 'node:fs/promises';
import { inlineScriptHashes } from '#lib/csp-hash.ts';
import { ADMIN, d1Local, expect, PW, test } from './support';

// 空の D1 の初期セットアップで管理者を作る。ほかのテスト（*.spec.ts）はこれが済んでから並行して流れる
test('初期セットアップで管理者を作る', async ({ page }) => {
	// 添付画像・カスタム絵文字・エディタなどの読み込みが CSP で止められず、例外や 5xx も出ないこと（終わりに確かめる）
	// 画面を直接開くと、Worker ではなく静的な枠が返る。枠のヘッダー（_headers）: ほかのサイトのフレームには埋め込ませず、
	// 種類の推測をさせず、ブラウザに保存させない（ログアウトの後の「戻る」で枠を取り直させる）。
	// CSP が frame-ancestors だけなので、Worker が描いた画面（SvelteKit の CSP が付く）ではない
	const loginRes = await page.goto('/login');
	expect(loginRes?.headers()['content-security-policy']).toBe("frame-ancestors 'none'");
	expect(loginRes?.headers()['x-content-type-options']).toBe('nosniff');
	expect(loginRes?.headers()['cache-control']).toBe('no-store');
	// 枠の <meta> の CSP: スクリプトは自サイトと、ハッシュで許したインラインのもの（SvelteKit の起動スクリプトと
	// app.html のテーマ・文字の大きさのスクリプト）だけ。'unsafe-inline' では許さない
	const metaCsp = await page
		.locator('meta[http-equiv="content-security-policy"]')
		.getAttribute('content');
	const scriptSrc = metaCsp?.split(';').find((d) => d.trim().startsWith('script-src '));
	expect(scriptSrc).toContain("script-src 'self'");
	expect(scriptSrc).toContain("'sha256-");
	expect(scriptSrc).not.toContain("'unsafe-inline'");
	for (const hash of inlineScriptHashes(
		await readFile(new URL('../src/app.html', import.meta.url), 'utf8')
	)) {
		expect(scriptSrc).toContain(hash);
	}
	// 画面のアイコンは枠の HTML に最初から書いてあり、静的配信から返る。JS が描いてから足すと、ブラウザはその前に
	// /favicon.ico を取りにいき、Worker に届く（ログインしていなければ、ログイン画面への転送と転送先の画面の 2 回）。
	// ブラウザのアイコンの読み込みは page.on('request') に出ない（headless では読み込みもしない）ので、枠の HTML と
	// アイコンの応答で確かめる。ログインしていなくても転送されない（Worker を通らない）こと
	expect(await loginRes?.text()).toContain('<link rel="icon" href="/favicon.svg"');
	const icon = await page.request.get('/favicon.svg', { maxRedirects: 0 });
	expect(icon.status()).toBe(200);
	expect(icon.headers()['content-type']).toContain('image/svg+xml');
	// Worker が画面の URL に答えたとき（Sec-Fetch-Mode を送らない読み込み。page.request もそう）は、SvelteKit の
	// CSP のヘッダーが付き、フレームへの埋め込みもそこで断る
	expect((await page.request.get('/login')).headers()['content-security-policy']).toContain(
		"frame-ancestors 'none'"
	);
	// 読み込み中の表示（app.html）は、画面を描いたら消える
	await expect(page).toHaveURL(/\/setup/);
	await expect(page.locator('#boot-progress')).toHaveCount(0);
	await page.getByLabel('名前').fill('管理者');
	await page.getByLabel('メールアドレス').fill(ADMIN);
	await page.getByLabel('パスワード').fill(PW);
	await page.getByRole('button', { name: 'セットアップを完了' }).click();
	await expect(page.getByRole('heading', { name: 'プロジェクト' })).toBeVisible();

	// 初期セットアップと招待の受け入れは、同じ IP から 15 分に 10 回まで（SIGNUP_LIMIT）。テストごとに利用者を作り、
	// どれも同じ IP から登録するので、いま記録された E2E の IP の回数を大きく戻し、窓の始まりを先にして数え直させない
	const [limit] = await d1Local(
		`UPDATE rate_limit SET count = -1000000, last_request = ${Date.now() + 86_400_000} WHERE key LIKE 'app:signup:%' RETURNING key`
	);
	expect(limit?.key).toMatch(/^app:signup:/);
});
