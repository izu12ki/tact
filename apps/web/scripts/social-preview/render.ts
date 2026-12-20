// GitHub のソーシャルプレビューとドキュメントサイトの og:image（apps/docs/public/og-ja.png・og-en.png）を作る。
// 本番のデモにデモ用のアカウント（閲覧者）でログインして HAISO のボードを撮り、template.html に入れて 1280×640 で撮る。
// 使い方: apps/web で `node scripts/social-preview/render.ts`。
// GitHub の画像は API で変えられないので、og-ja.png をリポジトリの Settings → General → Social preview で差し替える
import { chromium } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const demo = 'https://tact.hirano-i.workers.dev';
const template = readFileSync(new URL('template.html', import.meta.url), 'utf8');
const logo = new URL('../../static/favicon.svg', import.meta.url).href;
const out = new URL('../../../docs/public/', import.meta.url);
const work = mkdtempSync(join(tmpdir(), 'tact-social-'));

const chips = (xs: string[]) => xs.map((x) => `<span class="chip">${x}</span>`).join('');
const variants = [
	{
		lang: 'ja',
		locale: 'ja-JP',
		H1SIZE: 46,
		H1TRACK: '0.01em',
		H1: '受託開発会社と顧客が、<br>課題を共有する。',
		SUB: 'セルフホスト型のプロジェクト管理ツール。<br>オープンソース（MIT ライセンス）。',
		CHIPS: chips([
			'Backlog から CSV で移行',
			'Cloudflare Workers の無料プランで動く',
			'日本語 · English'
		])
	},
	{
		lang: 'en',
		locale: 'en-US',
		H1SIZE: 48,
		H1TRACK: '-0.02em',
		H1: 'Share issues<br>with your clients.',
		SUB: 'Self-hosted project management for<br>development agencies. Open source (MIT).',
		CHIPS: chips([
			'Migrate from Backlog via CSV',
			'Runs on Cloudflare Workers Free',
			'English · 日本語'
		])
	}
];

const browser = await chromium.launch();
for (const { lang, locale, ...text } of variants) {
	// ボードの画面（右側に斜めに置く）。完了の列は画像の外に出る
	const app = await browser.newContext({
		locale,
		viewport: { width: 1440, height: 900 },
		deviceScaleFactor: 2,
		colorScheme: 'light'
	});
	const page = await app.newPage();
	await page.goto(`${demo}/login`);
	await page.locator('input[type=email]').fill('demo@example.com');
	await page.locator('input[type=password]').fill('pm-demo-2026');
	await page.locator('button[type=submit]').click();
	await page.waitForURL(`${demo}/`);
	await page.goto(`${demo}/projects/HAISO/board`);
	await page.waitForLoadState('networkidle');
	await page.waitForTimeout(1500);
	const shot = join(work, `board-${lang}.png`);
	await page.screenshot({ path: shot });
	await app.close();

	let html = template
		.replaceAll('__LANG__', lang)
		.replaceAll('__LOGO__', logo)
		.replaceAll('__SHOT__', pathToFileURL(shot).href);
	for (const [key, value] of Object.entries(text))
		html = html.replaceAll(`__${key}__`, String(value));
	const file = join(work, `preview-${lang}.html`);
	writeFileSync(file, html);

	const card = await browser.newPage({ viewport: { width: 1280, height: 640 } });
	await card.goto(pathToFileURL(file).href);
	await card.waitForLoadState('networkidle');
	await card.evaluate(() => document.fonts.ready);
	await card.screenshot({ path: new URL(`og-${lang}.png`, out).pathname });
	await card.close();
}
await browser.close();
