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
			routeMiddleware: './src/routeData.ts',
			defaultLocale: 'root',
			locales: {
				root: { label: '日本語', lang: 'ja' },
				en: { label: 'English', lang: 'en' }
			},
			sidebar: [
				{
					label: 'はじめに', translations: { en: 'Getting started' },
					items: [
						{ label: 'デモ', translations: { en: 'Demo' }, slug: 'guides/demo' },
						{ label: '必要なもの', translations: { en: 'Requirements' }, slug: 'guides/requirements' },
						{ label: 'Workers のプランとサーバー費用', translations: { en: 'Workers plans and server costs' }, slug: 'guides/workers-plan' },
						{ label: 'デプロイ手順', translations: { en: 'Deploy' }, slug: 'guides/deploy' },
						{ label: 'アップデート', translations: { en: 'Update' }, slug: 'guides/update' }
					]
				},
				{
					label: 'ガイド', translations: { en: 'Guides' },
					items: [
						{ label: 'メール送信の設定', translations: { en: 'Email setup' }, slug: 'guides/mail' },
						{ label: 'Slack 連携', translations: { en: 'Slack integration' }, slug: 'guides/slack' },
						{ label: 'Webhook', translations: { en: 'Webhooks' }, slug: 'guides/webhook' },
						{ label: 'タイムライン', translations: { en: 'Timeline' }, slug: 'guides/timeline' },
						{ label: 'Backlog からの移行', translations: { en: 'Migrate from Backlog' }, slug: 'guides/backlog-import' }
					]
				},
				{
					label: 'リファレンス', translations: { en: 'Reference' },
					items: [
						{ label: '権限', translations: { en: 'Permissions' }, slug: 'reference/permissions' },
						{ label: '環境変数', translations: { en: 'Environment variables' }, slug: 'reference/env' },
						{ label: 'CPU 時間と D1 の読み取り', translations: { en: 'CPU time and D1 reads' }, slug: 'reference/cpu-and-d1' },
						{ label: '利用人数と費用の見積もり', translations: { en: 'Capacity and cost estimates' }, slug: 'reference/capacity-estimate' }
					]
				},
				{
					label: '開発に参加する', translations: { en: 'Contributing' },
					items: [
						{ label: 'ローカル開発', translations: { en: 'Local development' }, slug: 'contributing/local-dev' }
					]
				}
			]
		})
	]
});
