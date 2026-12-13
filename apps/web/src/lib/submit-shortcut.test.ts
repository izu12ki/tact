// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { submitOnShortcut } from './submit-shortcut';

afterEach(() => {
	document.body.innerHTML = '';
});

function setup(html: string) {
	document.body.innerHTML = html;
	const form = document.querySelector('form')!;
	const submitted = vi.fn((e: SubmitEvent) => {
		e.preventDefault();
		return (e.submitter as HTMLButtonElement | null)?.name ?? null;
	});
	form.addEventListener('submit', submitted);
	return { form, submitted };
}

const press = (el: Element, init: KeyboardEventInit) =>
	el.dispatchEvent(
		new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init })
	);

describe('submitOnShortcut', () => {
	it('⌘+Enter・Ctrl+Enter で既定のボタン（最初の送信ボタン）を押し、中の要素には届かせない', () => {
		const { form, submitted } = setup(
			'<form><textarea></textarea><button type="button">キャンセル</button><button name="a">送る</button><button name="b">別</button></form>'
		);
		const textarea = form.querySelector('textarea')!;
		const inner = vi.fn();
		textarea.addEventListener('keydown', inner);
		const off = submitOnShortcut()(form) as () => void;

		expect(press(textarea, { metaKey: true })).toBe(false); // preventDefault された
		press(textarea, { ctrlKey: true });
		expect(submitted).toHaveBeenCalledTimes(2);
		expect(submitted.mock.results.map((r) => r.value)).toEqual(['a', 'a']);
		expect(inner).not.toHaveBeenCalled();

		off();
		press(textarea, { metaKey: true });
		expect(submitted).toHaveBeenCalledTimes(2);
		expect(inner).toHaveBeenCalledTimes(1);
	});

	it('修飾キーなし・Shift/Alt 付き・変換中・押しっぱなしは送らない', () => {
		const { form, submitted } = setup('<form><textarea></textarea><button>送る</button></form>');
		const textarea = form.querySelector('textarea')!;
		submitOnShortcut()(form);
		press(textarea, {});
		press(textarea, { metaKey: true, shiftKey: true });
		press(textarea, { ctrlKey: true, altKey: true });
		press(textarea, { metaKey: true, isComposing: true });
		press(textarea, { metaKey: true, keyCode: 229 });
		press(textarea, { metaKey: true, repeat: true });
		press(textarea, { key: 'a', metaKey: true });
		expect(submitted).not.toHaveBeenCalled();
	});

	it('既定のボタンが無効か、送信ボタンが無いフォームは送らず、キーもそのまま通す', () => {
		const { form, submitted } = setup(
			'<form><textarea></textarea><button disabled>送る</button></form>'
		);
		const textarea = form.querySelector('textarea')!;
		submitOnShortcut()(form);
		press(textarea, { metaKey: true });
		expect(submitted).not.toHaveBeenCalled();

		form.querySelector('button')!.remove();
		expect(press(textarea, { metaKey: true })).toBe(true); // preventDefault されていない
		expect(submitted).not.toHaveBeenCalled();
	});

	it('form 属性で外のフォームに紐づく入力欄は、渡した関数のフォームを送る', () => {
		const { form, submitted } = setup(
			'<section><input form="f"><button form="f" name="outside">保存</button></section><form id="f"><button name="inside">保存</button></form>'
		);
		const section = document.querySelector('section')!;
		submitOnShortcut(() => form)(section);
		press(section.querySelector('input')!, { metaKey: true });
		// どちらのボタンも同じフォームを送る（ブラウザは木の順で外のボタンを、happy-dom は中のボタンを既定にする）
		expect(submitted).toHaveBeenCalledTimes(1);
	});
});
