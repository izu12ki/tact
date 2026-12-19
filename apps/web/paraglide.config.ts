import type { CompilerOptions } from '@inlang/paraglide-js';

/**
 * 画面の文言の翻訳（Paraglide）。messages/<言語>.json を src/lib/paraglide/ の関数に変換する。
 * vite のプラグイン（dev・build・vitest）と scripts/i18n-compile.ts（pnpm check の前）が同じ設定を使う。
 *
 * 言語は Cookie（locale）で決め、無ければ日本語。D1 には保存しない（読み書きを増やさない）。
 * Cookie は src/lib/locale.ts が読み書きする（custom-cookie）。Paraglide の cookie の方式は、最初に言語を決めたときに
 * その言語を Cookie に書いてしまい、後からブラウザの言語（preferredLanguage）を足しても、それまでに開いた人には効かなくなる。
 * Cookie はリクエストにも付くので、サーバーからも読める。
 * ブラウザの言語は、英語の翻訳がすべての画面にそろってから足す（途中で英語の人に半分だけ英語の画面を出さない）
 */
export const PARAGLIDE_OPTIONS = {
	project: './project.inlang',
	outdir: './src/lib/paraglide',
	strategy: ['custom-cookie', 'baseLocale'],
	emitGitIgnore: false,
	emitPrettierIgnore: false
} satisfies CompilerOptions;
