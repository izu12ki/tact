import type { CompilerOptions } from '@inlang/paraglide-js';

/**
 * 画面の文言の翻訳（Paraglide）。messages/<言語>.json を src/lib/paraglide/ の関数に変換する。
 * vite のプラグイン（dev・build・vitest）と scripts/i18n-compile.ts（pnpm check の前）が同じ設定を使う。
 *
 * 言語は Cookie（locale。アカウントで選んだ言語）、無ければブラウザの言語（日本語・英語のどちらも無ければ英語）、
 * それも無ければ日本語。D1 は読まない（読み書きを増やさない）。
 * 画面は app.html のインラインスクリプトが決めて <html lang> に入れ、hooks.client.ts が読む（custom-lang）。
 * サーバーは hooks.server.ts が Cookie と Accept-Language から同じ決め方をする（locale.ts）。
 * Paraglide の cookie・preferredLanguage の方式は使わない。cookie の方式は最初に決めた言語を Cookie に書いてしまい、
 * ブラウザの言語を変えても、アカウントで選び直さない限り変わらなくなる。Cookie は選んだときだけ書く（locale.ts）
 */
export const PARAGLIDE_OPTIONS = {
	project: './project.inlang',
	outdir: './src/lib/paraglide',
	strategy: ['custom-lang', 'baseLocale'],
	emitGitIgnore: false,
	emitPrettierIgnore: false
} satisfies CompilerOptions;
