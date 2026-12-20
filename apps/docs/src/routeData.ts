import { defineRouteMiddleware } from '@astrojs/starlight/route-data';

// リンクを SNS などで共有したときに出る画像。ページの言語に合わせる（作り方は apps/web/scripts/social-preview/render.ts）
export const onRequest = defineRouteMiddleware((context) => {
	const { head, lang } = context.locals.starlightRoute;
	const en = lang === 'en';
	const image = new URL(en ? '/og-en.png' : '/og-ja.png', context.site ?? context.url);
	const alt = en
		? 'Tact: share issues with your clients. Self-hosted project management for development agencies.'
		: 'Tact: 受託開発会社と顧客が、課題を共有する。セルフホスト型のプロジェクト管理ツール。';
	head.push(
		{ tag: 'meta', attrs: { property: 'og:image', content: image.href } },
		{ tag: 'meta', attrs: { property: 'og:image:width', content: '1280' } },
		{ tag: 'meta', attrs: { property: 'og:image:height', content: '640' } },
		{ tag: 'meta', attrs: { property: 'og:image:alt', content: alt } }
	);
});
