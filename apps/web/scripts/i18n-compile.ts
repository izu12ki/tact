// messages/<言語>.json を src/lib/paraglide/ に変換する。vite を通さない pnpm check（svelte-check）の前に使う。
// dev・build・vitest では vite のプラグインが同じ設定で変換する
import { compile } from '@inlang/paraglide-js';
import { PARAGLIDE_OPTIONS } from '../paraglide.config.ts';

await compile(PARAGLIDE_OPTIONS);
