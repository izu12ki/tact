import { readFileSync as readFileSyncNode } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
	acceptInvite,
	addCategories,
	addIn,
	addMilestone,
	ADMIN,
	createIssue,
	createProject,
	expect,
	expectProgressWhileIssueLoads,
	HOME,
	invite,
	jstDay,
	latestResetToken,
	login,
	logout,
	ORIGIN,
	PNG,
	PW,
	slowDown,
	test
} from './support';

// 管理者の操作（プロジェクト・利用者・チーム・設定・取り込みと出力・一覧の絞り込み）とアカウント。課題を扱う画面は issues.spec.ts。
// どのテストも初期セットアップ（admin.setup.ts）の管理者から始め、使うプロジェクトと利用者を自分で作る（support.ts の冒頭）。
// テストは並行して流れるので、時間のかかるものを先に置く（空いた worker が上から順に取る）。
// CI は issues.spec.ts と admin.spec.ts を別々のジョブで流すので、2 つのファイルのかかる時間を揃える（テストを足すときは短いほうへ）

test('管理者が課題一覧・ボードを絞り込み、並べ替える', async ({ page, newPage }) => {
	// 準備: カテゴリー 2 つ・マイルストーン v1.0・メンバー（担当者の候補）を用意する。LIST-2「ログインできない」に
	// すべてと日付を入れて管理者を担当にし、進行中にする。LIST-1 は日付なし（開始日で並べると末尾）
	await login(page, ADMIN);
	await createProject(page, 'LIST', '若竹システム');
	await addCategories(page, 'LIST', ['フロントエンド', 'バックエンド']);
	await addMilestone(page, 'LIST');
	await acceptInvite(
		await newPage(),
		await invite(page, 'filter@example.com', 'member', '若竹システム'),
		'絞込 花子'
	);
	await createIssue(page, 'LIST', 'ドキュメント更新');
	await createIssue(page, 'LIST', 'ログインできない', { start: jstDay(0), due: jstDay(2) });
	await page.locator('summary', { has: page.locator('#issue-category-page-value') }).click();
	await page.getByRole('checkbox', { name: 'フロントエンド' }).check();
	await page.getByRole('checkbox', { name: 'バックエンド' }).check();
	await page.keyboard.press('Escape');
	await page.locator('summary', { has: page.locator('#issue-assignee-page-value') }).click();
	await page.getByRole('checkbox', { name: '管理者', exact: true }).check();
	await page.keyboard.press('Escape');
	await page.getByLabel('マイルストーン').selectOption({ label: 'v1.0（11/30 リリース）' });
	await page.getByLabel('ステータス').selectOption({ label: '進行中' });
	await page.getByRole('button', { name: '保存' }).click();
	await expect(page.getByText('保存しました')).toBeVisible();

	await page.goto('/projects/LIST');
	const issueRow = page.getByRole('row', { name: /ログインできない/ });
	// 付いているカテゴリーはすべて出る
	await expect(issueRow.getByText('フロントエンド')).toBeVisible();
	await expect(issueRow.getByText('バックエンド')).toBeVisible();
	await expect(issueRow.getByText('v1.0')).toBeVisible();
	// タイトルの列が狭くても、カテゴリーは消えずに列の中に収まる
	await page.setViewportSize({ width: 900, height: 720 });
	const tagBoxes = await issueRow.locator('.tag').evaluateAll((tags) =>
		tags.map((t) => {
			const tag = t.getBoundingClientRect();
			const cell = t.closest('[role="cell"]')!.getBoundingClientRect();
			return { width: tag.width, inside: tag.left >= cell.left && tag.right <= cell.right };
		})
	);
	expect(tagBoxes).toHaveLength(2);
	for (const box of tagBoxes) {
		expect(box.inside).toBe(true);
		expect(box.width).toBeGreaterThanOrEqual(24);
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.getByLabel('キーワード').fill('存在しない課題');
	await page.getByLabel('キーワード').press('Enter');
	await expect(page.getByText('条件に一致する課題はありません')).toBeVisible();
	await page.getByLabel('キーワード').fill('list-2');
	await page.getByLabel('キーワード').press('Enter');
	await expect(issueRow).toBeVisible();
	// 絞り込みの複数選択（MultiSelect）を開いて選ぶ。選ぶたびに絞り込み直す
	const filterMenu = (label: string) =>
		page.locator(`summary[aria-labelledby^="filter-${label}-"]`);
	// 2 つ目に付けたカテゴリーで絞り込んでも出る
	await filterMenu('category').click();
	await page.getByRole('checkbox', { name: 'バックエンド' }).check();
	await expect(page).toHaveURL(/category=/);
	await expect(issueRow).toBeVisible();
	await filterMenu('milestone').click();
	await page.getByRole('checkbox', { name: '未設定' }).check();
	await expect(page).toHaveURL(/milestone=none/);
	await expect(page.getByText('条件に一致する課題はありません')).toBeVisible();
	// 同じ項目の中はどれか: マイルストーンに v1.0 も足すと、また出る
	await page.getByRole('checkbox', { name: /^v1\.0/ }).check();
	await expect(page).toHaveURL(/milestone=none&milestone=/);
	await expect(issueRow).toBeVisible();

	// 一覧を開いたときは「完了以外」で絞る。「すべて」を選ぶと URL に残り、「完了以外」は外れる
	await page.goto('/projects/LIST');
	const statusChip = (name: string) => page.getByRole('checkbox', { name, exact: true });
	await expect(statusChip('完了以外')).toBeChecked();
	await page.locator('label.status-chip', { hasText: 'すべて' }).click();
	await expect(page).toHaveURL(/[?&]status=all(&|$)/);
	await expect(statusChip('すべて')).toBeChecked();
	await expect(statusChip('完了以外')).not.toBeChecked();
	// 個々のステータスは複数選べ、「すべて」は外れる
	await page.locator('label.status-chip', { hasText: '未着手' }).click();
	await expect(page).toHaveURL(/[?&]status=todo(&|$)/);
	await page.locator('label.status-chip', { hasText: '進行中' }).click();
	await expect(page).toHaveURL(/[?&]status=todo&status=in_progress(&|$)/);
	await expect(statusChip('すべて')).not.toBeChecked();
	await expect(statusChip('完了以外')).not.toBeChecked();
	await page.locator('label.status-chip', { hasText: 'すべて' }).click();
	await expect(page).toHaveURL(/[?&]status=all(&|$)/);
	// 担当者の横の「自分」で、自分が担当の課題に絞る。もう一度押すと外す
	const meButton = page.getByRole('button', { name: '自分が担当の課題だけ表示' });
	await meButton.click();
	await expect(page).toHaveURL(/[?&]assignee=[0-9a-f-]{36}(&|$)/);
	await expect(meButton).toHaveAttribute('aria-pressed', 'true');
	await meButton.click();
	await expect(page).toHaveURL((url) => !url.searchParams.has('assignee'));
	await expect(meButton).toHaveAttribute('aria-pressed', 'false');
	// 担当者は複数選べる（ログインできない の担当は管理者だけ）
	await filterMenu('assignee').click();
	await page.getByRole('checkbox', { name: '絞込 花子' }).check();
	await page.getByRole('checkbox', { name: '未割当' }).check();
	await expect(page).toHaveURL((url) => url.searchParams.getAll('assignee').length === 2);
	await expect(issueRow).toBeHidden();
	// 「自分」は選択に足す
	await meButton.click();
	await expect(page).toHaveURL((url) => url.searchParams.getAll('assignee').length === 3);
	await expect(meButton).toHaveAttribute('aria-pressed', 'true');

	// 登録者と期限日は「詳細な条件」にしまってあり、絞っている間は開いて出る
	await page.goto('/projects/LIST');
	const details = page.locator('details.filter-details');
	await expect(details).not.toHaveAttribute('open');
	await details.locator(':scope > summary').click();
	await details.getByRole('button', { name: '自分が登録した課題だけ表示' }).click();
	await expect(page).toHaveURL(/[?&]reporter=[0-9a-f-]{36}(&|$)/);
	await page.reload();
	await expect(details).toHaveAttribute('open');
	await expect(details.locator(':scope > summary')).toHaveText('詳細な条件（1）');
	await details.getByRole('button', { name: '自分が登録した課題だけ表示' }).click();
	await expect(page).toHaveURL((url) => !url.searchParams.has('reporter'));
	// 絞り込みを外しても、開いている間は閉じない
	await expect(details).toHaveAttribute('open');
	await details.getByLabel('期限日', { exact: true }).selectOption({ label: '期限切れ' });
	await expect(page).toHaveURL(/[?&]due=overdue(&|$)/);
	// 「期間を指定」は日付が空でもそのまま。日付欄が出る
	await details.getByLabel('期限日', { exact: true }).selectOption({ label: '期間を指定' });
	await expect(page).toHaveURL(/[?&]due=range(&|$)/);
	await expect(details.getByLabel('期限日', { exact: true }).locator('option:checked')).toHaveText(
		'期間を指定'
	);
	// キーボードで打つ間は、桁ごとに（日付として成り立つたびに）読み込み直さない。欄を離れるか Enter で絞り込む。
	// 日付欄の年・月・日の並びは OS の言語で変わるので、実際に打つ代わりに、ブラウザが 1 桁ごとに出す
	// keydown と change（年を 2・0・2・6 と打つ間の値）をそのまま起こす
	const typeDigits = async (label: string, values: string[]) => {
		const input = details.getByLabel(label);
		await input.focus();
		for (const value of values) {
			await input.dispatchEvent('keydown', { key: value.slice(3, 4) });
			await input.evaluate((el: HTMLInputElement, v) => {
				el.value = v;
				el.dispatchEvent(new Event('input', { bubbles: true }));
				el.dispatchEvent(new Event('change', { bubbles: true }));
			}, value);
		}
	};
	await typeDigits('期限日の開始', ['0002-01-01', '0020-01-01', '0202-01-01', '2026-01-01']);
	await page.waitForTimeout(800);
	expect(new URL(page.url()).searchParams.has('dueFrom')).toBe(false);
	// 欄を離れると絞り込む。読み込みが終わるまでに隣の欄へ移って打ち始めても、読み込みが終わったときに
	// その欄からフォーカスが外れない（外れると、打ちかけの値で絞り込んでしまう）
	const restoreList = await slowDown(page, /\/projects\/LIST\/__data\.json/, 500);
	await details.getByLabel('期限日の開始').blur();
	await typeDigits('期限日の終了', ['0002-12-31', '0020-12-31']);
	await expect(page).toHaveURL(/[?&]dueFrom=2026-01-01(&|$)/);
	await restoreList();
	await expect(details.getByLabel('期限日の終了')).toBeFocused();
	// Enter でも絞り込む
	await typeDigits('期限日の終了', ['0202-12-31', '2026-12-31']);
	await page.waitForTimeout(800);
	expect(new URL(page.url()).searchParams.get('dueTo')).toBe('');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/[?&]dueTo=2026-12-31(&|$)/);
	await expect(details.getByLabel('期限日の終了')).toBeVisible();
	// スマホの幅でも、絞り込み（日付欄まで出した状態）で横スクロールが出ない
	await page.setViewportSize({ width: 375, height: 720 });
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= document.documentElement.clientWidth
		)
	).toBe(true);
	await page.setViewportSize({ width: 1280, height: 720 });
	// 日付を入れた後に「指定なし」に戻すと、日付の絞り込みも外れる
	await details.getByLabel('期限日', { exact: true }).selectOption({ label: '指定なし' });
	await expect(page).toHaveURL(
		(url) => url.searchParams.get('due') === '' && !url.searchParams.has('dueFrom')
	);
	await expect(details.getByLabel('期限日の開始')).toBeHidden();
	await expect(details.getByLabel('期限日', { exact: true }).locator('option:checked')).toHaveText(
		'指定なし'
	);

	// 列見出しで並べ替える。開始日が空の課題は末尾。並べ替えと絞り込みは、どちらを変えても他方が残る
	await page.goto('/projects/LIST');
	const sortHeader = (name: string) => page.getByRole('columnheader', { name, exact: true });
	const sortLink = (name: string) => page.getByRole('link', { name, exact: true });
	await expect(sortHeader('キー')).toHaveAttribute('aria-sort', 'descending');
	await expect(issueRow.getByRole('cell').nth(8)).toHaveText(/^\d{4}\/\d{2}\/\d{2}$/);
	await expect(issueRow.getByRole('cell').nth(9)).toHaveText(/^\d{4}\/\d{2}\/\d{2}$/);
	await sortLink('開始日').click();
	await expect(page).toHaveURL(/\?sort=start&order=asc$/);
	await expect(sortHeader('開始日')).toHaveAttribute('aria-sort', 'ascending');
	await expect(sortHeader('キー')).toHaveAttribute('aria-sort', 'none');
	// 並べ替えても、押した見出しからフォーカスが外れない（キーボードで続けて押せる）
	await expect(sortLink('開始日')).toBeFocused();
	const startCells = await page
		.getByRole('table', { name: '課題一覧' })
		.getByRole('row')
		.evaluateAll((rows) =>
			rows.slice(1).map((r) => r.querySelectorAll('[role="cell"]')[6].textContent!.trim())
		);
	expect(startCells).toHaveLength(2);
	expect(startCells[0]).not.toBe('—');
	expect(startCells[1]).toBe('—');
	await sortLink('開始日').click();
	await expect(page).toHaveURL(/\?sort=start&order=desc$/);
	await expect(sortHeader('開始日')).toHaveAttribute('aria-sort', 'descending');
	await page.getByLabel('キーワード').fill('list-2');
	await page.getByLabel('キーワード').press('Enter');
	await expect(page).toHaveURL(
		(url) => url.searchParams.get('q') === 'list-2' && url.search.endsWith('&sort=start&order=desc')
	);
	await expect(issueRow).toBeVisible();
	await sortLink('更新日').click();
	await expect(page).toHaveURL(
		(url) =>
			url.searchParams.get('q') === 'list-2' && url.search.endsWith('&sort=updated&order=desc')
	);
	await expect(sortHeader('更新日')).toHaveAttribute('aria-sort', 'descending');
	await expect(issueRow).toBeVisible();
	// キーの降順（既定の並び）に戻すと、URL から並びが消える
	await sortLink('キー').click();
	await expect(page).toHaveURL(
		(url) => url.searchParams.get('q') === 'list-2' && !/sort=|order=/.test(url.search)
	);
	await expect(sortHeader('キー')).toHaveAttribute('aria-sort', 'descending');

	await page.goto('/projects/LIST/board');
	await page.getByLabel('マイルストーン').selectOption({ label: '未設定' });
	await expect(page).toHaveURL(/milestone=none/);
	await expect(page.getByTestId('card-2')).toBeHidden();
	await page.getByLabel('マイルストーン').selectOption({ label: 'v1.0（11/30 リリース）' });
	await expect(page.getByTestId('column-in_progress').getByTestId('card-2')).toBeVisible();
});

test('Backlog のユーザー CSV からまとめて招待し、課題 CSV を取り込む', async ({
	page,
	newPage
}) => {
	// 準備: CSV の開発 花子（Member@Example.com）は ACME と DEMO に参加している。ACME だけ先に作って参加させておく
	// （CSV のプロジェクトのうち、無いのは取り込みの前に作る DEMO・WEB_APP・LONG_PROJECT_KEY_01 と、作らない MISSING_KEY）
	await login(page, ADMIN);
	await createProject(page, 'ACME', 'ACME サイト改修');
	const memberUrl = await invite(page, 'member@example.com', 'member', 'ACME サイト改修');
	await acceptInvite(await newPage(), memberUrl, '開発 花子');

	// 1. Backlog のユーザー CSV からまとめて招待（アンダースコア入り・長いキーのプロジェクトへ）
	for (const [key, name] of [
		['DEMO', 'デモ'],
		['WEB_APP', 'ウェブアプリ'],
		['LONG_PROJECT_KEY_01', '長いキーのプロジェクト']
	]) {
		await page.goto('/admin/projects/new');
		await page.getByLabel('キー').fill(key.toLowerCase());
		await page.getByLabel('プロジェクト名').fill(name);
		await page.getByRole('button', { name: '作成' }).click();
		await expect(page).toHaveURL(new RegExp(`/projects/${key}$`));
	}
	await page.goto('/admin/users');
	await page.getByLabel('ユーザー CSV').setInputFiles('src/lib/testdata/backlog/users.csv');
	await expect(page.getByText('まだ存在しないプロジェクトがあります')).toBeVisible();
	await expect(page.getByTestId('missing-keys')).toHaveText('MISSING_KEY');
	const preview = page.getByRole('table', { name: '取り込む内容' });
	// hasText の文字列は大文字小文字を区別しない。別名の行も同じアドレス（小文字化後）なので名前で絞る
	const rowOf = (text: string) =>
		preview.getByRole('row').filter({ hasText: text, hasNotText: '別名' });
	await expect(rowOf('鈴木 花子')).toContainText('デモ、長いキーのプロジェクト');
	await expect(rowOf('渡辺 直子')).toContainText('Backlog で有効でない');
	await expect(rowOf('開発 花子')).toContainText('参加を追加');
	await expect(rowOf('伊藤 健')).toContainText('参加できるプロジェクトがない');
	await page.getByLabel('佐藤 次郎 さんの招待ロール').selectOption('guest');
	await expect(page.getByRole('button', { name: '取り込む（7 人）' })).toBeVisible();
	// 見出しのチェックで、取り込める人をすべて外す・すべて選ぶ
	const all = page.getByRole('checkbox', { name: '取り込める人をすべて選ぶ' });
	await expect(all).toBeChecked();
	await all.uncheck();
	await expect(page.getByRole('button', { name: '取り込む（0 人）' })).toBeDisabled();
	await all.check();
	await expect(page.getByRole('button', { name: '取り込む（7 人）' })).toBeVisible();
	await page.getByRole('checkbox', { name: '架空商事 小林 を取り込む' }).uncheck();
	await expect(all).toHaveJSProperty('indeterminate', true);
	// 実行ボタンの上に、取り込まない理由の内訳と「参加できるプロジェクトがない」の説明が出る
	const summary = page.getByTestId('import-summary');
	await expect(summary).toContainText(
		'招待 5 人、参加の追加 1 人。取り込まない人 4 人（Backlog で有効でない 1、CSV 内でメールアドレスが重複 1、参加できるプロジェクトがない 1、チェックを外した 1）'
	);
	await expect(summary).toContainText('招待ロールが管理者でなければ招待できません');
	await page.getByRole('button', { name: '取り込む（6 人）' }).click();
	await expect(
		page.getByText(
			'招待 5 人、参加の追加 1 人、取り込まなかった人 4 人（Backlog で有効でない 1、CSV 内でメールアドレスが重複 1、参加できるプロジェクトがない 1、チェックを外した 1）'
		)
	).toBeVisible();
	// 選んだロールで招待され、チェックを外した人は招待されていない
	const invites = page.locator('.invite');
	await expect(invites.filter({ hasText: 'jiro.sato@example.com' })).toContainText('ゲスト');
	await expect(invites.filter({ hasText: 'kobayashi@example.com' })).toHaveCount(0);
	// 招待を受ける画面に Backlog のハンドルネームが入っている
	const suzuki = page.locator('.invite', { hasText: 'hanako.suzuki@example.com' });
	await suzuki.getByRole('button', { name: 'リンクを再発行' }).click();
	const suzukiUrl = await page.getByLabel('招待リンク').inputValue();
	const suzukiPage = await newPage();
	await suzukiPage.goto(suzukiUrl);
	await expect(suzukiPage.getByLabel('名前')).toHaveValue('鈴木 花子');
	await suzukiPage.getByLabel('パスワード').fill(PW);
	await suzukiPage.getByRole('button', { name: '登録する' }).click();
	await expect(suzukiPage).toHaveURL(HOME);
	// サイドバーにも同じリンクがあるので、ホームの一覧に絞る
	await expect(
		suzukiPage.getByRole('main').getByRole('link', { name: '長いキーのプロジェクト' })
	).toBeVisible();
	await suzukiPage.goto('/projects/LONG_PROJECT_KEY_01');
	await expect(suzukiPage.getByRole('heading', { name: '長いキーのプロジェクト' })).toBeVisible();
	// キーが長くても、課題一覧のキーは 1 行に収まり、隣のタイトルの列に重ならない
	await suzukiPage.goto('/projects/LONG_PROJECT_KEY_01/issues/new');
	await suzukiPage.getByLabel('タイトル').fill('長いキーの課題');
	await suzukiPage.getByRole('button', { name: '起票する' }).first().click();
	await expect(suzukiPage).toHaveURL(/\/projects\/LONG_PROJECT_KEY_01\/issues\/1$/);
	await suzukiPage.goto('/projects/LONG_PROJECT_KEY_01');
	const longKeyCells = suzukiPage.getByRole('row', { name: /長いキーの課題/ }).getByRole('cell');
	await expect(longKeyCells.first()).toHaveText('LONG_PROJECT_KEY_01-1');
	const keyLayout = await longKeyCells.evaluateAll(([key, title]) => {
		const text = document.createRange();
		text.selectNodeContents(key);
		return {
			lines: text.getClientRects().length,
			right: text.getBoundingClientRect().right,
			titleLeft: title.getBoundingClientRect().left
		};
	});
	expect(keyLayout.lines).toBe(1);
	expect(keyLayout.right).toBeLessThanOrEqual(keyLayout.titleLeft);

	// 2. Backlog の課題 CSV を取り込む（通知なし。人の対応付け・親子・新しいステータスなど）
	// この時点で DEMO には鈴木 花子・開発 花子が参加し、山田 太郎・髙田 一郎①は招待中、架空商事 小林はいない
	await page.goto('/projects/DEMO/settings');
	await page.getByLabel('課題 CSV').setInputFiles('src/lib/testdata/backlog/issues.csv');
	await expect(page.getByTestId('issue-import-summary')).toHaveText(
		'課題 6 件（#1〜#6）とコメント 5 件を取り込みます'
	);
	await expect(page.getByTestId('issue-import-created')).toContainText('ステータス: 保留');
	await expect(page.getByTestId('issue-import-created')).toContainText(
		'カテゴリー: 機能A、確定度 60%、機能B'
	);
	await expect(page.getByTestId('issue-import-row-errors')).toContainText(
		'8 行目（DEMO-7）: 件名がありません'
	);
	const people = page.getByRole('table', { name: '人の対応付け' });
	// 各行の選択肢に全ユーザーの名前が入るので、1 列目の名前で行を探す（名前の下に出てくる課題のキーが並ぶ）
	const personRow = (name: string) =>
		people.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
	// 全角空白の違いは無視して、開発 花子を自動で選ぶ
	await expect(page.getByLabel('開発　花子 の対応先')).toHaveValue(/.+/);
	await expect(personRow('開発　花子')).toContainText('名前が一致');
	await expect(personRow('山田 太郎')).toContainText('招待中（未承諾）');
	await expect(personRow('架空商事 小林')).toContainText('該当なし');
	await expect(page.getByText('未承諾の招待がある人がいます')).toBeVisible();
	// 新しく作るマイルストーンのリリース予定日を入れる（CSV に日付はない）
	await expect(page.getByTestId('issue-import-milestones')).toContainText('v1.0');
	const releaseDate = page.getByLabel('v1.0 のリリース予定日');
	await releaseDate.fill('2026-12-15');
	// 書き方を切り替えて計画を作り直しても、入れた日付は残る。
	// 作り直している間は選択が無効になるので、有効に戻るのを待ってから見る
	const notation = page.getByLabel('本文とコメントの書き方');
	const notationBefore = await notation.inputValue();
	await notation.selectOption(notationBefore === 'markdown' ? 'backlog' : 'markdown');
	await expect(notation).toBeEnabled();
	await expect(releaseDate).toHaveValue('2026-12-15');
	await notation.selectOption(notationBefore);
	await expect(notation).toBeEnabled();
	await expect(releaseDate).toHaveValue('2026-12-15');
	await page.getByRole('button', { name: '取り込む（6 件）' }).click();
	const imported = page.getByTestId('issue-import-result');
	await expect(imported).toContainText(
		'課題 6 件（#1〜#6）とコメント 5 件を取り込みました。取り込まなかった行 1 件'
	);
	// 同じ画面のステータス・カテゴリーの一覧にも、作ったものがすぐ出る
	const settingsCard = (title: string) =>
		page.locator('.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
	await expect(settingsCard('ステータス')).toContainText('保留');
	await expect(settingsCard('カテゴリー')).toContainText('確定度 60%');
	await expect(settingsCard('マイルストーン')).toContainText('2026/12/15 リリース');
	await imported.getByRole('link', { name: '課題一覧を見る' }).click();
	await expect(page).toHaveURL(/\/projects\/DEMO$/);
	await expect(page.getByRole('link', { name: 'ログイン API', exact: true })).toBeVisible();
	await page.goto('/projects/DEMO/issues/2');
	await expect(page.getByText('Backlog から移行: DEMO-2')).toBeVisible();
	await expect(page.getByText('担当者（Backlog）: 山田 太郎')).toBeVisible();
	await expect(page.getByText('（Backlog: 架空商事 小林）')).toBeVisible();
	// 不明なユーザーはユーザー一覧に出ない
	await page.goto('/admin/users');
	await expect(page.getByRole('heading', { name: 'ユーザー一覧' })).toBeVisible();
	await expect(page.getByText('不明なユーザー')).toHaveCount(0);
	// 同じ CSV は二重に取り込めない
	await page.goto('/projects/DEMO/settings');
	await page.getByLabel('課題 CSV').setInputFiles('src/lib/testdata/backlog/issues.csv');
	await expect(page.getByText('既に取り込んだ課題があります')).toBeVisible();
	await expect(page.getByRole('button', { name: '取り込む（6 件）' })).toBeDisabled();
	// Backlog 記法の本文・コメントは見つけて、Markdown に変換して取り込む
	await page.getByLabel('課題 CSV').setInputFiles('src/lib/testdata/backlog/issues-notation.csv');
	await expect(page.getByTestId('issue-import-notation')).toContainText(
		'Markdown に変換して取り込みます: NOTE-1'
	);
	await expect(page.getByLabel('本文とコメントの書き方')).toHaveValue('backlog');
	await page.getByRole('button', { name: '取り込む（1 件）' }).click();
	await expect(page.getByTestId('issue-import-result')).toContainText('課題 1 件（#7）');
	await page.goto('/projects/DEMO/issues/7');
	await expect(page.getByRole('heading', { name: '手順', level: 2 })).toBeVisible();
	await expect(page.locator('.markdown strong', { hasText: '重要' })).toBeVisible();
	await expect(page.locator('.markdown del', { hasText: '古い案' })).toBeVisible();
	await expect(page.locator('.markdown pre')).toContainText("x = ''y''");
});

test('カスタム属性を作り、課題に入れる', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'FIELDS', '柊システム');
	await page.goto('/projects/FIELDS/settings');
	const addField = page.locator('form[action="?/addCustomField"]');
	await addField.locator('#cf-name').fill('重要度');
	await addField.getByLabel('形式').selectOption({ label: '単一リスト' });
	await addField.getByRole('checkbox', { name: /^必須/ }).check();
	await addField.getByLabel('新しい属性 の選択肢 1').fill('高');
	await addField.getByRole('button', { name: '選択肢を追加' }).click();
	await addField.getByLabel('新しい属性 の選択肢 2').fill('低');
	await addField.getByRole('button', { name: '追加', exact: true }).click();
	await expect(page.getByRole('list', { name: 'カスタム属性の一覧' })).toContainText('重要度');
	await addField.locator('#cf-name').fill('確認項目');
	await addField.getByLabel('形式').selectOption({ label: 'チェックボックス' });
	await addField.getByLabel('新しい属性 の選択肢 1').fill('表示');
	await addField.getByRole('button', { name: '選択肢を追加' }).click();
	await addField.getByLabel('新しい属性 の選択肢 2').fill('印刷');
	await addField.getByRole('button', { name: '追加', exact: true }).click();
	await expect(page.getByRole('list', { name: 'カスタム属性の一覧' })).toContainText('確認項目');

	// 必須の属性が空のままでは起票できない
	await page.goto('/projects/FIELDS/issues/new');
	await page.getByLabel('タイトル').fill('カスタム属性の確認');
	await page.getByRole('button', { name: '起票する' }).first().click();
	await expect(page.getByText('「重要度」を入力してください')).toBeVisible();
	await page.getByLabel('重要度').selectOption({ label: '高' });
	await page.getByRole('button', { name: '起票する' }).first().click();
	await expect(page).toHaveURL(/\/projects\/FIELDS\/issues\/\d+$/);
	// URL は課題の画面が出る前に変わる。起票画面に残った欄を操作しないよう、課題の見出しを待つ
	await expect(page.getByRole('heading', { name: 'カスタム属性の確認' })).toBeVisible();
	const customIssueUrl = page.url();
	await expect(page.getByLabel('重要度').locator('option:checked')).toHaveText('高');

	// 詳細でチェックボックスを入れて保存 → 再読み込みでも残り、変更履歴に出る
	await page.getByRole('checkbox', { name: '表示' }).check();
	await page.getByRole('checkbox', { name: '印刷' }).check();
	// 属性を 2 つ同時に変えても、履歴の行が重複キーで壊れない
	await page.getByLabel('重要度').selectOption({ label: '低' });
	await page.getByRole('button', { name: '保存', exact: true }).first().click();
	await expect(page.getByText('保存しました')).toBeVisible();
	await page.reload();
	await expect(page.getByRole('checkbox', { name: '表示' })).toBeChecked();
	await expect(page.getByRole('checkbox', { name: '印刷' })).toBeChecked();
	await expect(page.locator('.change-field', { hasText: '確認項目' })).toBeVisible();
	await expect(page.locator('.change-field', { hasText: '重要度' })).toBeVisible();

	// 全部外して保存 → 再読み込みで外れている（空の hidden で送る）
	await page.getByRole('checkbox', { name: '表示' }).uncheck();
	await page.getByRole('checkbox', { name: '印刷' }).uncheck();
	await page.getByLabel('重要度').selectOption({ label: '高' });
	await page.getByRole('button', { name: '保存', exact: true }).first().click();
	await expect(page.getByText('保存しました').first()).toBeVisible();
	await page.reload();
	await expect(page.getByRole('checkbox', { name: '表示' })).not.toBeChecked();
	await expect(page.getByRole('checkbox', { name: '印刷' })).not.toBeChecked();

	// 設定画面で選択肢を足して保存し、そのまま（再読み込みせず）「高」を「最優先」に変えても、課題の値は同じ選択肢のまま
	await page.goto('/projects/FIELDS/settings');
	const fieldList = page.getByRole('list', { name: 'カスタム属性の一覧' });
	const importance = fieldList.getByRole('listitem').filter({ hasText: '重要度' });
	await importance.locator('summary').click();
	await importance.getByRole('button', { name: '選択肢を追加' }).click();
	await importance.getByLabel('重要度 の選択肢 3').fill('中');
	await importance.getByRole('button', { name: '保存', exact: true }).click();
	await expect(importance.locator('details')).not.toHaveAttribute('open');
	await importance.locator('summary').click();
	await expect(importance.getByLabel('重要度 の選択肢 3')).toHaveValue('中');
	await importance.getByLabel('重要度 の選択肢 1').fill('最優先');
	await importance.getByRole('button', { name: '保存', exact: true }).click();
	await expect(importance.locator('details')).not.toHaveAttribute('open');
	await page.goto(customIssueUrl);
	await expect(page.getByLabel('重要度').locator('option:checked')).toHaveText('最優先');

	// 種別を変えると、元の種別だけの属性の値は隠れるだけで消えず、変えた保存はエラーにならない
	await page.goto('/projects/FIELDS/settings');
	await page.locator('#cf-name').fill('バグ専用');
	await page.getByRole('checkbox', { name: 'バグ', exact: true }).first().check();
	await page
		.locator('form[action="?/addCustomField"]')
		.getByRole('button', { name: '追加', exact: true })
		.click();
	await expect(page.getByRole('list', { name: 'カスタム属性の一覧' })).toContainText('バグ専用');
	await page.goto(customIssueUrl);
	// 種別は他の属性と同じく「保存」で保存する。選んだ時点で選んだ種別の属性の欄が出るので、一緒に保存できる
	await page.getByLabel('種別').selectOption({ label: 'バグ' });
	await page.getByLabel('バグ専用').fill('再現手順あり');
	await page.getByRole('button', { name: '保存', exact: true }).first().click();
	await expect(page.getByText('保存しました').first()).toBeVisible();
	await page.reload();
	await expect(page.getByLabel('種別').locator('option:checked')).toHaveText('バグ');
	await expect(page.getByLabel('バグ専用')).toHaveValue('再現手順あり');
	await page.getByLabel('種別').selectOption({ label: 'タスク' });
	await expect(page.getByLabel('バグ専用')).toHaveCount(0);
	await page.getByRole('button', { name: '保存', exact: true }).first().click();
	await expect(page.getByText('保存しました').first()).toBeVisible();
	await expect(page.getByText('この種別の課題には使えないカスタム属性です')).toHaveCount(0);
	await page.reload();
	await expect(page.getByLabel('種別').locator('option:checked')).toHaveText('タスク');
	await expect(page.getByLabel('バグ専用')).toHaveCount(0);
	await page.getByLabel('種別').selectOption({ label: 'バグ' });
	await expect(page.getByLabel('バグ専用')).toHaveValue('再現手順あり');
	// 選んだだけでは保存しない
	await page.reload();
	await expect(page.getByLabel('種別').locator('option:checked')).toHaveText('タスク');

	// 属性は消せる
	await page.goto('/projects/FIELDS/settings');
	for (const name of ['重要度', '確認項目', 'バグ専用']) {
		await fieldList
			.getByRole('listitem')
			.filter({ hasText: name })
			.getByRole('button', { name: '削除' })
			.click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: '削除する', exact: true })
			.click();
		await expect(fieldList.getByRole('listitem').filter({ hasText: name })).toHaveCount(0);
	}
});

test('パスワードの変更・再設定と、現在のパスワードを間違え続けたときのロック', async ({
	page,
	newPage
}) => {
	const admin = await newPage();
	await login(admin, ADMIN);
	await createProject(admin, 'PASSWORD', '桐システム');
	await acceptInvite(
		page,
		await invite(admin, 'password@example.com', 'member', '桐システム'),
		'変更 花子'
	);

	await page.goto('/account');
	await expect(page.getByRole('heading', { name: 'パスワード変更' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'API キー' })).toBeVisible();

	// 1. パスワードを変更すると、新しいパスワードでログインできる
	await page.getByLabel('現在のパスワード').fill(PW);
	await page.getByLabel('新しいパスワード').fill('changed-password-1');
	await page
		.locator('form', { has: page.getByRole('heading', { name: 'パスワード変更' }) })
		.getByRole('button', { name: '保存' })
		.click();
	await expect(page.getByText('パスワードを変更しました')).toBeVisible();
	await logout(page);
	await login(page, 'password@example.com', 'changed-password-1');

	// 2. パスワード再設定のメールのリンクから、新しいパスワードにできる
	await logout(page);
	await page.goto('/forgot-password');
	await page.getByLabel('メールアドレス').fill('password@example.com');
	await page.getByRole('button', { name: '再設定メールを送信' }).click();
	await expect(page.getByText('再設定用のリンクを送信しました')).toBeVisible();
	await page.goto(`/reset-password?token=${await latestResetToken('password@example.com')}`);
	await expect(page.getByLabel('メールアドレス')).toHaveValue('password@example.com');
	await page.getByLabel('パスワード', { exact: true }).fill('reset-password-1');
	await page.getByRole('button', { name: 'パスワードを再設定' }).click();
	await expect(page).toHaveURL(/\/login$/);
	await login(page, 'password@example.com', 'reset-password-1');
	// 不正なトークンのリンクは、無効だとわかる表示になる
	await logout(page);
	await page.goto('/reset-password?token=invalid');
	await expect(page.getByText('リンクが無効か期限切れです')).toBeVisible();
	await login(page, 'password@example.com', 'reset-password-1');

	// 3. パスワード変更で現在のパスワードを 5 回間違えると、しばらく試せない（盗んだセッションでの総当たり対策）
	const changeWith = (currentPasswordKey: string) =>
		page.request.post('/account?/changePassword', {
			headers: { Origin: ORIGIN },
			form: { currentPasswordKey, newPasswordKey: 'b'.repeat(64) }
		});
	for (let i = 0; i < 4; i++) {
		const wrong = await changeWith('a'.repeat(64));
		expect(wrong.status()).toBe(400);
		expect(await wrong.text()).toContain('現在のパスワードが違います');
	}
	// 5 回目の間違いで、ロックしたことと解けるまでの時間を伝える。ロック中は正しくても試せない
	for (let i = 0; i < 2; i++) {
		const locked = await changeWith('a'.repeat(64));
		expect(locked.status()).toBe(429);
		expect(await locked.text()).toMatch(
			/現在のパスワードを5回間違えたため、パスワードの変更を一時的にロックしています。\d+分後に/
		);
	}
});

test('招待 → ゲスト起票（見たまま編集・添付）', async ({ page }) => {
	await login(page, ADMIN);

	// 1. プロジェクト作成
	await page.getByRole('link', { name: '新規プロジェクト' }).click();
	await page.getByLabel('キー').fill('SITE');
	await page.getByLabel('プロジェクト名').fill('サイト制作');
	await page.getByRole('button', { name: '作成' }).click();
	await expect(page.getByRole('heading', { name: 'サイト制作' })).toBeVisible();

	// 2. メンバー招待
	await page.goto('/admin/users');
	await expect(page.getByRole('heading', { name: 'ユーザーを招待' })).toBeVisible();
	await page.getByLabel('メールアドレス').fill('site-member@example.com');
	// ロールは権限が弱い順に並び、既定はメンバー
	const inviteRole = page.getByLabel('ロール', { exact: true });
	await expect(inviteRole.locator('option')).toHaveText(['閲覧者', 'ゲスト', 'メンバー', '管理者']);
	await expect(inviteRole).toHaveValue('member');
	await inviteRole.selectOption('member');
	await page.locator('#invite-project').click();
	await page.getByRole('checkbox', { name: 'サイト制作', exact: true }).check();
	await expect(page.locator('#invite-project')).toHaveText('サイト制作');
	await page.getByRole('button', { name: '招待する' }).click();
	expect(await page.getByLabel('招待リンク').inputValue()).toContain('/invite/');

	// 3. ゲスト招待（プロジェクト設定から）
	await page.goto('/projects/SITE/settings');
	// アイコン画像を設定すると、サイドバーで文字の代わりに出る。外すと文字に戻る
	const sidebarProject = page.locator('aside').getByRole('link', { name: /サイト制作/ });
	await expect(sidebarProject).toContainText('SITE');
	const setIconImage = async () => {
		await page
			.getByLabel('画像', { exact: true })
			.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
		await page.getByRole('button', { name: '設定', exact: true }).click();
		await expect(sidebarProject.getByTestId('project-icon-image')).toBeVisible();
	};
	await setIconImage();
	const iconSrc = await sidebarProject.getByTestId('project-icon-image').getAttribute('src');
	expect((await page.request.get(iconSrc!)).headers()['content-type']).toBe('image/png');
	await page.getByRole('button', { name: '画像を外す' }).click();
	await expect(sidebarProject.getByTestId('project-icon-image')).toBeHidden();
	expect((await page.request.get(iconSrc!)).status()).toBe(404);
	await setIconImage();
	await page.getByLabel('メールアドレス', { exact: true }).fill('site-guest@example.com');
	await page.getByRole('button', { name: '招待する' }).click();
	const guestUrl = await page.getByLabel('招待リンク').inputValue();

	// 3b. カテゴリーを定義
	for (const name of ['フロントエンド', 'バックエンド']) {
		await page.getByLabel('カテゴリー名').fill(name);
		await addIn(page, 'カテゴリー名').click();
		await expect(page.getByRole('listitem').filter({ hasText: name })).toBeVisible();
	}
	await logout(page);

	// 4. ゲストが登録して起票
	await acceptInvite(page, guestUrl, '起票 花子');
	// 参加者（ゲスト）にもアイコン画像が出る
	const homeIcon = page
		.getByRole('main')
		.getByRole('link', { name: /サイト制作/ })
		.getByTestId('project-icon-image');
	await expect(homeIcon).toBeVisible();
	expect(await homeIcon.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
	await page
		.getByRole('main')
		.getByRole('link', { name: /サイト制作/ })
		.click();
	await page.getByRole('link', { name: '新規課題' }).click();
	await expect(page.getByLabel('種別').locator('option:checked')).toHaveText('タスク');
	await page.getByLabel('種別').selectOption({ label: 'バグ' });
	await page.getByLabel('タイトル').fill('ログインできない');
	// カテゴリーは複数選べる
	await page.locator('summary', { has: page.locator('#issue-category-value') }).click();
	await page.getByRole('checkbox', { name: 'フロントエンド' }).check();
	await page.getByRole('checkbox', { name: 'バックエンド' }).check();
	await page.keyboard.press('Escape');
	// 本文は見たまま編集。「Markdown ソースのまま編集」との往復で内容が二重にならない
	const body = page.getByRole('textbox', { name: '本文' });
	const bodySource = page.locator('textarea[name="description"]');
	const sourceToggle = page.getByRole('button', { name: 'Markdown ソースのまま編集' });
	// エディタの読み込みが終わるまでは textarea が「本文」になる
	await expect(body).toHaveAttribute('contenteditable', 'true');
	// タイトルから Tab で本文の編集領域に入れる
	await page.getByLabel('タイトル').focus();
	await page.keyboard.press('Tab');
	await expect(body).toBeFocused();
	await page.keyboard.type('abc');
	await sourceToggle.click();
	await expect(sourceToggle).toHaveAttribute('aria-pressed', 'true');
	await expect(bodySource).toBeVisible();
	await expect(bodySource).toHaveValue('abc');
	await bodySource.press('End');
	await bodySource.pressSequentially('d');
	await sourceToggle.click();
	await expect(sourceToggle).toHaveAttribute('aria-pressed', 'false');
	await expect(bodySource).toBeHidden();
	await expect(body).toHaveText('abcd');
	// ネストした箇条書き（Tab）と太字ボタン
	// 戻したときはエディタの末尾にキャレットがある
	await expect(body).toBeFocused();
	await page.keyboard.press('Enter');
	await page.keyboard.type('- 親');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Tab');
	await page.keyboard.type('子');
	await page.getByRole('button', { name: '太字' }).click();
	await expect(page.getByRole('button', { name: '太字' })).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.type('強調');
	await page
		.getByTestId('attach-input')
		.setInputFiles({ name: 'screen.png', mimeType: 'image/png', buffer: PNG });
	await expect(bodySource).toHaveValue(
		/!\[screen\.png\]\(\/projects\/SITE\/attachments\/[0-9a-f-]{36}\)/
	);
	// ソースで書いた引用と表は、見たまま編集に戻すと引用と表として表示される
	await sourceToggle.click();
	await bodySource.press('ControlOrMeta+End');
	await bodySource.pressSequentially(
		'\n\n> 引用文\n\n| 列1 | 列2 |\n| ---- | ---- |\n| データ1 | データ2 |'
	);
	await sourceToggle.click();
	await expect(body.locator('blockquote')).toHaveText('引用文');
	await expect(body.locator('table th')).toHaveText(['列1', '列2']);
	await expect(body.locator('table td')).toHaveText(['データ1', 'データ2']);
	await expect(page.getByRole('button', { name: '引用' })).toBeVisible();
	await page.getByRole('button', { name: '起票する' }).first().click();
	await expect(page.getByRole('heading', { name: 'ログインできない' })).toBeVisible();
	await expect(page.getByRole('main').getByText('SITE-1')).toBeVisible();
	await expect(page.locator('#issue-category-page-value')).toHaveText(
		'フロントエンド、バックエンド'
	);
	await expect(page.getByLabel('種別').locator('option:checked')).toHaveText('バグ');
	await expect(page.locator('.markdown p', { hasText: 'abcd' })).toHaveText('abcd');
	await expect(page.locator('.markdown ul ul li', { hasText: '子' })).toBeVisible();
	await expect(page.locator('.markdown ul ul li strong')).toHaveText('強調');
	await expect(page.locator('.markdown blockquote')).toHaveText('引用文');
	await expect(page.locator('.markdown table td')).toHaveText(['データ1', 'データ2']);
	const shot = page.locator('.markdown img[alt="screen.png"]');
	await expect(shot).toBeVisible();
	expect(await shot.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
	await shot.click();
	const lightbox = page.getByRole('dialog', { name: '画像の拡大表示' });
	await expect(lightbox.locator('img[alt="screen.png"]')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(lightbox).toBeHidden();
	await expect(page.getByRole('region', { name: '添付ファイル' })).toContainText(
		'添付ファイル数: 1'
	);
	await expect(
		page.getByRole('region', { name: '添付ファイル' }).getByRole('link', { name: 'screen.png' })
	).toBeVisible();
	// 画像は新しいタブで開き、直接開いたときの表示画面（画像と同じ URL）が出る
	const [imageTab] = await Promise.all([
		page.context().waitForEvent('page'),
		page
			.getByRole('region', { name: '添付ファイル' })
			.getByRole('link', { name: 'screen.png' })
			.click()
	]);
	await expect(imageTab).toHaveURL(/\/projects\/SITE\/attachments\/[0-9a-f-]{36}$/);
	const imageOnTab = imageTab.locator('img[alt="screen.png"]');
	await expect(imageOnTab).toBeVisible();
	await expect.poll(() => imageOnTab.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
	await imageTab.close();

	// 4b. 添付 API: アップロード → 配信ヘッダ（HTML は必ずダウンロード）→ 存在しない ID は 404
	const up = await page.request.post('/projects/SITE/attachments', {
		headers: { Origin: ORIGIN, Accept: 'application/json' },
		multipart: {
			file: {
				name: '仕様書.html',
				mimeType: 'text/html',
				buffer: Buffer.from('<script>alert(1)</script>')
			}
		}
	});
	expect(up.status()).toBe(201);
	const uploaded = await up.json();
	expect(uploaded).toMatchObject({ filename: '仕様書.html', isImage: false });
	const dl = await page.request.get(uploaded.url);
	expect(dl.status()).toBe(200);
	expect(dl.headers()['content-type']).toBe('application/octet-stream');
	expect(dl.headers()['content-disposition']).toBe(
		`attachment; filename*=UTF-8''${encodeURIComponent('仕様書.html')}`
	);
	expect(dl.headers()['x-content-type-options']).toBe('nosniff');
	expect(await dl.text()).toBe('<script>alert(1)</script>');
	const missing = await page.request.get(
		'/projects/SITE/attachments/00000000-0000-7000-8000-000000000000'
	);
	expect(missing.status()).toBe(404);
});

test('カテゴリー名の変更・マイルストーンの完了と、子課題の起票', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'MILESTONE', '楠システム');
	await addCategories(page, 'MILESTONE', ['フロントエンド']);
	await addMilestone(page, 'MILESTONE');
	await createIssue(page, 'MILESTONE', 'ログインできない');

	// 1. 管理者がカテゴリー名を変更し、マイルストーンを完了にする
	await page.goto('/projects/MILESTONE/settings');
	await page.locator('summary', { hasText: 'フロントエンド' }).click();
	await page.getByLabel('フロントエンド の名称').fill('UI');
	await page
		.locator('form', { has: page.getByLabel('フロントエンド の名称') })
		.getByRole('button', { name: '保存' })
		.click();
	await expect(page.locator('summary', { hasText: 'UI' })).toBeVisible();
	await page
		.getByRole('listitem')
		.filter({ hasText: 'v1.0' })
		.getByRole('button', { name: '完了にする' })
		.click();
	await expect(
		page
			.getByRole('listitem')
			.filter({ hasText: 'v1.0' })
			.getByText(/^完了 · /)
	).toBeVisible();

	// 完了したマイルストーンは起票時の選択肢に出ない
	await page.goto('/projects/MILESTONE/issues/new');
	await expect(
		page.getByLabel('マイルストーン').locator('option', { hasText: 'v1.0' })
	).toHaveCount(0);

	// 2. 管理者が課題から子課題を起票し、親子が相互に表示される
	await page.goto('/projects/MILESTONE/issues/1');
	await page.getByRole('link', { name: '子課題を追加' }).click();
	await expect(page.getByLabel('親課題')).toHaveValue('1');
	await page.getByLabel('タイトル').fill('ログイン画面の文言修正');
	// 二度押ししても 1 件だけ起票する（下の「0 / 1 完了」で確かめる）
	await page.getByRole('button', { name: '起票する' }).first().dblclick();
	await expect(page).toHaveURL(/\/projects\/MILESTONE\/issues\/\d+$/);
	await expect(page.getByRole('link', { name: /MILESTONE-1/ })).toBeVisible();
	// 子課題から親課題へ移る。取得が遅くても、待つ間は読み込み中のバーが見える
	await page.reload();
	await expectProgressWhileIssueLoads(page, () =>
		page.getByRole('link', { name: /MILESTONE-1/ }).click()
	);
	await expect(page).toHaveURL(/\/projects\/MILESTONE\/issues\/1$/);
	const children = page.getByRole('region', { name: '子課題' });
	await expect(children.getByRole('link', { name: 'ログイン画面の文言修正' })).toBeVisible();
	await expect(children.getByText('0 / 1 完了')).toBeVisible();
});

test('CSV 出力・API キーを使えるロールを設定で変え、課題一覧を CSV に出力する', async ({
	page,
	newPage
}) => {
	// 準備: 課題（コメントあり）と、課題一覧を開いたメンバー
	await login(page, ADMIN);
	await createProject(page, 'CSV', '楓システム');
	await createIssue(page, 'CSV', 'ログインできない');
	await expect(page.getByRole('textbox', { name: 'コメントを追加' })).toHaveAttribute(
		'contenteditable',
		'true'
	);
	await page.getByRole('textbox', { name: 'コメントを追加' }).fill('出力するコメント');
	await page.getByRole('button', { name: '登録', exact: true }).click();
	await expect(page.locator('.markdown').getByText('出力するコメント')).toBeVisible();
	const memberPage = await newPage();
	await acceptInvite(
		memberPage,
		await invite(page, 'csv-member@example.com', 'member', '楓システム'),
		'出力 花子'
	);

	// 1. 管理者が「設定」で CSV 出力を管理者のみにすると、メンバーの課題一覧からボタンが消え、戻すとまた出る
	await memberPage.goto('/projects/CSV');
	await expect(memberPage.getByRole('button', { name: 'CSV 出力' })).toBeVisible();
	const exportSelect = page.getByLabel('課題一覧の CSV 出力');
	// 前の保存のトースト（「保存しました」）が残っていても先へ進まないよう、保存の応答を待つ
	const saveSetting = async (field: string, label: string) => {
		await page.getByLabel(field).selectOption({ label });
		await Promise.all([
			page.waitForResponse(
				(r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/admin/settings'
			),
			page.getByRole('button', { name: '保存' }).click()
		]);
		await expect(page.getByText('保存しました').last()).toBeVisible();
	};
	const saveExport = (label: string) => saveSetting('課題一覧の CSV 出力', label);
	await page
		.getByRole('navigation', { name: 'メインメニュー' })
		.getByRole('link', { name: '設定', exact: true })
		.click();
	await expect(page).toHaveURL(/\/admin\/settings$/);
	await expect(exportSelect.locator('option')).toHaveText(['管理者のみ', '管理者とメンバー']);
	// 保存した後も、変えていない欄は保存されている値のまま（フォームが初期の選択肢に戻らない）
	await saveExport('管理者のみ');
	await expect(exportSelect).toHaveValue('admin');
	await expect(page.getByLabel('API キー')).toHaveValue('guest');
	await expect(page.getByLabel('課題一覧のまとめて操作')).toHaveValue('guest');
	// 開いたままの課題一覧から出力しようとすると、汎用の「もう一度お試しください」ではなく理由が出る
	await memberPage.getByRole('button', { name: 'CSV 出力' }).click();
	const memberExport = memberPage.getByRole('dialog', { name: 'CSV 出力' });
	await memberExport.getByRole('button', { name: '出力', exact: true }).click();
	await expect(memberExport).toContainText('管理者がこの操作を使えるロールを限っています');
	await memberPage.reload();
	await expect(memberPage.getByRole('row', { name: /ログインできない/ })).toBeVisible();
	await expect(memberPage.getByRole('button', { name: 'CSV 出力' })).toHaveCount(0);
	await saveExport('管理者とメンバー');
	await expect(page.getByLabel('API キー')).toHaveValue('guest');
	await expect(page.getByLabel('課題一覧のまとめて操作')).toHaveValue('guest');
	await page.reload();
	await expect(exportSelect).toHaveValue('member');
	await expect(page.getByLabel('API キー')).toHaveValue('guest');
	await memberPage.reload();
	await expect(memberPage.getByRole('button', { name: 'CSV 出力' })).toBeVisible();
	// API キーを管理者のみにすると、開いたままのアカウント設定から作ろうとしても理由が出て、開き直すと作成欄が消える。
	// 戻すとまた作れる
	await memberPage.goto('/account');
	const createKey = memberPage.getByRole('button', { name: '作成' });
	await expect(createKey).toBeVisible();
	await saveSetting('API キー', '管理者のみ');
	await memberPage.locator('#api-key-name').fill('集計スクリプト');
	await createKey.click();
	await expect(memberPage.getByText(/新しいキーは作れません/)).toBeVisible();
	await expect(memberPage.getByTestId('api-key-token')).toHaveCount(0);
	await memberPage.reload();
	await expect(memberPage.getByRole('note')).toContainText('新しいキーは作れません');
	// キーを持っていない人には「今あるキーも使えません」は出さない
	await expect(memberPage.getByRole('note')).not.toContainText('今あるキー');
	await expect(createKey).toHaveCount(0);
	await saveSetting('API キー', '管理者・メンバー・ゲスト');
	await memberPage.reload();
	await expect(createKey).toBeVisible();
	await expect(memberPage.getByRole('note')).toHaveCount(0);

	// 2. 管理者が課題一覧を CSV に出力する（Backlog の課題 CSV と同じ列。既定は Shift_JIS、UTF-8 は BOM 付き）
	await page.goto('/projects/CSV?status=all');
	const exportButton = page.getByRole('button', { name: 'CSV 出力' });
	const exportDialog = page.getByRole('dialog', { name: 'CSV 出力' });
	await exportButton.click();
	await expect(exportDialog).toContainText(/今の絞り込みと並び順の [\d,]+ 件を出力します/);
	const sjisDownload = page.waitForEvent('download');
	await exportDialog.getByRole('button', { name: '出力', exact: true }).click();
	const sjis = await sjisDownload;
	expect(sjis.suggestedFilename()).toMatch(/^CSV-issues-\d{8}\.csv$/);
	const sjisText = new TextDecoder('shift_jis').decode(await readFile(await sjis.path()));
	expect(sjisText.startsWith('"ID","プロジェクトID","プロジェクト名","キーID","キー",')).toBe(true);
	expect(sjisText).toContain('"コメント1"');
	expect(sjisText).toContain('"CSV-1"');
	expect(sjisText).toContain('"ログインできない"');
	await expect(exportDialog).toBeHidden();
	await exportButton.click();
	await exportDialog.getByLabel('UTF-8').check();
	const utf8Download = page.waitForEvent('download');
	await exportDialog.getByRole('button', { name: '出力', exact: true }).click();
	const utf8 = await readFile(await (await utf8Download).path());
	expect([...utf8.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
	expect(utf8.toString('utf8')).toContain('"ログインできない"');
});

test('Slack 通知の設定と、閲覧者は見るだけで何も書き込めない', async ({
	page,
	browser,
	baseURL,
	newPage
}) => {
	await login(page, ADMIN);
	await createProject(page, 'VIEWER', '椿システム');
	await createIssue(page, 'VIEWER', 'ログインできない');

	// 1. 個人設定の Slack 通知（E2E 環境はトークン未設定）
	await page.goto('/account');
	await expect(
		page.getByText('と同じメールアドレスの Slack アカウントに、DM で通知が届きます')
	).toBeVisible();
	await expect(page.getByRole('switch', { name: 'Slack 通知' })).toBeDisabled();
	await expect(page.getByText('Slack 連携は未設定です（管理者に連絡してください）')).toBeVisible();

	// 2. 閲覧者（公開デモの共用アカウント向け）。見るだけで、何も書き込めない
	await page.goto('/projects/VIEWER/settings');
	await page.getByLabel('メールアドレス', { exact: true }).fill('viewer@example.com');
	const guestRole = page.getByLabel('ロール', { exact: true });
	await expect(guestRole.locator('option')).toHaveText(['閲覧者', 'ゲスト']);
	await expect(guestRole).toHaveValue('guest');
	await guestRole.selectOption('viewer');
	await page.getByRole('button', { name: '招待する' }).click();
	const viewerUrl = await page.getByLabel('招待リンク').inputValue();
	const viewerPage = await newPage();
	await acceptInvite(viewerPage, viewerUrl, '閲覧 花子');
	// 一覧・課題は見られるが、起票・コメント・子課題の追加・属性の変更の入口がない
	await viewerPage.goto('/projects/VIEWER');
	await expect(viewerPage.getByRole('row', { name: /ログインできない/ })).toBeVisible();
	await expect(viewerPage.getByRole('link', { name: '新規課題' })).toHaveCount(0);
	await expect(viewerPage.getByRole('button', { name: 'CSV 出力' })).toHaveCount(0);
	await expect(viewerPage.getByRole('button', { name: 'まとめて操作' })).toHaveCount(0);
	await viewerPage.goto('/projects/VIEWER/issues/1');
	await expect(viewerPage.getByRole('heading', { name: 'ログインできない' })).toBeVisible();
	await expect(viewerPage.getByRole('textbox', { name: 'コメントを追加' })).toHaveCount(0);
	await expect(viewerPage.locator('form.new-comment')).toHaveCount(0);
	await expect(viewerPage.getByRole('link', { name: '子課題を追加' })).toHaveCount(0);
	await expect(viewerPage.getByRole('link', { name: '新規課題' })).toHaveCount(0);
	await expect(viewerPage.getByLabel('ステータス')).toBeDisabled();
	await expect(viewerPage.getByRole('button', { name: 'ウォッチする' })).toBeDisabled();
	// URL を直接開いても起票画面は出ない。直接開いた応答はいつも静的な枠（200）なので、描いた画面で確かめる
	await viewerPage.goto('/projects/VIEWER/issues/new');
	await expect(viewerPage.getByRole('heading', { name: '404' })).toBeVisible();
	await expect(viewerPage.getByLabel('タイトル')).toHaveCount(0);
	// アカウント設定も変えられない（共用のパスワードを変えて他の人を締め出させない）
	await viewerPage.goto('/account');
	await expect(viewerPage.getByText('このアカウントは閲覧専用のため')).toBeVisible();
	await expect(viewerPage.getByRole('heading', { name: 'パスワード変更' })).toHaveCount(0);
	await expect(viewerPage.getByRole('heading', { name: 'API キー' })).toHaveCount(0);
	// 通知は見られるが既読にはできないので、「すべて既読にする」は出さない
	await viewerPage.goto('/notifications');
	await expect(viewerPage.getByRole('heading', { name: '通知' })).toBeVisible();
	await expect(viewerPage.getByRole('button', { name: 'すべて既読にする' })).toHaveCount(0);
	const origin = { Origin: ORIGIN };
	const viaAction = await viewerPage.request.post('/account?/changePassword', {
		headers: origin,
		form: { currentPasswordKey: 'a'.repeat(64), newPasswordKey: 'b'.repeat(64) }
	});
	expect(viaAction.status()).toBe(404);
	// better-auth の HTTP API は、パスワード再設定メールのリンク以外を受け付けない
	for (const path of [
		'/api/auth/change-password',
		'/api/auth/revoke-sessions',
		'/api/auth/update-user'
	]) {
		const r = await viewerPage.request.post(path, {
			headers: origin,
			data: { currentPassword: PW, newPassword: 'changed-password-1', name: '書き換え' }
		});
		expect(r.status(), path).toBe(404);
	}
	// 共用アカウントのセッション一覧（他の利用者の IP）も見せない
	expect((await viewerPage.request.get('/api/auth/list-sessions')).status()).toBe(404);
	// 画面に出ない書き込みを直接送っても拒否する
	const viewerUpload = await viewerPage.request.post('/projects/VIEWER/attachments', {
		headers: { ...origin, Accept: 'application/json' },
		multipart: { file: { name: 'a.png', mimeType: 'image/png', buffer: PNG } }
	});
	expect(viewerUpload.ok()).toBe(false);
	// ログアウト後に古い Cookie（5 分のキャッシュ）を使い回しても、表示名を変えられない
	const staleCookies = await viewerPage.context().cookies();
	await logout(viewerPage);
	const stale = await browser.newContext({ baseURL });
	await stale.addCookies(staleCookies);
	const renamed = await stale.request.post('/api/auth/update-user', {
		headers: origin,
		data: { name: '書き換え' }
	});
	expect(renamed.status()).toBe(404);
	await stale.close();
	// パスワードは変わっていない
	await login(await newPage(), 'viewer@example.com');
	// 閲覧者も担当者の候補（絞り込みの選択肢）に出る
	await page.goto('/projects/VIEWER');
	await page.locator('summary[aria-labelledby^="filter-assignee-"]').click();
	await expect(page.getByRole('checkbox', { name: '閲覧 花子' })).toHaveCount(1);
});

test('管理者がゲストを無効化すると、開いたままの画面からも書き込めない', async ({
	page,
	newPage
}) => {
	await login(page, ADMIN);
	await createProject(page, 'DISABLE', '白樺システム');
	await createIssue(page, 'DISABLE', 'ログインできない');
	const guestUrl = await invite(page, 'disabled@example.com', 'guest', '白樺システム');
	// 無効化の前から開いていたゲストの画面（別のセッション）で、無効化の後に書き込ませない
	const guestPage = await newPage();
	await acceptInvite(guestPage, guestUrl, '無効 太郎');
	await guestPage.goto('/projects/DISABLE/issues/1');
	await page.goto('/admin/users');
	const row = page.getByRole('row', { name: /無効 太郎/ });
	await row.getByRole('button', { name: '無効化' }).click();
	const disableDialog = page.getByRole('alertdialog', { name: 'ユーザーの無効化' });
	await expect(disableDialog).toBeVisible();
	// ×で閉じられる
	await disableDialog.getByRole('button', { name: '閉じる' }).click();
	await expect(disableDialog).toBeHidden();
	await row.getByRole('button', { name: '無効化' }).click();
	await disableDialog.getByRole('button', { name: '無効化する' }).click();
	await expect(disableDialog).toBeHidden();
	await expect(row.getByText('無効', { exact: true })).toBeVisible();
	await expect(row.getByRole('button', { name: '有効化' })).toBeVisible();
	// ログイン状態のキャッシュ（Cookie）が残っていても、書き込みはログイン画面に戻される
	await guestPage.getByRole('textbox', { name: 'コメントを追加' }).fill('無効化の後のコメント');
	await guestPage.getByRole('button', { name: '登録', exact: true }).click();
	await expect(guestPage).toHaveURL(/\/login/);
	await page.goto('/projects/DISABLE/issues/1');
	await expect(page.getByRole('heading', { name: 'ログインできない' })).toBeVisible();
	await expect(page.getByText('無効化の後のコメント')).toHaveCount(0);
	// 担当者の候補にも出ない
	await page.goto('/projects/DISABLE');
	await page.locator('summary[aria-labelledby^="filter-assignee-"]').click();
	await expect(page.getByRole('checkbox', { name: '未割当' })).toBeVisible();
	await expect(page.getByRole('checkbox', { name: '無効 太郎' })).toHaveCount(0);
});

test('API キーで REST API を呼び、課題一覧のまとめて操作で 30 件を完了にする', async ({
	page,
	playwright,
	baseURL
}) => {
	await login(page, ADMIN);
	await createProject(page, 'BULK', '欅システム');

	// 1. /account で API キーを作成・無効化できる（管理者・メンバー・ゲスト。閲覧者には欄が出ない）
	await page.goto('/account');
	const apiKeyCard = page.locator('.card', {
		has: page.getByRole('heading', { name: 'API キー' })
	});
	await apiKeyCard.getByLabel('名前').fill('e2e');
	await apiKeyCard.getByRole('button', { name: '作成' }).click();
	const tokenBox = page.getByTestId('api-key-token');
	await expect(tokenBox).toHaveValue(/^pm_/);
	await expect(apiKeyCard).toContainText('この画面を離れると二度と表示されません');
	// 作成したキーで /api/v1 を呼べる（Cookie は使わず Bearer のみ）
	const request = await playwright.request.newContext({ baseURL });
	const apiToken = await tokenBox.inputValue();
	const bearer = { Authorization: `Bearer ${apiToken}` };
	const meRes = await request.get('/api/v1/me', { headers: bearer });
	expect(meRes.status()).toBe(200);
	expect(await meRes.json()).toMatchObject({ role: 'admin' });
	const projectRes = await request.get('/api/v1/projects/BULK', { headers: bearer });
	expect(projectRes.status()).toBe(200);
	expect((await projectRes.json()).key).toBe('BULK');
	expect((await request.get('/api/v1/me')).status()).toBe(401);
	// ログイン済みの Cookie セッションでは API を呼べない
	expect((await page.request.get('/api/v1/me')).status()).toBe(401);
	// 2 の準備: 「まとめて」の課題を 30 件（一覧の 2 ページ分）
	const bulkCreated = await request.post('/api/v1/projects/BULK/issues/bulk', {
		headers: bearer,
		data: { items: Array.from({ length: 30 }, (_, i) => ({ title: `まとめて ${i + 1}` })) }
	});
	expect(bulkCreated.status()).toBe(201);
	const bulkNumbers: number[] = (await bulkCreated.json()).numbers;
	await request.dispose();
	const keyList = apiKeyCard.getByRole('list', { name: 'API キー一覧' });
	await expect(keyList).toContainText('e2e');
	await expect(keyList).toContainText('未使用');
	await page.reload();
	await expect(page.getByTestId('api-key-token')).toHaveCount(0);
	await expect(keyList).toContainText('e2e');
	await page.getByRole('button', { name: 'e2e を無効化' }).click();
	await page.getByRole('alertdialog').getByRole('button', { name: '無効化する' }).click();
	await expect(page.getByText('API キーを無効化しました')).toBeVisible();
	await expect(keyList).toHaveCount(0);

	// 2. 課題一覧のまとめて操作: 条件に一致する 30 件（2 ページ）を選び、まとめて完了にしてコメントを付ける
	await page.goto('/projects/BULK?status=all&q=まとめて');
	await page.getByRole('button', { name: 'まとめて操作' }).click();
	await page.getByRole('checkbox', { name: 'このページの課題をすべて選択' }).check();
	await expect(page.getByText('25 件を選択中')).toBeVisible();
	await page.getByRole('button', { name: '条件に一致する 30 件すべてを選ぶ' }).click();
	await expect(page.getByText('30 件を選択中')).toBeVisible();
	await page.getByRole('link', { name: '2 ページ目' }).click();
	await expect(page).toHaveURL(/page=2/);
	await expect(page.getByText('30 件を選択中')).toBeVisible();
	await page.getByRole('button', { name: '選択中の課題を編集' }).click();
	const bulkDialog = page.getByRole('dialog', { name: '30 件の課題を編集' });
	await bulkDialog.getByLabel('ステータス').selectOption({ label: '完了' });
	// 完了理由を外す選択肢は、課題の画面と同じ「未設定」
	await expect(bulkDialog.getByLabel('完了理由').locator('option').nth(1)).toHaveText('未設定');
	await bulkDialog.getByLabel('完了理由').selectOption({ label: '対応済み' });
	await bulkDialog.getByLabel('コメント').fill('まとめて完了にしました');
	await bulkDialog.getByRole('button', { name: '変更する' }).click();
	await expect(bulkDialog).toContainText('30 件を変更しました');
	// 右上の × も「閉じる」なので、下のボタンを押す
	await bulkDialog.getByRole('button', { name: '閉じる', exact: true }).last().click();
	await expect(page.getByText('30 件を選択中')).toHaveCount(0);
	await page.goto(`/projects/BULK/issues/${bulkNumbers[0]}`);
	await expect(page.getByText('まとめて完了にしました')).toBeVisible();
	await expect(page.getByLabel('ステータス')).toHaveValue('done');
});

test('別のタブでログアウトした後や、ブックマークから開いたときは、ログイン画面へ移る', async ({
	page
}) => {
	await login(page, ADMIN);
	await createProject(page, 'LOGOUT', '梅システム');
	await createIssue(page, 'LOGOUT', 'ログインできない');
	await logout(page);
	// スクリプトなしで送られた（ブラウザで作る鍵が無い）ログインは、生のパスワードが正しくても受け付けない
	const noKey = await page.request.post('/login', {
		headers: { Origin: ORIGIN },
		form: { email: ADMIN, password: PW }
	});
	expect(noKey.status()).toBe(400);
	expect(await noKey.text()).toContain('パスワードを受け取れませんでした');
	await login(page, ADMIN);

	// 別のタブでログアウトした後、開いたままの画面でリンクを押すと、ログイン画面をページごと読み込み直す
	// （ページ内の遷移のままだと、ログイン中のサイドバーが残ったり、課題の詳細が 500 になったりした）
	async function logoutInAnotherTab() {
		const other = await page.context().newPage();
		await other.goto('/projects/LOGOUT');
		await logout(other);
		await other.close();
	}
	// 画面のデータ（__data.json）を読む遷移: ボード → 一覧
	await page.goto('/projects/LOGOUT/board');
	await logoutInAnotherTab();
	await page.getByRole('link', { name: '一覧' }).click();
	await expect(page).toHaveURL(/\/login\?redirectTo=%2Fprojects%2FLOGOUT$/);
	await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible();
	await expect(page.getByTestId('user-menu-trigger')).toBeHidden();
	// 画面の関数（remote functions）で読む遷移: 一覧 → 課題の詳細
	await login(page, ADMIN);
	await page.goto('/projects/LOGOUT');
	await logoutInAnotherTab();
	await page.getByRole('link', { name: 'ログインできない' }).click();
	await expect(page).toHaveURL(/\/login\?redirectTo=%2Fprojects%2FLOGOUT%2Fissues%2F1$/);
	await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible();
	await expect(page.getByTestId('user-menu-trigger')).toBeHidden();
	// ログインしていない人がブックマークから開く: 読み込み直しを繰り返さず、ログイン画面に 1 回で着く。
	// 戻るボタンでボードに戻って（またログイン画面へ飛ばされて）閉じ込められないよう、移動は replace にしている
	await page.goto('/projects/LOGOUT/board');
	await expect(page).toHaveURL(/\/login\?redirectTo=%2Fprojects%2FLOGOUT%2Fboard$/);
	await page.goBack();
	await expect(page).toHaveURL(/\/login\?redirectTo=%2Fprojects%2FLOGOUT%2Fissues%2F1$/);
	// ログインすると、ブックマークした画面へ戻る
	await page.goto('/projects/LOGOUT/board');
	await expect(page).toHaveURL(/\/login\?redirectTo=%2Fprojects%2FLOGOUT%2Fboard$/);
	await page.getByLabel('メールアドレス').fill(ADMIN);
	await page.getByLabel('パスワード').fill(PW);
	await page.getByRole('button', { name: 'ログイン' }).click();
	await expect(page).toHaveURL(/\/projects\/LOGOUT\/board$/);
	// ログインしていても、画面を直接開いたときの HTML は静的な枠で、Worker に来ない（CSP が _headers の
	// frame-ancestors だけ。Worker が描いた画面なら SvelteKit の CSP になる）。データはブラウザが取って描く
	for (const path of ['/projects/LOGOUT', '/projects/LOGOUT/issues/1', '/projects/LOGOUT/board']) {
		const res = await page.goto(path);
		expect(res?.headers()['content-security-policy']).toBe("frame-ancestors 'none'");
		await expect(page.getByTestId('user-menu-trigger')).toBeVisible();
	}
});

test('管理者を招待し、ロールを変える（確認ダイアログ・自分の行は変更不可）', async ({
	page,
	newPage
}) => {
	await login(page, ADMIN);
	await createProject(page, 'ROLE', '杉システム');
	await page.goto('/admin/users');
	await page.getByLabel('メールアドレス').fill('admin2@example.com');
	await page.getByLabel('ロール', { exact: true }).selectOption({ label: '管理者' });
	await page.locator('#invite-project').click();
	await page.getByRole('checkbox', { name: '杉システム', exact: true }).check();
	await page.getByRole('button', { name: '招待する' }).click();
	const admin2Url = await page.getByLabel('招待リンク').inputValue();
	await acceptInvite(await newPage(), admin2Url, '副管理者');
	await page.goto('/admin/users');
	const roleSelect = page.getByLabel('副管理者 さんのロール');
	// 一覧のロール変更も、招待と同じ順
	await expect(roleSelect.locator('option')).toHaveText(['閲覧者', 'ゲスト', 'メンバー', '管理者']);
	await expect(roleSelect).toHaveValue('admin');
	await expect(roleSelect.locator('option:checked')).toHaveText('管理者');
	// 自分の行には select が無い
	await expect(page.getByLabel('管理者 さんのロール', { exact: true })).toHaveCount(0);
	// キャンセルすると変更されない
	await roleSelect.selectOption('member');
	const dialog = page.getByRole('alertdialog');
	await expect(dialog).toContainText(
		'副管理者さんのロールを「メンバー」に変更します。このユーザーはログアウトされ、再ログインが必要になります。'
	);
	await dialog.getByRole('button', { name: 'キャンセル' }).click();
	await expect(roleSelect).toHaveValue('admin');
	// 確定すると変更される
	await roleSelect.selectOption('member');
	await dialog.getByRole('button', { name: '変更する' }).click();
	await expect(
		page.getByText('ロールを変更しました。対象のユーザーはログアウトされました')
	).toBeVisible();
	await expect(roleSelect).toHaveValue('member');
	await expect(roleSelect.locator('option:checked')).toHaveText('メンバー');
});

// チームに入れたユーザーが、チームを入れたプロジェクトに参加し、チームから外すと見えなくなる
test('チームでプロジェクトに参加させ、チームから外すと見えなくなる', async ({ page, newPage }) => {
	// 準備: メンバー（チームとは別のプロジェクトに参加）
	await login(page, ADMIN);
	await createProject(page, 'TEAMBASE', '萩システム');
	const memberPage = await newPage();
	await acceptInvite(
		memberPage,
		await invite(page, 'team@example.com', 'member', '萩システム'),
		'チーム 花子'
	);

	// プロジェクトとチームを作り、メンバーをチームに入れる
	await createProject(page, 'TEAMS', 'チーム経由の参加');
	await page.goto('/admin/teams');
	await expect(page.getByText('チームはまだありません')).toBeVisible();
	await page.getByLabel('チーム名').fill('E2E チーム');
	await page.getByRole('button', { name: 'チームを作成' }).click();
	await expect(page).toHaveURL(/\/admin\/teams\/[^/]+$/);
	await expect(page.getByRole('heading', { name: 'E2E チーム' })).toBeVisible();
	// 名前の空白を抜いて絞り込んでも見つかる
	const addUsers = page.getByRole('group', { name: '追加するユーザー' });
	await addUsers.getByRole('searchbox').fill('チーム花子');
	await expect(addUsers.getByRole('checkbox')).toHaveCount(1);
	await addUsers.getByRole('checkbox', { name: /チーム 花子/ }).check();
	await page.getByRole('button', { name: '1 人を追加' }).click();
	await expect(page.getByRole('heading', { name: 'メンバー（1 名）' })).toBeVisible();
	const teamUrl = page.url();

	// プロジェクトの設定でチームを入れると、参加者に「チーム: E2E チーム」と出る
	await page.goto('/projects/TEAMS/settings');
	await page
		.getByRole('group', { name: '追加するチーム' })
		.getByRole('checkbox', { name: 'E2E チーム' })
		.check();
	await page.getByRole('button', { name: '1 チームを追加' }).click();
	const memberRow = page.locator('li.member').filter({ hasText: 'チーム 花子' });
	await expect(memberRow).toContainText('チーム: E2E チーム');

	// メンバーの画面では、開き直すとサイドバーに出て開ける
	await memberPage.goto('/');
	await memberPage
		.locator('aside')
		.getByRole('link', { name: /チーム経由の参加/ })
		.click();
	await expect(memberPage).toHaveURL(/\/projects\/TEAMS$/);
	await expect(memberPage.getByRole('heading', { name: 'チーム経由の参加' })).toBeVisible();

	// 管理者がチームから外す。確認にプロジェクト名が出る
	await page.goto(teamUrl);
	await page
		.getByRole('listitem')
		.filter({ hasText: 'チーム 花子' })
		.getByRole('button', { name: '外す' })
		.click();
	const dialog = page.getByRole('alertdialog');
	await expect(dialog).toContainText('チーム 花子 さんは次のプロジェクトから外れます');
	await expect(dialog).toContainText('チーム経由の参加');
	await dialog.getByRole('button', { name: '外す' }).click();
	await expect(page.getByRole('heading', { name: 'メンバー（0 名）' })).toBeVisible();

	// メンバーはもうプロジェクトを開けない
	await memberPage.goto('/projects/TEAMS');
	await expect(memberPage.getByRole('heading', { name: '404' })).toBeVisible();
	await expect(
		memberPage.locator('aside').getByRole('link', { name: /チーム経由の参加/ })
	).toHaveCount(0);
});

test('Webhook のテスト送信とコメントが、署名付きで受け口に届く', async ({ page }) => {
	// 受け口。受けたものを積んで 200 を返す（vite preview の Worker から 127.0.0.1 へ届く）。
	// 検証用 Worker（E2E_BASE_URL）からは、このマシンの受け口に届かない。そのときは届いたかを確かめない
	const reachable = !process.env.E2E_BASE_URL;
	const deliveries: {
		headers: Record<string, string | string[] | undefined>;
		body: { event: string; issue?: { key: string } };
	}[] = [];
	const server = createServer((req, res) => {
		let raw = '';
		req.on('data', (c) => (raw += c));
		req.on('end', () => {
			deliveries.push({ headers: req.headers, body: JSON.parse(raw) });
			res.writeHead(200).end('ok');
		});
	});
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	try {
		const hookUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
		await login(page, ADMIN);
		await createProject(page, 'HOOK', '松システム');
		await page.goto('/projects/HOOK/settings');
		await page.getByLabel('名前', { exact: true }).fill('受け口');
		await page.getByLabel('URL', { exact: true }).fill(hookUrl);
		await page.locator('form[action="?/addWebhook"]').getByRole('button', { name: '追加' }).click();
		const hookRow = page.getByRole('list', { name: 'Webhook の一覧' }).getByRole('listitem');
		await expect(hookRow).toHaveCount(1);
		await expect(hookRow).toContainText('送る出来事: すべて');
		// 追加した後も、次に追加するときの「送る出来事」は既定（すべて）に戻る
		const addHookForm = page.locator('form[action="?/addWebhook"]');
		for (const label of ['起票', '更新', 'コメント', '削除'])
			await expect(addHookForm.getByRole('checkbox', { name: label })).toBeChecked();
		// https でない URL はサーバーで断り、理由を出す（ブラウザの type="url" は通る）
		await page.getByLabel('名前', { exact: true }).fill('平文');
		await page.getByLabel('URL', { exact: true }).fill('http://hooks.example.com/x');
		await addHookForm.getByRole('button', { name: '追加' }).click();
		await expect(page.getByRole('alert')).toContainText(
			'URL は https:// で始めてください（http:// は localhost だけ）'
		);
		await expect(hookRow).toHaveCount(1);
		await hookRow.getByRole('button', { name: 'テスト送信' }).click();
		if (reachable) {
			await expect(hookRow.getByRole('status')).toHaveText('テスト送信: 成功（HTTP 200）');
			expect(deliveries.map((d) => d.headers['x-pm-event'])).toEqual(['ping']);
			expect(deliveries[0].headers['x-pm-signature-256']).toMatch(/^sha256=[0-9a-f]{64}$/);
		} else await expect(hookRow.getByRole('status')).toContainText('テスト送信: ');

		// コメントも届く（送るのはレスポンスの後）
		await createIssue(page, 'HOOK', 'ログインできない');
		const commentBox = page.getByRole('textbox', { name: 'コメントを追加' });
		await expect(commentBox).toHaveAttribute('contenteditable', 'true');
		await commentBox.fill('届くかの確認');
		await page.getByRole('button', { name: '登録', exact: true }).click();
		await expect(page.locator('.markdown').getByText('届くかの確認')).toBeVisible();
		if (reachable)
			await expect
				.poll(() =>
					deliveries.filter((d) => d.body.event === 'issue_commented').map((d) => d.body.issue?.key)
				)
				.toEqual(['HOOK-1']);
	} finally {
		server.closeAllConnections();
		await new Promise<void>((r) => server.close(() => r()));
	}
});

// 直せる不備（開始日が期限日より後・50 文字を超える名前）があっても、課題ごと落とさずに直して取り込む
test('課題 CSV の直せる不備は、確認画面に出して直して取り込む', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'FIX', '直して取り込む');
	const longCategory = 'カ'.repeat(51);
	const csv = [
		'"キーID","キー","カテゴリー名","件名","詳細","状態","登録者","登録日","開始日","期限日"',
		`"1","FIX-1","${longCategory}","開始日が後の課題","","未対応","","2024/01/10 09:15","2024/02/02","2024/02/01"`
	].join('\n');
	await page.goto('/projects/FIX/settings');
	await page
		.getByLabel('課題 CSV')
		.setInputFiles({ name: 'fix.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
	await expect(page.getByTestId('issue-import-summary')).toHaveText(
		'課題 1 件（#1）とコメント 0 件を取り込みます'
	);
	await expect(page.getByTestId('issue-import-adjusted')).toContainText(
		'FIX-1: 開始日を入れません（期限日より後）、カテゴリーの名前を50文字に切り詰めます'
	);
	await page.getByRole('button', { name: '取り込む（1 件）' }).click();
	await expect(page.getByTestId('issue-import-result')).toContainText('課題 1 件');
	await page.goto('/projects/FIX/issues/1');
	await expect(
		page.getByText('開始日（Backlog）: 2024-02-02（期限日より後のため入れていません）')
	).toBeVisible();
	await expect(page.getByText(`カテゴリー（Backlog）: ${longCategory}`)).toBeVisible();
});

// 取り込みで番号が変わった課題（REF-1 は先に起票した #1 があるので #3 になる）を指す本文中のキーは、元の課題を開く
test('取り込んだ本文の課題キーは、番号が変わった課題でも元の課題を開く', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'REF', 'キーのリンク');
	await createIssue(page, 'REF', '先に起票した課題');
	const csv = [
		'"キーID","キー","件名","詳細","状態","登録者","登録日"',
		'"1","REF-1","元の 1 番","","未対応","","2024/01/10 09:15"',
		'"2","REF-2","参照する課題","REF-1 を参照","未対応","","2024/01/11 09:15"'
	].join('\n');
	await page.goto('/projects/REF/settings');
	await page
		.getByLabel('課題 CSV')
		.setInputFiles({ name: 'ref.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
	await page.getByRole('button', { name: '取り込む（2 件）' }).click();
	await expect(page.getByTestId('issue-import-result')).toContainText('課題 2 件');
	await page.goto('/projects/REF/issues/2');
	await page.locator('.markdown').getByRole('link', { name: 'REF-1', exact: true }).click();
	await expect(page).toHaveURL(/\/projects\/REF\/issues\/3$/);
	await expect(page.getByRole('heading', { name: '元の 1 番' })).toBeVisible();
});

// 同じ名前の別人は担当者ID で分けて、別々に対応付ける（ID のないコメントの投稿者は名前だけの行になる）
test('課題 CSV の同じ名前の別人は、担当者ID で分けて対応付ける', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'SAME', '同じ名前');
	const csv = [
		'"キーID","キー","件名","詳細","状態","担当者ID","担当者","登録者","登録日","コメント1"',
		'"1","SAME-1","A の課題","","未対応","2001","佐藤 健","","2024/01/10 09:15",""',
		'"2","SAME-2","B の課題","","未対応","2002","佐藤 健","","2024/01/11 09:15","2024/01/12 10:00 佐藤 健\\nどちらの佐藤さん？"'
	].join('\n');
	await page.goto('/projects/SAME/settings');
	await page
		.getByLabel('課題 CSV')
		.setInputFiles({ name: 'same.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
	const people = page.getByRole('table', { name: '人の対応付け' });
	await expect(people.getByRole('row')).toHaveCount(4);
	await expect(people).toContainText('CSV に同じ名前の別の人がいるため選んでいません');
	const forA = page.getByLabel('佐藤 健（SAME-1） の対応先');
	await expect(forA).toHaveValue('');
	await forA.selectOption({ label: '管理者（admin@example.com）' });
	await page.getByRole('button', { name: '取り込む（2 件）' }).click();
	await expect(page.getByTestId('issue-import-result')).toContainText('課題 2 件');
	await page.goto('/projects/SAME/issues/2');
	await expect(page.getByText('担当者（Backlog）: 佐藤 健')).toBeVisible();
	await page.goto('/projects/SAME/issues/1');
	await expect(page.getByText('担当者（Backlog）: 佐藤 健')).toHaveCount(0);
});

// 取り込みで不明なユーザーにした登録者・コメントの投稿者と空にした担当者を、後から設定で本人に付け替える
test('不明なユーザーにした登録者・担当者・コメントの投稿者を、後から本人に付け替える', async ({
	page
}) => {
	await login(page, ADMIN);
	await createProject(page, 'UNK', '付け替え');
	const csv = [
		'"キーID","キー","件名","詳細","状態","担当者","登録者","登録日","コメント1"',
		'"1","UNK-1","付け替える課題","元の詳細","未対応","高橋 一郎","高橋 一郎","2024/01/10 09:15","2024/01/12 10:00 高橋 一郎\\n元のコメント"'
	].join('\n');
	await page.goto('/projects/UNK/settings');
	await page
		.getByLabel('課題 CSV')
		.setInputFiles({ name: 'unk.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
	await page.getByRole('button', { name: '取り込む（1 件）' }).click();
	await expect(page.getByTestId('issue-import-result')).toContainText('課題 1 件');

	await page.getByRole('button', { name: '探す', exact: true }).click();
	const table = page.getByRole('table', { name: '不明なユーザーの付け替え' });
	await expect(table.getByRole('row')).toHaveCount(2);
	await expect(table).toContainText('登録 1・担当 1・コメント 1');
	await page
		.getByLabel('高橋 一郎 の付け替え先')
		.selectOption({ label: '管理者（admin@example.com）' });
	await page.getByRole('button', { name: '付け替える' }).click();
	await expect(page.getByTestId('unknown-authors-result')).toHaveText(
		'高橋 一郎 を 管理者 に付け替えました（登録 1 件・担当 1 件・コメント 1 件）'
	);
	await expect(page.getByTestId('unknown-authors-empty')).toBeVisible();

	await page.goto('/projects/UNK/issues/1');
	await expect(page.locator('.markdown').getByText('元のコメント')).toBeVisible();
	await expect(page.getByText('元の詳細')).toBeVisible();
	await expect(page.getByText('（Backlog: 高橋 一郎）')).toHaveCount(0);
	await expect(page.locator('#issue-assignee-page-value')).toHaveText('管理者');
});

test('アカウントの「言語」で英語にすると、サイドバーとパンくず・サーバーのエラーが英語になり、別のブラウザでログインしても続く', async ({
	page
}) => {
	// 言語はアカウントにも保存し、ログインで Cookie に戻す。並行するテストがログインする管理者の言語を変えないよう、専用の人で試す
	await login(page, ADMIN);
	await createProject(page, 'LANG', '言語の確認');
	const url = await invite(page, 'english@example.com', 'member', '言語の確認');
	await logout(page);
	await acceptInvite(page, url, '英語 太郎');
	await page.goto('/account');
	// 選択肢の input は見えない（ラベルを押す）
	await page.getByRole('radiogroup', { name: '言語' }).getByText('English').click();

	// 画面を読み込み直して英語になる
	await expect(page.locator('html')).toHaveAttribute('lang', 'en');
	const nav = page.getByRole('navigation', { name: 'Main menu' });
	const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
	await expect(crumbs).toContainText('Account');
	await expect(page.getByRole('radio', { name: 'English' })).toBeChecked();

	await nav.getByRole('link', { name: 'Notifications' }).click();
	await expect(crumbs).toContainText('Notifications');
	await page.goto('/issues');
	await expect(crumbs).toContainText('My issues');

	// サーバーが返すエラーも英語
	await page.getByTestId('user-menu-trigger').click();
	await page.getByRole('button', { name: 'Log out' }).click();
	await expect(page).toHaveURL(/\/login/);
	await page.getByLabel('Email address').fill('english@example.com');
	await page.getByLabel('Password', { exact: true }).fill('wrong-password-1234');
	await page.getByRole('button', { name: 'Log in' }).click();
	await expect(page.getByText('Incorrect email address or password.')).toBeVisible();

	// Cookie のないブラウザでも、ログインするとアカウントの言語に戻る
	await page.context().clearCookies();
	await login(page, 'english@example.com');
	await expect(page.locator('html')).toHaveAttribute('lang', 'en');
	await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible();
});

test('言語を選んでいなければブラウザの言語で出し、英語のブラウザで招待を受けた人はアカウントの言語も英語になる', async ({
	page,
	newPage
}) => {
	// Cookie が無ければブラウザの言語。日本語・英語のどちらも無ければ英語。サーバーのエラーも同じ言語（Accept-Language）
	for (const locale of ['en-US', 'fr-FR']) {
		const p = await newPage({ locale });
		await p.goto('/login');
		await expect(p.locator('html')).toHaveAttribute('lang', 'en');
		await expect(p.getByRole('button', { name: 'Log in' })).toBeVisible();
	}
	const en = await newPage({ locale: 'en-US' });
	await en.goto('/login');
	await en.getByLabel('Email address').fill('browser-en@example.com');
	await en.getByLabel('Password', { exact: true }).fill('wrong-password-1234');
	await en.getByRole('button', { name: 'Log in' }).click();
	await expect(en.getByText('Incorrect email address or password.')).toBeVisible();
	// 日本語のブラウザ（playwright.config.ts の locale）は日本語
	await page.goto('/login');
	await expect(page.locator('html')).toHaveAttribute('lang', 'ja');

	// 招待を受けた画面の言語をアカウントに保存するので、日本語のブラウザでログインしても英語になる
	await login(page, ADMIN);
	await createProject(page, 'BLNG', 'ブラウザの言語');
	const url = await invite(page, 'browser-en@example.com', 'member', 'ブラウザの言語');
	await logout(page);
	await en.goto(url);
	await en.getByLabel('Name').fill('Browser English');
	await en.getByLabel('Password', { exact: true }).fill(PW);
	await en.getByRole('button', { name: 'Create account' }).click();
	await expect(en).toHaveURL(HOME);
	await expect(en.getByRole('navigation', { name: 'Main menu' })).toBeVisible();
	await login(page, 'browser-en@example.com');
	await expect(page.locator('html')).toHaveAttribute('lang', 'en');
	await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible();
});

test('英語にすると、課題の一覧・起票・詳細・ボード・タイムライン・設定・管理の画面が英語で出る', async ({
	page
}) => {
	// 文言は messages/en/*.json から引く（訳を直してもテストを直さなくてよいように）
	const en: Record<string, string> = Object.assign(
		{},
		...['common', 'issue', 'project', 'admin'].map((f) =>
			JSON.parse(readFileSyncNode(new URL(`../messages/en/${f}.json`, import.meta.url), 'utf8'))
		)
	);
	await login(page, ADMIN);
	await createProject(page, 'ENGL', '英語の確認');
	await createIssue(page, 'ENGL', '英語で開く課題');
	// 言語はアカウントにも保存するので、並行するテストがログインする管理者とは別の管理者で見る
	const url = await invite(page, 'english-admin@example.com', 'admin', '英語の確認');
	await logout(page);
	await acceptInvite(page, url, '英語 花子');
	await page.goto('/account');
	await page.getByRole('radiogroup', { name: '言語' }).getByText('English').click();
	await expect(page.locator('html')).toHaveAttribute('lang', 'en');

	const visible = (text: string) =>
		expect(page.getByText(text, { exact: true }).first()).toBeVisible();
	await page.goto('/projects/ENGL');
	for (const k of ['list_tab_list', 'list_tab_board', 'list_tab_timeline', 'list_tab_settings'])
		await visible(en[k]);
	await page.goto('/projects/ENGL/issues/new');
	await visible(en.issue_create);
	await page.goto('/projects/ENGL/issues/1');
	await visible(en.issue_add_subtask);
	await page.goto('/projects/ENGL/timeline');
	await visible(en.timeline_group);
	await page.goto('/projects/ENGL/settings');
	await visible(en.settings_general_title);
	await visible(en.settings_members_title);

	// 既定のステータス・種別は、名前を変えていなければ見る人の言語で出る（設定に注記がある）
	await visible(en.issue_type_bug);
	const enStatuses = ['todo', 'in_progress', 'in_review', 'done'].map((k) => en[`status_${k}`]);
	await visible(
		en.settings_statuses_default_note
			.replace('{en}', enStatuses.join(' / '))
			.replace('{ja}', '未着手・進行中・レビュー・完了')
	);
	await page.goto('/projects/ENGL/board');
	await expect(page.getByTestId('column-todo')).toHaveAttribute('aria-label', en.status_todo);
	// 英語の名前のまま保存しても、既定の名前のまま（日本語の画面では日本語で出る。下で確かめる）
	await page.goto('/projects/ENGL/settings');
	const todo = page.locator('details.edit', {
		has: page.locator('summary', { hasText: en.status_todo })
	});
	await todo.locator('summary').click();
	const todoName = todo.getByLabel(en.settings_name_label.replace('{name}', en.status_todo));
	await expect(todoName).toHaveValue(en.status_todo);
	await todo.getByRole('button', { name: en.admin_save, exact: true }).click();
	await expect(todo).not.toHaveAttribute('open');
	await page.goto('/admin/users');
	await visible(en.admin_invite);
	await visible(en.admin_actions);

	// 日本語に戻すと、アカウントの言語も戻る（ログインし直しても日本語）
	await page.goto('/account');
	await page.getByRole('radiogroup', { name: 'Language' }).getByText('日本語').click();
	await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
	await page.goto('/projects/ENGL/board');
	await expect(page.getByTestId('column-todo')).toHaveAttribute('aria-label', '未着手');
	await page.context().clearCookies();
	await login(page, 'english-admin@example.com');
	await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
});

test('管理者が「設定」でサイドバーの左上のアイコンを変え、Tact のロゴに戻す', async ({ page }) => {
	// アイコンはワークスペース全体で 1 つ。並行するほかのテストのサイドバーにも出るので、最後に戻す
	await login(page, ADMIN);
	await page.goto('/admin/settings');
	const brand = page.locator('aside').getByRole('link', { name: /Tact/ }).first();
	await expect(brand.locator('svg')).toBeVisible();
	await page
		.getByLabel('画像', { exact: true })
		.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
	await page.getByRole('button', { name: '設定', exact: true }).click();
	const icon = brand.getByTestId('app-icon-image');
	await expect(icon).toBeVisible();
	await expect(brand.locator('svg')).toHaveCount(0);
	expect(await icon.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
	const src = await icon.getAttribute('src');
	expect(src).toMatch(/^\/app-icon\//);
	// 読み込み直しても（レイアウトのデータから）出る
	await page.reload();
	await expect(icon).toHaveAttribute('src', src!);

	await page.getByRole('button', { name: 'Tact のロゴに戻す' }).click();
	await expect(icon).toHaveCount(0);
	await expect(brand.locator('svg')).toBeVisible();
	expect((await page.request.get(src!)).status()).toBe(404);
});
