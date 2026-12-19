import { m } from '#lib/paraglide/messages.js';

/** プロジェクトキーの最大文字数 */
export const PROJECT_KEY_MAX = 25;
/** プロジェクトキーの正規表現（アンカーなし。正規表現に埋め込んで使う） */
export const PROJECT_KEY_PATTERN = '[A-Z][A-Z0-9_]{1,24}';
/** 入力欄の pattern（大文字化はサーバーで行う） */
export const PROJECT_KEY_INPUT_PATTERN = '[A-Za-z][A-Za-z0-9_]*';
/** キーの規則（表示言語）。画面とサーバーのエラーメッセージの両方で使う */
export const projectKeyRule = (): string => m.admin_project_key_rule();
