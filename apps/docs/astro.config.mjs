// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

export default defineConfig({
	site: 'https://tact-docs.hirano-i.workers.dev',
	integrations: [
		starlight({
			title: 'Tact',
			description: '受託開発会社と顧客が課題を共有するセルフホスト型のプロジェクト管理ツール',
			logo: { src: './src/assets/logo.svg' },
			lastUpdated: true,
			customCss: ['./src/styles/custom.css'],
			defaultLocale: 'root',
			locales: { root: { label: '日本語', lang: 'ja' } },
			sidebar: [
				{
					label: 'はじめに',
					items: [
						{ label: 'デモ', slug: 'guides/demo' },
						{ label: '必要なもの', slug: 'guides/requirements' },
						{ label: 'Workers のプランとサーバー費用', slug: 'guides/workers-plan' },
						{ label: 'デプロイ手順', slug: 'guides/deploy' },
						{ label: 'アップデート', slug: 'guides/update' }
					]
				},
				{
					label: 'ガイド',
					items: [
						{ label: 'メール送信の設定', slug: 'guides/mail' },
						{ label: 'Slack 連携', slug: 'guides/slack' },
						{ label: 'Webhook', slug: 'guides/webhook' },
						{ label: 'タイムライン', slug: 'guides/timeline' },
						{ label: 'Backlog からの移行', slug: 'guides/backlog-import' }
					]
				},
				{
					label: 'リファレンス',
					items: [
						{ label: '権限', slug: 'reference/permissions' },
						{ label: '環境変数', slug: 'reference/env' },
						{ label: 'CPU 時間と D1 の読み取り', slug: 'reference/cpu-and-d1' },
						{ label: '利用人数と費用の見積もり', slug: 'reference/capacity-estimate' }
					]
				},
				{
					label: '開発に参加する',
					items: [
						{ label: 'ローカル開発', slug: 'contributing/local-dev' }
					]
				}
			]
		})
	]
});
