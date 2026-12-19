// ⌘+Enter（Mac）・Ctrl+Enter（Windows など）でフォームを送る。コメント・起票・課題の編集で使う
import type { Attachment } from 'svelte/attachments';
import { m } from '#lib/paraglide/messages.js';

const isMac = () =>
	typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform);

/**
 * 送信ボタンに付ける title（「コメントする（⌘+Enter）」）と aria-keyshortcuts。
 * サーバーの描画では Ctrl で、ブラウザで読み込むと Mac なら ⌘ に変わる
 */
export const submitShortcut = (label: string) => {
	const mac = isMac();
	return {
		title: m.editor_shortcut_title({ label, key: mac ? '⌘' : 'Ctrl' }),
		'aria-keyshortcuts': mac ? 'Meta+Enter' : 'Control+Enter'
	};
};

/** ⌘+Enter か Ctrl+Enter か。日本語入力の変換確定の Enter と、押しっぱなしの繰り返しは除く */
export function isSubmitShortcut(e: KeyboardEvent): boolean {
	return (
		e.key === 'Enter' &&
		(e.metaKey || e.ctrlKey) &&
		!e.altKey &&
		!e.shiftKey &&
		!e.repeat &&
		!e.isComposing &&
		e.keyCode !== 229
	);
}

/** フォームの既定のボタン（最初の送信ボタン。form 属性で外から紐づくものも含む） */
function defaultButton(form: HTMLFormElement): HTMLButtonElement | HTMLInputElement | null {
	for (const el of form.elements) {
		if ((el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.type === 'submit')
			return el;
	}
	return null;
}

/**
 * 要素の中で ⌘+Enter / Ctrl+Enter を押したら、フォームの既定のボタンを押す（無効なら何もしない。
 * 送信ボタンが無いフォームも送らない）。キャプチャで受け、エディタ（Lexical）が改行を入れる前に止める。
 * form を省くと、付けた要素（か、それを囲むフォーム）を送る。入力欄が form 属性で別の場所のフォームに
 * 紐づいているときは、そのフォームを返す関数を渡す
 */
export function submitOnShortcut(form?: () => HTMLFormElement | null): Attachment<HTMLElement> {
	return (node) => {
		const onkeydown = (e: KeyboardEvent) => {
			if (!isSubmitShortcut(e)) return;
			const target = form ? form() : node instanceof HTMLFormElement ? node : node.closest('form');
			const button = target && defaultButton(target);
			if (!button) return;
			e.preventDefault();
			e.stopPropagation();
			button.click();
		};
		node.addEventListener('keydown', onkeydown, true);
		return () => node.removeEventListener('keydown', onkeydown, true);
	};
}
