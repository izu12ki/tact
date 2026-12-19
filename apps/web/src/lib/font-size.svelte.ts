import { m } from '#lib/paraglide/messages.js';

/** label は表示言語に合わせて描くときに呼ぶ */
export const FONT_SIZES = [
	{ value: 'normal', label: m.account_font_size_normal },
	{ value: 'large', label: m.account_font_size_large },
	{ value: 'xlarge', label: m.account_font_size_xlarge }
] as const;

export type FontSize = (typeof FONT_SIZES)[number]['value'];

/** app.html のインラインスクリプトが描画前に data-font-size を設定済み（標準のときは属性なし） */
class FontSizeState {
	current = $state<FontSize>('normal');

	init() {
		const v = document.documentElement.dataset.fontSize;
		this.current = v === 'large' || v === 'xlarge' ? v : 'normal';
	}

	set(size: FontSize) {
		this.current = size;
		if (size === 'normal') delete document.documentElement.dataset.fontSize;
		else document.documentElement.dataset.fontSize = size;
		try {
			if (size === 'normal') localStorage.removeItem('font-size');
			else localStorage.setItem('font-size', size);
		} catch {
			// 保存できなくても表示の切り替えは有効
		}
	}
}

export const fontSize = new FontSizeState();
