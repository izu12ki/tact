import { defineConfig } from '@playwright/test';

// 手元のサーバーのポート。別の worktree の E2E と同時に流すときは E2E_PORT で変える（scripts/e2e-server.sh も読む）
const port = process.env.E2E_PORT ?? '4173';
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${port}`;

export default defineConfig({
	testDir: 'e2e',
	// 初期セットアップ（admin.setup.ts）の後、テストは 1 本ずつばらばらに worker へ配る。どのテストも自分のデータを作る（e2e/support.ts）
	fullyParallel: true,
	workers: 3,
	projects: [
		{ name: 'setup', testMatch: /\.setup\.ts$/ },
		{ name: 'e2e', testMatch: /\.spec\.ts$/, dependencies: ['setup'] }
	],
	// 止まったときに気づくための上限。いちばん長いテストは手元で 20 秒ほど。
	// 遠い環境（E2E_BASE_URL）では 1 回の往復が長く、画面の更新も 5 秒を超えることがある
	timeout: process.env.E2E_BASE_URL ? 600_000 : 120_000,
	expect: { timeout: process.env.E2E_BASE_URL ? 20_000 : 5_000 },
	// 画面の言語はブラウザの言語でも決まる（app.html・hooks.server.ts）。テストは日本語の画面で書くので、日本語のブラウザにする。
	// browser.newContext で作る画面には効かないので、そこでも locale を渡す（support.ts の newPage）
	use: { baseURL, locale: 'ja-JP', trace: 'retain-on-failure' },
	// E2E_BASE_URL を指定したときは、その環境（scripts/free-plan-check.sh の検証用 Worker）に向けて流し、手元のサーバーは起動しない
	webServer: process.env.E2E_BASE_URL
		? undefined
		: {
				command: 'bash scripts/e2e-server.sh',
				url: `http://localhost:${port}/login`,
				timeout: 240_000,
				reuseExistingServer: false,
				env: { CF_SEND_TELEMETRY: 'false' }
			}
});
