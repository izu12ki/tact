import { readFile } from 'node:fs/promises';
import {
	acceptInvite,
	addMilestone,
	ADMIN,
	answerUnreadCountLate,
	collectGarbage,
	createIssue,
	createProject,
	d1Local,
	dragBy,
	dragTo,
	expect,
	expectIssueQueries,
	invite,
	issueIdSql,
	jstDay,
	holdRequests,
	HOME,
	login,
	logout,
	ORIGIN,
	PNG,
	savedResponse,
	SPEC_PDF,
	test
} from './support';

// 課題を扱う画面（起票・編集・下書き・コメント・通知・ボード・タイムライン）。管理者の操作とアカウントは admin.spec.ts。
// どのテストも初期セットアップ（admin.setup.ts）の管理者から始め、使うプロジェクトと利用者を自分で作る（support.ts の冒頭）。
// テストは並行して流れるので、時間のかかるものを先に置く（空いた worker が上から順に取る）。
// CI は issues.spec.ts と admin.spec.ts を別々のジョブで流すので、2 つのファイルのかかる時間を揃える（テストを足すときは短いほうへ）

test('担当・ウォッチ・メンション → ゲストへの通知 → カンバン → ウォッチの未読', async ({
	page,
	newPage
}) => {
	// 準備: 管理者がプロジェクト（マイルストーン v1.0）を作ってゲストとメンバーを招待し、ゲストが課題を起票する
	const admin = await newPage();
	await login(admin, ADMIN);
	await createProject(admin, 'NOTICE', '青葉システム');
	await addMilestone(admin, 'NOTICE');
	const guestUrl = await invite(admin, 'guest@example.com', 'guest', '青葉システム');
	const memberUrl = await invite(admin, 'designer@example.com', 'member', '青葉システム');
	const reporter = await newPage();
	await acceptInvite(reporter, guestUrl, '顧客 太郎');
	await createIssue(reporter, 'NOTICE', 'ログインできない');

	// 1. メンバーが登録し、ゲストを担当者にする
	await acceptInvite(page, memberUrl, '設計 花子');
	await page.goto('/projects/NOTICE/issues/1');
	const assignee = page.locator('summary', { has: page.locator('#issue-assignee-page-value') });
	await assignee.click();
	await page.getByRole('checkbox', { name: '顧客 太郎' }).check();
	await page.getByLabel('マイルストーン').selectOption({ label: 'v1.0（11/30 リリース）' });
	await page.getByLabel('完了理由').selectOption({ label: '対応済み' });
	await page.getByLabel('予定時間').fill('3');
	await page.getByLabel('実績時間').fill('2.5');
	await page.getByRole('button', { name: '保存' }).click();
	await expect(page.getByText('保存しました')).toBeVisible();
	await page.reload();
	await expect(assignee).toContainText('顧客 太郎');
	await expect(page.getByLabel('完了理由').locator('option:checked')).toHaveText('対応済み');
	await expect(page.getByLabel('マイルストーン').locator('option:checked')).toHaveText(
		'v1.0（11/30 リリース）'
	);
	await expect(page.getByLabel('予定時間')).toHaveValue('3');
	await expect(page.getByLabel('実績時間')).toHaveValue('2.5');
	// 欄を空にして保存すると未設定に戻る。矢印キーは 1 時間ずつ増え、小数の値のままでも保存できる
	await page.getByLabel('予定時間').fill('');
	await page.getByLabel('実績時間').press('ArrowUp');
	await expect(page.getByLabel('実績時間')).toHaveValue('3.5');
	await page.getByRole('button', { name: '保存' }).click();
	await expect(page.getByText('保存しました').last()).toBeVisible();
	await page.reload();
	await expect(page.getByLabel('予定時間')).toHaveValue('');
	await expect(page.getByLabel('実績時間')).toHaveValue('3.5');

	// 1a. メンバーが課題をウォッチする（この後の 1b の自分の更新では未読にならない）
	await page.getByRole('button', { name: 'ウォッチする' }).click();
	await expect(page.getByRole('button', { name: 'ウォッチ中' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);

	// 1b. メンバーが @ 補完でゲストをメンションしてコメント
	const mentionBox = page.getByRole('textbox', { name: 'コメントを追加' });
	const commentSource = page.locator('#new-comment');
	const postedComments = page.locator('article.comment:not(.pending)');
	await expect(mentionBox).toHaveAttribute('contenteditable', 'true');
	const commentCount = await postedComments.count();
	// 空のまま（属性も変えずに）送ると、投稿せずに欄で知らせる
	await mentionBox.click();
	await page.getByRole('button', { name: '登録', exact: true }).click();
	const emptyMessage = page
		.locator('form.new-comment')
		.getByText('コメントを入力するか、属性を変更してください');
	await expect(emptyMessage).toBeVisible();
	await expect(mentionBox).toBeFocused();
	await page.keyboard.type('@顧客');
	await page
		.getByRole('listbox', { name: 'メンションする人' })
		.getByRole('option', { name: '顧客 太郎' })
		.click();
	await page.keyboard.type('確認お願いします');
	await expect(emptyMessage).toBeHidden();
	await expect(commentSource).toHaveValue(
		/^@\[顧客 太郎\]\(user:[0-9a-f-]{36}\) 確認お願いします$/
	);
	await page.getByRole('button', { name: '登録', exact: true }).click();
	await expect(page.locator('.markdown .mention', { hasText: '@顧客 太郎' })).toBeVisible();
	// 空で送ったときは投稿されていない（増えたのはこの 1 件だけ）
	await expect(postedComments).toHaveCount(commentCount + 1);
	// 投稿すると編集領域は空に戻る
	await expect(commentSource).toHaveValue('');
	await expect(mentionBox).toHaveText('');
	// 自分のコメントは見たまま編集で開き、直さずに更新しても内容は変わらない
	const myComment = postedComments.last();
	await myComment.getByRole('button', { name: 'コメントを編集' }).click();
	const editBox = myComment.getByRole('textbox', { name: 'コメントを編集' });
	await expect(editBox).toHaveAttribute('contenteditable', 'true');
	await expect(editBox.locator('.mention')).toHaveText('@顧客 太郎');
	await myComment.getByRole('button', { name: '更新' }).click();
	await expect(editBox).toBeHidden();
	await expect(myComment.locator('.markdown .mention')).toHaveText('@顧客 太郎');
	await expect(myComment.locator('.markdown')).toHaveText('@顧客 太郎 確認お願いします');
	// 「引用」で、コメントを Markdown の引用にして入力欄に入れる（メンションは文字にして、通知し直さない）。続けて打つと引用の外に入る
	await myComment.getByRole('button', { name: '引用' }).click();
	await expect(mentionBox).toBeFocused();
	await expect(mentionBox.locator('blockquote')).toHaveText('@顧客 太郎 確認お願いします');
	await page.keyboard.type('了解です');
	await expect(commentSource).toHaveValue('> @顧客 太郎 確認お願いします\n\n了解です');
	// 投稿せずに消す
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.press('Backspace');
	await expect(commentSource).toHaveValue('');
	// 絵文字でリアクションし、ホバーで誰が付けたかを出す。もう一度押すと外れる
	await myComment.getByLabel('リアクションを追加').first().click();
	// 画面は保存を待たずに先に表示を変えるので、再読み込みの前に保存の応答を待つ（遠い環境では再読み込みが送信を打ち切る）
	const reacted = page.waitForResponse((r) => r.url().includes('/reactToComment'));
	await myComment
		.getByRole('group', { name: 'リアクション' })
		.getByRole('button', { name: '🎉' })
		.click();
	await reacted;
	const party = myComment.locator('button.reaction', { hasText: '🎉' });
	await expect(party).toHaveAttribute('aria-pressed', 'true');
	await expect(party).toContainText('1');
	const tip = myComment.getByRole('tooltip');
	await expect(tip).toBeHidden();
	await party.hover();
	await expect(tip).toBeVisible();
	await expect(tip).toHaveText(/^\S.* が 🎉 でリアクションしました$/);
	// 付けたリアクションは保存されている
	await page.reload();
	await expect(party).toHaveAttribute('aria-pressed', 'true');
	await party.click();
	await expect(party).toBeHidden();
	// カスタム絵文字を登録し、リアクションに使う。名前はファイル名から補う
	const issueUrl = page.url();
	await page.goto('/emoji');
	await page
		.getByLabel('画像', { exact: true })
		.setInputFiles({ name: 'Ship It.png', mimeType: 'image/png', buffer: PNG });
	await expect(page.getByLabel('名前', { exact: true })).toHaveValue('ship_it');
	await page.getByRole('button', { name: '追加する' }).click();
	await expect(
		page.getByRole('list', { name: 'カスタム絵文字一覧' }).getByRole('img', { name: ':ship_it:' })
	).toBeVisible();
	await page.goto(issueUrl);
	// 開いた直後は、後から読み込むコメントの表示と入力欄の準備で画面の更新が続く。その最中にピッカーを開くと、
	// ピッカーが更新されなくなる（カスタム絵文字が届いても出ない）ことが CI で起きたので、落ち着いてから開く
	await expect(myComment.locator('.markdown')).toHaveText('@顧客 太郎 確認お願いします');
	await expect(mentionBox).toHaveAttribute('contenteditable', 'true');
	await myComment.getByLabel('リアクションを追加').first().click();
	const shipped = page.waitForResponse((r) => r.url().includes('/reactToComment'));
	await myComment
		.getByRole('group', { name: 'リアクション' })
		.getByRole('button', { name: ':ship_it:' })
		.click();
	await shipped;
	const shipIt = myComment.locator('button.reaction[aria-label^=":ship_it:"]');
	await expect(shipIt).toHaveAttribute('aria-pressed', 'true');
	await expect(shipIt.locator('img')).toHaveAttribute('src', /^\/emoji\/[0-9a-f-]{36}$/);
	await page.reload();
	await expect(shipIt).toHaveAttribute('aria-pressed', 'true');
	// 1 の自分の更新（担当・コメント・リアクション）では、自分のウォッチは未読にならない（サイドバーはレイアウトのデータで届いた件数）
	await page.goto('/projects/NOTICE');
	await expect(page.getByRole('link', { name: /ウォッチ中/ })).toBeVisible();
	await expect(page.getByTestId('watch-unread-badge')).toBeHidden();
	// ログアウトの後に「戻る」を押しても、ログイン中の画面をブラウザのキャッシュから出さず、ログイン画面にする
	await logout(page);
	await page.goBack();
	await expect(page).toHaveURL(/\/login\?redirectTo=%2Fprojects%2FNOTICE$/);

	// 2. ゲストがカンバンで進行中へ移動
	await login(page, 'guest@example.com');

	// 2a. ゲストに「担当」と「メンション」の 2 件が届いている
	const badge = page.getByTestId('unread-badge');
	await expect(badge).toHaveText('2');
	await page.getByRole('link', { name: /通知/ }).click();
	await expect(page).toHaveURL(/\/notifications$/);
	await expect(page.getByRole('button', { name: /担当者に設定しました/ })).toBeVisible();
	// 課題詳細へ移ったときに未読数を別に取り直すと、既読にする前の件数が既読コマンドより後に届き、
	// バッジが戻ることがあった（CI で時々落ちた）。その順番を作っても既読コマンドの件数が残る
	const restoreUnreadCount = await answerUnreadCountLate(page);
	await page
		.getByRole('button', { name: /メンションしました: @顧客 太郎 確認お願いします/ })
		.click();
	await expect(page).toHaveURL(/\/projects\/NOTICE\/issues\/1#comment-[0-9a-f-]{36}$/);
	// 課題を開くと、その課題の通知はすべて既読になる
	await expect(badge).toBeHidden();
	await restoreUnreadCount();
	await expect(badge).toBeHidden();
	// 前に開いた課題の詳細がブラウザに残っていても、開き直したときは古い値で既読にするかを決めない。
	// 課題一覧へ移った後で管理者がコメントし、ゲストが課題を開き直すと、そのコメントの通知は既読になる。
	// 読み込み直して、未読のない詳細（既読のリクエストを送らない値）をブラウザに持たせてから移る
	await page.reload();
	// コメントはブラウザで HTML にするので、出ていれば読み込み（hydration）が済んでいる
	await expect(page.locator('.markdown').getByText('@顧客 太郎 確認お願いします')).toBeVisible();
	await page
		.locator('aside')
		.getByRole('link', { name: /青葉システム/ })
		.click();
	await expect(page).toHaveURL(/\/projects\/NOTICE$/);
	await admin.goto('/projects/NOTICE/issues/1');
	// 読み込み（hydration）の前に入力すると、入力が消えて送られないことがある
	await expect(admin.locator('.markdown').getByText('@顧客 太郎 確認お願いします')).toBeVisible();
	// エディタの読み込みが済むまでは同じ名前の textarea が出ていて、それに入力しようとすると、
	// 読み込みで隠れた後もそれを待ち続けて落ちる（CI で起きた）。入れ替わってから入力する
	const adminBox = admin.getByRole('textbox', { name: 'コメントを追加' });
	await expect(adminBox).toHaveAttribute('contenteditable', 'true');
	await adminBox.fill('開き直しの確認');
	await admin.getByRole('button', { name: '登録', exact: true }).click();
	await expect(admin.locator('.markdown').getByText('開き直しの確認')).toBeVisible();
	await page.getByRole('link', { name: 'ログインできない' }).click();
	await expect(page).toHaveURL(/\/projects\/NOTICE\/issues\/1$/);
	await expect(page.locator('.markdown').getByText('開き直しの確認')).toBeVisible();
	// 開き直した課題の通知は既読になり、サイドバーの未読数には既読にした後の件数が入る（IssueView）。
	// 通知の画面へ移っても、バッジは出ない
	await page.getByRole('link', { name: /通知/ }).click();
	await expect(page).toHaveURL(/\/notifications$/);
	await expect(
		page.getByRole('button', { name: /コメントしました: 開き直しの確認/ })
	).toBeVisible();
	await expect(badge).toBeHidden();
	await page.goto('/projects/NOTICE/board');
	const movedCard = savedResponse(page);
	await dragTo(
		page,
		page.getByTestId('card-1'),
		page.getByTestId('column-in_progress').locator('ul')
	);
	await movedCard;
	await expect(page.getByTestId('column-in_progress').getByTestId('card-1')).toBeVisible();
	await page.reload();
	await expect(page.getByTestId('column-in_progress').getByTestId('card-1')).toBeVisible();
	// カードのクリックで右側のシートに詳細を出す（ページは遷移しない）。取りにいくのは詳細と、
	// コメントに付いたカスタム絵文字（1b の :ship_it:）を出すための一覧だけ
	const boardSheet = page.getByRole('complementary', { name: 'NOTICE-1' });
	await expectIssueQueries(
		page,
		() => page.getByTestId('card-1').click(),
		boardSheet.locator('button.reaction img'),
		['getCustomEmojis', 'getIssueDetail']
	);
	await expect(boardSheet.getByRole('heading', { name: 'ログインできない' })).toBeVisible();
	await expect(page).toHaveURL(/\/projects\/NOTICE\/board$/);
	await page.keyboard.press('Escape');
	await expect(boardSheet).toBeHidden();

	// 2b. 自分の課題に、担当している課題がプロジェクトのステータス名で出る
	await page.getByRole('link', { name: '自分の課題' }).click();
	await expect(page).toHaveURL(/\/issues$/);
	const myRow = page.getByRole('row', { name: /NOTICE-1/ });
	await expect(myRow.getByRole('link', { name: 'ログインできない' })).toBeVisible();
	await expect(myRow).toContainText('進行中');
	await page.getByLabel('対象').selectOption({ label: '登録した課題' });
	await expect(page).toHaveURL(/role=reporter/);
	await expect(myRow).toBeVisible();

	// 2c. ゲストは課題一覧を CSV に出力できない（メンバー以上）
	await page.goto('/projects/NOTICE?status=all');
	await expect(page.getByRole('row', { name: /ログインできない/ })).toBeVisible();
	await expect(page.getByRole('button', { name: 'CSV 出力' })).toHaveCount(0);
	await logout(page);
	await login(page, 'designer@example.com');

	// 3. 1a でウォッチした課題が、ゲスト・管理者の更新で未読になっている
	const watchBadge = page.getByTestId('watch-unread-badge');
	await expect(watchBadge).toHaveText('1');
	await page.getByRole('link', { name: /ウォッチ中/ }).click();
	await expect(page).toHaveURL(/\/watching$/);
	await expect(
		page.getByRole('navigation', { name: 'パンくずリスト' }).locator('[aria-current="page"]')
	).toHaveText('ウォッチ中');
	const watchRow = page.getByRole('row', { name: /NOTICE-1\b/ });
	await expect(watchRow.getByRole('img', { name: '未読' })).toBeVisible();
	await page.getByLabel('表示', { exact: true }).selectOption({ label: '未読' });
	await expect(page).toHaveURL(/filter=unread/);
	await expect(watchRow).toBeVisible();
	// 自分だけのメモ
	await watchRow.getByRole('button', { name: 'NOTICE-1 のメモを編集' }).click();
	await watchRow.getByRole('textbox', { name: 'NOTICE-1 のメモ' }).fill('来週確認');
	await watchRow.getByRole('button', { name: '保存' }).click();
	await expect(watchRow).toContainText('来週確認');
	// 課題を開くと既読になり、バッジが消える
	await watchRow.getByRole('link', { name: 'ログインできない' }).click();
	await expect(page).toHaveURL(/\/projects\/NOTICE\/issues\/1$/);
	await expect(watchBadge).toBeHidden();
	await page.goto('/watching');
	await expect(watchRow.getByRole('img', { name: '未読' })).toHaveCount(0);
	await expect(watchRow).toContainText('来週確認');
	await watchRow.getByRole('button', { name: 'NOTICE-1 のウォッチをやめる' }).click();
	await expect(page.getByText('ウォッチしている課題はありません')).toBeVisible();
});

test('ゲストがコメントし、他の人の課題をタイムラインとシートで動かす', async ({
	page,
	newPage
}) => {
	// 準備: 管理者が課題を 2 件（1 は本文に太字。どちらも日付あり）起票し、ゲストを招待する
	const admin = await newPage();
	await login(admin, ADMIN);
	await createProject(admin, 'SHEET', '若葉システム');
	await createIssue(admin, 'SHEET', 'ログインできない', {
		description: '**強調**',
		start: jstDay(1),
		due: jstDay(1)
	});
	await createIssue(admin, 'SHEET', 'トップページ改修', { start: jstDay(2), due: jstDay(4) });
	await acceptInvite(
		page,
		await invite(admin, 'guest3@example.com', 'guest', '若葉システム'),
		'顧客 三郎'
	);

	// 1. ゲストがコメント（PDF を添付）。テキストの貼り付けは横取りしない
	// 「Markdown ソースのまま編集」（textarea）でも今までどおり添付・送信できる
	await page.goto('/projects/SHEET/issues/1');
	const newComment = page.locator('form.new-comment');
	const commentToggle = newComment.getByRole('button', { name: 'Markdown ソースのまま編集' });
	await expect(newComment.getByRole('textbox', { name: 'コメントを追加' })).toHaveAttribute(
		'contenteditable',
		'true'
	);
	// たたんだ欄には書式のボタンがないので、広げてから切り替える
	await expect(commentToggle).toBeHidden();
	await newComment.getByRole('textbox', { name: 'コメントを追加' }).click();
	await commentToggle.click();
	await expect(commentToggle).toHaveAttribute('aria-pressed', 'true');
	const commentBox = page.locator('#new-comment');
	await expect(commentBox).toBeVisible();
	// 「Markdown ソースのまま編集」の textarea は内容に合わせて伸びる
	const emptyHeight = (await commentBox.boundingBox())!.height;
	await commentBox.fill('1\n2\n3\n4\n5\n6');
	await expect
		.poll(async () => (await commentBox.boundingBox())!.height)
		.toBeGreaterThan(emptyHeight);
	const grownHeight = (await commentBox.boundingBox())!.height;
	// 見たまま編集を挟んで戻しても（隠れている間は測れない）、表示したときに測り直す
	await commentToggle.click();
	await expect(commentBox).toBeHidden();
	await commentToggle.click();
	await expect(commentBox).toBeVisible();
	expect((await commentBox.boundingBox())!.height).toBe(grownHeight);
	await commentBox.fill('');
	const textPastePrevented = await commentBox.evaluate((el) => {
		const data = new DataTransfer();
		data.setData('text/plain', 'hello');
		const ev = new ClipboardEvent('paste', {
			clipboardData: data,
			bubbles: true,
			cancelable: true
		});
		el.dispatchEvent(ev);
		return ev.defaultPrevented;
	});
	expect(textPastePrevented).toBe(false);
	await commentBox.fill('確認しました（SHEET-2 と同じ件）\n');
	// アップロードが終わるまで送信させない（プレースホルダのまま保存されるのを防ぐ）
	let releaseUpload!: () => void;
	const uploadHeld = new Promise<void>((r) => (releaseUpload = r));
	await page.route('**/projects/SHEET/attachments', async (route) => {
		await uploadHeld;
		await route.continue();
	});
	await page
		.locator('form.new-comment')
		.getByTestId('attach-input')
		.setInputFiles({
			name: 'spec.pdf',
			mimeType: 'application/pdf',
			buffer: Buffer.from('%PDF-1.4\n%%EOF\n')
		});
	await expect(commentBox).toHaveValue(/アップロード中: spec\.pdf/);
	// 切り替えるとプレースホルダがエスケープされて結果を差し込めないので、終わるまで切り替えさせない
	await expect(commentToggle).toBeDisabled();
	await page.getByRole('button', { name: '登録', exact: true }).click();
	await expect(page.getByText('アップロードが終わってから送信してください')).toBeVisible();
	await expect(commentBox).toHaveValue(/アップロード中: spec\.pdf/);
	releaseUpload();
	await expect(commentBox).toHaveValue(/\[spec\.pdf\]\(\/projects\/SHEET\/attachments\//);
	await expect(commentToggle).toBeEnabled();
	await page.unroute('**/projects/SHEET/attachments');
	await page.getByRole('button', { name: '登録', exact: true }).click();
	await expect(page.locator('.markdown').getByText('確認しました')).toBeVisible();
	// 本文の課題キーは、同じタブで開くその課題へのリンクになる（/view が取り込んだ課題の元の Backlog のキーも探して転送する）
	const issueRef = page.locator('.markdown').getByRole('link', { name: 'SHEET-2', exact: true });
	await expect(issueRef).toHaveAttribute('href', '/view/SHEET-2?from=SHEET');
	await expect(issueRef).not.toHaveAttribute('target');
	// モードは localStorage に残るので、後の手順のために見たまま編集へ戻す（登録でたたんだ欄を広げてから）
	await commentBox.click();
	await commentToggle.click();
	await expect(commentToggle).toHaveAttribute('aria-pressed', 'false');
	// 広げた欄は下に固定され、上の添付ファイルの一覧に重なるのでたたむ
	await newComment.getByRole('button', { name: '閉じる' }).click();
	await expect(commentToggle).toBeHidden();
	const attachmentList = page.getByRole('region', { name: '添付ファイル' });
	await expect(attachmentList.getByRole('button', { name: 'spec.pdf', exact: true })).toBeVisible();

	// 1b. 自分の添付を削除できる
	await attachmentList.getByRole('button', { name: 'spec.pdf を削除' }).click();
	const deleteDialog = page.getByRole('alertdialog', { name: '添付ファイルの削除' });
	await expect(deleteDialog).toContainText('「spec.pdf」を削除してよろしいですか？');
	await deleteDialog.getByRole('button', { name: '添付ファイルを削除する' }).click();
	await expect(attachmentList.getByRole('button', { name: 'spec.pdf', exact: true })).toBeHidden();

	// 2. ゲストは他の人が起票した課題もタイムラインで動かせる
	await page.goto('/projects/SHEET/timeline');
	// パンくずの末尾は画面名（課題一覧ではない）
	await expect(
		page.getByRole('navigation', { name: 'パンくずリスト' }).getByText('タイムライン')
	).toBeVisible();
	// 伸縮の取っ手はバーの外側に置く（1 日だけのバーにも出る）
	await expect(page.locator('[data-handle][data-number="1"]')).toHaveCount(2);
	const guestBar2 = page.getByTestId('bar-2');
	await expect(page.locator('[data-handle][data-number="2"]')).toHaveCount(2);
	// 保存が終わる前に再読み込みしない
	const guestSaved = savedResponse(page);
	await dragBy(page, guestBar2, 64);
	await guestSaved;
	await expect(guestBar2).toHaveAttribute('data-start', jstDay(4));
	// 開始日と期限が同じ日のバーも、右の取っ手で期限を延ばせる
	await expect(page.getByTestId('bar-1')).toHaveAttribute('data-due', jstDay(1));
	const endSaved = savedResponse(page);
	await dragBy(page, page.locator('[data-handle="end"][data-number="1"]'), 64);
	await endSaved;
	await expect(page.getByTestId('bar-1')).toHaveAttribute('data-start', jstDay(1));
	await expect(page.getByTestId('bar-1')).toHaveAttribute('data-due', jstDay(3));
	await page.goto('/projects/SHEET/timeline');
	await expect(page.getByTestId('bar-2')).toHaveAttribute('data-start', jstDay(4));

	// 2a. 課題名のクリックで右側のシートに詳細を出し、そこからコメントできる
	await page.getByTestId('open-1').click();
	const sheet = page.getByRole('complementary', { name: 'SHEET-1' });
	await expect(sheet.getByRole('heading', { name: 'ログインできない' })).toBeVisible();
	await expect(page).toHaveURL(/\/projects\/SHEET\/timeline$/);
	await expect(sheet.getByRole('link', { name: '課題詳細を新しいタブで開く' })).toHaveAttribute(
		'href',
		'/projects/SHEET/issues/1'
	);
	const sheetComment = sheet.getByRole('textbox', { name: 'コメントを追加' });
	await expect(sheetComment).toHaveAttribute('contenteditable', 'true');
	await sheetComment.fill('シートからのコメント');
	await sheet.getByRole('button', { name: '登録', exact: true }).click();
	await expect(sheet.getByText('シートからのコメント')).toBeVisible();
	// 見出しの横の「編集」でタイトル・本文の入力欄が出て、変えずに「キャンセル」すればそのまま閉じる
	await sheet.getByRole('button', { name: '編集', exact: true }).click();
	// 既存の本文がそのままエディタに読み込まれる
	await expect(sheet.getByRole('textbox', { name: '本文' })).toHaveAttribute(
		'contenteditable',
		'true'
	);
	await expect(sheet.getByRole('textbox', { name: '本文' }).locator('strong')).toHaveText('強調');
	await sheet
		.getByRole('region', { name: 'タイトル・本文の編集' })
		.getByRole('button', { name: 'キャンセル' })
		.click();
	await expect(sheet.getByRole('textbox', { name: '本文' })).toBeHidden();
	await sheet.getByRole('button', { name: '閉じる' }).click();
	await expect(sheet).toBeHidden();
	// バーのクリックでも開く
	await page.getByTestId('bar-1').click();
	await expect(sheet).toBeVisible();
	await expect(page).toHaveURL(/\/projects\/SHEET\/timeline$/);
	await page.keyboard.press('Escape');
	await expect(sheet).toBeHidden();

	// 2b. シートで保存するのは変えた項目だけ。開いた後にほかで変わった項目を、表示していた古い値で戻さない
	// 動かすバーがシートに隠れないよう、SHEET-2 の開始日から表示する
	await page.goto(`/projects/SHEET/timeline?from=${jstDay(4)}`);
	const sheet2 = page.getByRole('complementary', { name: 'SHEET-2' });
	// カスタム絵文字のない課題では、取りにいくのは詳細だけ（コメントのリアクションのピッカーを開くまで一覧は取らない）
	await expectIssueQueries(
		page,
		() => page.getByTestId('open-2').click(),
		sheet2.getByRole('textbox', { name: 'コメントを追加' }),
		['getIssueDetail']
	);
	await sheet2.getByLabel('開始日').fill(jstDay(5));
	await sheet2.getByRole('button', { name: '保存' }).click();
	await expect(page.getByTestId('bar-2')).toHaveAttribute('data-start', jstDay(5));
	// 一度保存した項目も、その後タイムラインで動かした値を表示する
	const moved2 = savedResponse(page);
	await dragBy(page, page.getByTestId('bar-2'), -32);
	await moved2;
	await expect(sheet2.getByLabel('開始日')).toHaveValue(jstDay(4));
	// 別のタブで優先度を変えても、シートは古い優先度のまま
	const other = await page.context().newPage();
	await other.goto('/projects/SHEET/issues/2');
	await other.getByLabel('優先度').selectOption({ label: '緊急' });
	await other.getByRole('button', { name: '保存' }).click();
	await expect(other.getByText('保存しました')).toBeVisible();
	await other.close();
	await sheet2.getByLabel('完了理由').selectOption({ label: '対応済み' });
	await sheet2.getByRole('button', { name: '保存' }).click();
	await expect(sheet2.getByLabel('優先度').locator('option:checked')).toHaveText('緊急');
	await page.goto('/projects/SHEET/issues/2');
	await expect(page.getByLabel('優先度').locator('option:checked')).toHaveText('緊急');
	await expect(page.getByLabel('完了理由').locator('option:checked')).toHaveText('対応済み');
	await expect(page.getByLabel('開始日')).toHaveValue(jstDay(4));

	// 2c. 文字サイズ「特大」ではカレンダーを標準の 1.5 倍にし（1 日 = 48px）、ドラッグは拡大後の幅で日数に換算する
	await page.evaluate(() => localStorage.setItem('font-size', 'xlarge'));
	await page.goto(`/projects/SHEET/timeline?from=${jstDay(4)}`);
	await expect
		.poll(async () => (await page.locator(`.days [data-date="${jstDay(4)}"]`).boundingBox())?.width)
		.toBe(48);
	const movedLarge = savedResponse(page);
	await dragBy(page, page.getByTestId('bar-2'), 144);
	await movedLarge;
	await expect(page.getByTestId('bar-2')).toHaveAttribute('data-start', jstDay(7));
	await page.evaluate(() => localStorage.removeItem('font-size'));
});

// 課題の詳細の下に固定したコメント欄。クリック（フォーカス）で広がり、コメントと一部の属性の変更を 1 回の「登録」
// （1 リクエスト）で送る。右の属性カードはそのまま残る
test('画面下のコメント欄で、コメントと属性の変更を 1 回で登録する', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'BAR', '笹システム');
	// 画面がスクロールするよう、本文を長くする
	await createIssue(page, 'BAR', '帳票が出ない', {
		description: Array.from({ length: 60 }, (_, i) => `${i + 1} 行目`).join('\n\n')
	});
	await createIssue(page, 'BAR', '検索が遅い');
	await createIssue(page, 'BAR', '通知が届かない');
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/projects/BAR/issues/1');
	const bar = page.locator('form.new-comment');
	const box = bar.getByRole('textbox', { name: 'コメントを追加' });
	const barStatus = bar.getByLabel('ステータス');
	const register = bar.getByRole('button', { name: '登録', exact: true });
	const attrs = page.locator('#issue-attributes-page');
	const cardStatus = attrs.getByLabel('ステータス').locator('option:checked');
	const posted = (text: string) =>
		page.locator('article.comment:not(.pending)').filter({ hasText: text });
	const remote: string[] = [];
	page.on('request', (r) => {
		const m = new URL(r.url()).pathname.match(/\/_app\/remote\/[^/]+\/(\w+)$/);
		if (m) remote.push(m[1]);
	});

	// 1. たたんだ欄は 1 行で、スクロールしても画面の下に見える。右の属性の列には重ならない
	await expect(box).toHaveAttribute('contenteditable', 'true');
	await expect(bar.getByText('コメント（@を入力してメンバーに通知）')).toBeVisible();
	await expect(barStatus).toHaveCount(0);
	await expect(register).toHaveCount(0);
	expect(
		await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)
	).toBeGreaterThan(1000);
	await page.evaluate(() => window.scrollTo(0, 0));
	await expect(bar).toBeInViewport({ ratio: 1 });
	const barBox = (await bar.boundingBox())!;
	const sideBox = (await page.locator('aside.side').boundingBox())!;
	expect(barBox.x + barBox.width).toBeLessThanOrEqual(sideBox.x);
	expect(barBox.height).toBeLessThan(120);

	// 2. クリックで広がり（属性の欄と「登録」「閉じる」）、「閉じる」でたたむ
	await box.click();
	for (const label of ['ステータス', '担当者', 'マイルストーン', '完了理由', '開始日', '期限日'])
		await expect(bar.getByText(label, { exact: true })).toBeVisible();
	await expect(bar.getByLabel('予定時間')).toBeVisible();
	await expect(bar.getByLabel('実績時間')).toBeVisible();
	await expect(register).toBeVisible();
	await bar.getByRole('button', { name: '閉じる' }).click();
	await expect(barStatus).toHaveCount(0);
	await expect(register).toHaveCount(0);
	// たたんでもフォーカスは欄の中に残り、欄は開き直さない
	await expect(bar.locator(':focus')).toHaveCount(1);
	await expect(barStatus).toHaveCount(0);
	// たたんだ欄の「属性の変更」・余白を押しても、エディタを押したときと同じく広がってエディタに入力できる
	const hint = bar.getByRole('button', { name: '属性の変更' });
	await hint.click();
	await expect(barStatus).toBeVisible();
	await expect(box).toBeFocused();
	await expect(hint).toHaveCount(0);
	await bar.getByRole('button', { name: '閉じる' }).click();
	await expect(hint).toBeVisible();
	await bar.click({ position: { x: barBox.width / 2, y: 3 } });
	await expect(barStatus).toBeVisible();
	await expect(box).toBeFocused();
	await bar.getByRole('button', { name: '閉じる' }).click();
	await expect(barStatus).toHaveCount(0);

	// 3. どちらも空で「登録」すると、送らずに欄で知らせる
	await box.click();
	remote.length = 0;
	await register.click();
	await expect(bar.getByText('コメントを入力するか、属性を変更してください')).toBeVisible();
	await expect(box).toBeFocused();
	expect(remote).toEqual([]);

	// 4. ステータスと担当者を変えてコメントを書き「登録」→ 送るのは 1 回だけ。右の属性カードにも出て、欄はたたまれて空になる
	await barStatus.selectOption({ label: '進行中' });
	await bar.locator('summary', { has: page.locator('#bar-page-assignee-value') }).click();
	await bar.getByRole('checkbox', { name: '管理者', exact: true }).check();
	await page.keyboard.press('Escape');
	await box.click();
	await page.keyboard.type('着手しました');
	await expect(bar.getByText('コメントを入力するか、属性を変更してください')).toBeHidden();
	remote.length = 0;
	await register.click();
	await expect(posted('着手しました')).toBeVisible();
	await expect(page.getByText('保存しました')).toBeVisible();
	await expect(cardStatus).toHaveText('進行中');
	await expect(attrs.locator('#issue-assignee-page-value')).toHaveText('管理者');
	await expect(barStatus).toHaveCount(0);
	await expect(box).toHaveText('');
	await page.waitForTimeout(300);
	expect(remote).toEqual(['postActivity']);
	const [withChanges] = await d1Local(
		`select body, changes from comment where issue_id = ${issueIdSql('BAR', 1)} order by created_at desc limit 1`
	);
	expect(withChanges.body).toBe('着手しました');
	expect(String(withChanges.changes)).toContain('"field":"status"');

	// 5. コメントだけ・ステータスだけでも登録できる
	await box.click();
	await page.keyboard.type('コメントだけ');
	await register.click();
	await expect(posted('コメントだけ')).toBeVisible();
	await expect(barStatus).toHaveCount(0);
	await box.click();
	await barStatus.selectOption({ label: 'レビュー' });
	await register.click();
	await expect(cardStatus).toHaveText('レビュー');
	await expect(barStatus).toHaveCount(0);

	// 5b. ⌘+Enter で送っている間に打ち始めた次のコメントは消さず、欄も開いたまま
	const held = await holdRequests(page, /\/postActivity$/);
	await box.click();
	await page.keyboard.type('送っている間に打つ前');
	await box.press('ControlOrMeta+Enter');
	await held.requested;
	await page.keyboard.type('次のコメント');
	await held.release();
	await expect(posted('送っている間に打つ前')).toBeVisible();
	await expect(box).toHaveText('次のコメント');
	await expect(register).toBeVisible();
	// ⌘+Enter で送ってたたんだ欄は、フォーカスが残ったままでも、クリックで広がる
	await box.press('ControlOrMeta+Enter');
	await expect(posted('次のコメント')).toBeVisible();
	await expect(register).toHaveCount(0);
	await expect(box).toBeFocused();
	await box.click();
	await expect(register).toBeVisible();
	await bar.getByRole('button', { name: '閉じる' }).click();
	// たたんだ欄の添付ボタンは、押して離したときに欄が広がっても押せる
	const chooser = page.waitForEvent('filechooser');
	await bar.getByRole('button', { name: 'ファイルを添付' }).click();
	await chooser;
	await expect(register).toBeVisible();
	await bar.getByRole('button', { name: '閉じる' }).click();

	// 6. 開いたまま右の属性カードで保存した値を、下の欄が戻さない（欄の属性は今の値から始め直す）
	await box.click();
	await barStatus.selectOption({ label: '完了' });
	await attrs.getByLabel('ステータス').selectOption({ label: '進行中' });
	await attrs.getByRole('button', { name: '保存', exact: true }).click();
	await expect(barStatus.locator('option:checked')).toHaveText('進行中');
	await box.click();
	await page.keyboard.type('カードで保存した後のコメント');
	await register.click();
	await expect(posted('カードで保存した後のコメント')).toBeVisible();
	await expect(cardStatus).toHaveText('進行中');
	const [afterCard] = await d1Local(`select status from issue where id = ${issueIdSql('BAR', 1)}`);
	expect(afterCard.status).toBe('in_progress');

	// 7. タイトル・本文の編集中に下の欄で登録しても、編集中の文は残る。右の属性カードには新しい値が出る
	await page.getByRole('button', { name: '編集', exact: true }).click();
	const region = page.getByRole('region', { name: 'タイトル・本文の編集' });
	const titleBox = region.getByRole('textbox', { name: 'タイトル' });
	const bodyBox = region.getByRole('textbox', { name: '本文' });
	await titleBox.fill('編集中のタイトル');
	await expect(bodyBox).toHaveAttribute('contenteditable', 'true');
	await bodyBox.click();
	await page.keyboard.press('ControlOrMeta+End');
	await page.keyboard.type('編集中の本文');
	await box.click();
	await barStatus.selectOption({ label: '完了' });
	await register.click();
	await expect(cardStatus).toHaveText('完了');
	await expect(barStatus).toHaveCount(0);
	await expect(titleBox).toHaveValue('編集中のタイトル');
	await expect(bodyBox).toContainText('編集中の本文');
	// 編集はそのまま保存できる
	await region.getByRole('button', { name: '保存', exact: true }).click();
	await expect(page.locator('section.detail h1')).toHaveText('編集中のタイトル');
	await expect(cardStatus).toHaveText('完了');

	// 8. 失敗したら（通信が切れた）、欄は開いたままでコメントと選んだ属性が残る。もう一度押せば送れる
	// （5xx の応答は E2E の見張りが問題として数えるので、通信を切る）
	await page.route(/\/postActivity$/, (route) => route.abort('failed'), { times: 1 });
	await box.click();
	await page.keyboard.type('届かなかったコメント');
	await barStatus.selectOption({ label: '進行中' });
	await register.click();
	await expect(
		page.getByText('エラーが発生しました。時間をおいて再度お試しください')
	).toBeVisible();
	await expect(barStatus.locator('option:checked')).toHaveText('進行中');
	await expect(box).toHaveText('届かなかったコメント');
	await expect(page.locator('article.comment.pending')).toHaveCount(0);
	await register.click();
	await expect(posted('届かなかったコメント')).toBeVisible();
	await expect(cardStatus).toHaveText('進行中');
	// 送っている間に打ち足して失敗したら、送ったコメントをエディタに戻し、打ち足した分も残す
	let cut!: () => void;
	const cutting = new Promise<void>((r) => (cut = r));
	const sending = page.waitForRequest(/\/postActivity$/);
	await page.route(/\/postActivity$/, (route) => cutting.then(() => route.abort('failed')), {
		times: 1
	});
	await box.click();
	await page.keyboard.type('切れたコメント');
	await box.press('ControlOrMeta+Enter');
	await sending;
	await page.keyboard.type('打ち足した分');
	cut();
	await expect(page.locator('article.comment.pending')).toHaveCount(0);
	await expect(box).toContainText('切れたコメント');
	await expect(box).toContainText('打ち足した分');
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.press('Backspace');
	await expect(box).toHaveText('');
	await bar.getByRole('button', { name: '閉じる' }).click();

	// 8b. 低い画面でも、広げた欄（長いコメント）は画面に収まり、担当者とメンションの候補は画面の中に出る。
	// 属性をエディタの下に並べる幅（1280）と、右に並べる幅（1600）で確かめる
	const mentionMenu = page.getByRole('listbox', { name: 'メンションする人' });
	const mentionOption = mentionMenu.getByRole('option', { name: '管理者' });
	/**
	 * 長いコメントを打って @ の候補を出し、候補・欄・担当者の選択肢が画面に収まることを確かめる。
	 * 候補はこのプロジェクトでは 1 人で短いので、下に入りきらない向きに出さないこと（上に出すこと）も確かめる
	 */
	const expectBarFits = async (form: typeof bar, editor: typeof box, assigneeId: string) => {
		await editor.click();
		for (let i = 1; i <= 12; i++) {
			await page.keyboard.type(`${i} 行目`);
			await page.keyboard.press('Enter');
		}
		await page.keyboard.type('@管理');
		await expect(mentionOption).toBeInViewport({ ratio: 1 });
		// 打っている行の下に候補の最大の高さ（260px）が入らなければ、行の上に出す
		const line = (await editor.getByText('@管理').boundingBox())!;
		const menu = (await mentionMenu.boundingBox())!;
		if (700 - (line.y + line.height) < 268) {
			expect(menu.y + menu.height).toBeLessThanOrEqual(line.y + 1);
		} else {
			expect(menu.y).toBeGreaterThanOrEqual(line.y + line.height - 1);
		}
		await page.keyboard.press('Escape');
		await expect(mentionOption).toHaveCount(0);
		// 上のバー（高さ 48px）の下から画面の下まで（sticky の位置は小数になるので 1px 未満のずれは許す）
		const b = (await form.boundingBox())!;
		expect(b.y).toBeGreaterThanOrEqual(48);
		expect(b.y + b.height).toBeLessThanOrEqual(700 + 1);
		const assignee = form.locator('summary', { has: page.locator(`#${assigneeId}-value`) });
		await assignee.click();
		const option = form.getByRole('checkbox', { name: '管理者', exact: true });
		await expect(option).toBeInViewport({ ratio: 1 });
		// 欄は画面の下にあるので、担当者の選択肢は上に開く
		expect((await option.boundingBox())!.y).toBeLessThan((await assignee.boundingBox())!.y);
		await assignee.click();
		await editor.click();
		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.press('Backspace');
		await expect(editor).toHaveText('');
	};
	for (const width of [1280, 1600]) {
		await page.setViewportSize({ width, height: 700 });
		await expectBarFits(bar, box, 'bar-page-assignee');
		await bar.getByRole('button', { name: '閉じる' }).click();
	}
	await page.setViewportSize({ width: 1280, height: 800 });

	// 9. ボードのシート: 課題 A（BAR-2）に書きかけて B（BAR-3）に切り替えると、B の欄は B の値から始まり、
	// A の書きかけは A の下書きに残る。シートで登録すると、ボードのカードも動く（onsaved）
	await page.goto('/projects/BAR/board');
	const sheetA = page.getByRole('complementary', { name: 'BAR-2' });
	const barA = sheetA.locator('form.new-comment');
	await page.getByTestId('card-2').click();
	await expect(barA.getByRole('textbox', { name: 'コメントを追加' })).toHaveAttribute(
		'contenteditable',
		'true'
	);
	await barA.getByRole('textbox', { name: 'コメントを追加' }).click();
	await page.keyboard.type('A の書きかけ');
	await barA.getByLabel('ステータス').selectOption({ label: '完了' });
	await page.getByTestId('card-3').click();
	const sheetB = page.getByRole('complementary', { name: 'BAR-3' });
	const barB = sheetB.locator('form.new-comment');
	const boxB = barB.getByRole('textbox', { name: 'コメントを追加' });
	await expect(boxB).toHaveAttribute('contenteditable', 'true');
	await expect(boxB).toHaveText('');
	await expect(barB.getByLabel('ステータス')).toHaveCount(0);
	await boxB.click();
	await expect(barB.getByLabel('ステータス').locator('option:checked')).toHaveText('未着手');
	// シートでも、低い画面で欄が収まり、メンションと担当者の候補は画面の中に出る
	await page.setViewportSize({ width: 1280, height: 700 });
	await expectBarFits(barB, boxB, 'bar-sheet-assignee');
	await page.setViewportSize({ width: 1280, height: 800 });
	await barB.getByLabel('ステータス').selectOption({ label: '進行中' });
	await barB.getByRole('button', { name: '登録', exact: true }).click();
	await expect(page.getByTestId('column-in_progress').getByTestId('card-3')).toBeVisible();
	await expect(page.getByTestId('column-todo').getByTestId('card-2')).toBeVisible();
	// A に戻ると、書きかけを復元できる
	await page.getByTestId('card-2').click();
	const banner = barA.getByRole('status').filter({ hasText: '保存されていない入力があります' });
	await banner.getByRole('button', { name: '復元する' }).click();
	await expect(barA.getByRole('textbox', { name: 'コメントを追加' })).toHaveText('A の書きかけ');
});

// 幅のある画面の下のコメント欄。たたんだ欄でも広げた欄と同じ列に「属性の変更」を置き、広げてもエディタの幅を変えない。
// 広げた欄のエディタは、右の属性の下端（予定時間・実績時間の欄の下）まで伸ばす
test('広い画面の下のコメント欄は、広げてもエディタの幅が変わらず、下端が属性の欄と揃う', async ({
	page
}) => {
	await login(page, ADMIN);
	await createProject(page, 'WIDE', '広い画面');
	await createIssue(page, 'WIDE', '幅を測る');
	await page.setViewportSize({ width: 1800, height: 1000 });
	const bar = page.locator('form.new-comment');
	const editor = bar.locator('.bar-editor');
	const box = bar.getByRole('textbox', { name: 'コメントを追加' });
	await expect(bar).toHaveClass(/\bwide\b/);
	// 見たままのエディタが出るまで待つ（先に出る textarea をつかむと、エディタと入れ替わって隠れた textarea を押し続ける）
	await expect(box).toHaveAttribute('contenteditable', 'true');
	const collapsed = (await editor.boundingBox())!;
	// 「属性の変更」は右の列の右端に寄せる（広げた欄の属性・「登録」の右端と揃う）
	const hintRight = await bar.getByRole('button', { name: '属性の変更' }).evaluate((b) => {
		const r = document.createRange();
		r.selectNodeContents(b);
		return r.getBoundingClientRect().right;
	});
	const main = (await bar.locator('.bar-main').boundingBox())!;
	expect(hintRight).toBeCloseTo(main.x + main.width, 0);

	await box.click();
	const lastField = bar.getByLabel('実績時間');
	await expect(lastField).toBeVisible();
	const open = (await editor.boundingBox())!;
	expect(open.x).toBeCloseTo(collapsed.x, 0);
	expect(open.width).toBeCloseTo(collapsed.width, 0);
	const bottomOf = async () => {
		const b = (await lastField.boundingBox())!;
		return b.y + b.height;
	};
	expect(open.y + open.height).toBeCloseTo(await bottomOf(), 0);

	// Markdown ソースのままの編集でも、画面が低くて入力の上限が低いときも揃える
	await bar.getByRole('button', { name: 'Markdown ソースのまま編集' }).click();
	await expect(bar.locator('textarea')).toBeVisible();
	await page.setViewportSize({ width: 1800, height: 600 });
	const source = (await editor.boundingBox())!;
	expect(source.y + source.height).toBeCloseTo(await bottomOf(), 0);
	expect(source.width).toBeCloseTo(collapsed.width, 0);
});

// 下の欄でコメントと属性の変更を一緒に登録すると、コメントの項目 1 つに変更の一覧も出る
test('コメントと属性の変更は 1 つの項目で出て、消すと変更だけが残る', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'ONE', '若松システム');
	await createIssue(page, 'ONE', '一覧が崩れる');
	await page.goto('/projects/ONE/issues/1');
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
	const bar = page.locator('form.new-comment');
	const box = bar.getByRole('textbox', { name: 'コメントを追加' });
	await expect(box).toHaveAttribute('contenteditable', 'true');
	const comments = page.locator('article.entry.comment:not(.pending)');
	const changes = page.locator('article.entry.change');
	// 先に属性だけを変えて、変更だけの項目を 1 つ作る（「コメントのみ表示」の切り替えは変更履歴があるときに出る）
	await box.click();
	await bar.getByLabel('ステータス').selectOption({ label: 'レビュー' });
	await bar.getByRole('button', { name: '登録', exact: true }).click();
	await expect(changes).toHaveCount(1);
	await box.click();
	await bar.getByLabel('ステータス').selectOption({ label: '進行中' });
	await box.click();
	await page.keyboard.type('着手します');
	await bar.getByRole('button', { name: '登録', exact: true }).click();

	// コメントの項目が 1 つ増え、変更の一覧と本文が入っている。変更だけの項目は増えない
	const entry = comments.filter({ hasText: '着手します' });
	await expect(entry).toHaveCount(1);
	await expect(entry.locator('ul.change-list')).toContainText('ステータス');
	await expect(entry.locator('ul.change-list')).toContainText('進行中');
	await expect(changes).toHaveCount(1);

	// 「コメントのみ表示」でも変更の一覧が出る
	await page.getByRole('button', { name: 'コメントのみ表示' }).click();
	await expect(changes).toHaveCount(0);
	await expect(entry.locator('ul.change-list')).toContainText('ステータス');
	await page.getByRole('button', { name: 'すべて表示' }).click();

	// リアクション・引用・URLのコピーが使える
	await entry.getByLabel('リアクションを追加').first().click();
	const reacted = page.waitForResponse((r) => r.url().includes('/reactToComment'));
	await entry
		.getByRole('group', { name: 'リアクション' })
		.getByRole('button', { name: '🎉' })
		.click();
	await reacted;
	await expect(entry.locator('button.reaction', { hasText: '🎉' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await entry.getByRole('button', { name: '引用' }).click();
	await expect(box).toContainText('着手します');
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.press('Backspace');
	await bar.getByRole('button', { name: '閉じる' }).click();
	await entry.getByLabel('コメントの操作').click();
	await entry.getByRole('button', { name: 'URLをコピー' }).click();
	await expect(page.getByText('コピーしました')).toBeVisible();

	// 消すと、同じ位置に変更だけの項目が残る
	await entry.getByRole('button', { name: 'コメントを削除' }).click();
	await page.getByRole('button', { name: 'コメントを削除する' }).click();
	await expect(comments.filter({ hasText: '着手します' })).toHaveCount(0);
	await expect(changes).toHaveCount(2);
	await expect(changes.nth(1).locator('ul.change-list')).toContainText('ステータス');
	await expect(changes.nth(1).locator('ul.change-list')).toContainText('進行中');
});

// 保存していないタイトル・本文の入力はブラウザ（localStorage）に残し、次に開いたときに帯で復元を勧める
test('タイトル・本文の編集は保存せずに離れても、次に開いたときに復元できる', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'DRAFT', '梨システム');
	await createIssue(page, 'DRAFT', 'ログインできない', { start: jstDay(0), due: jstDay(1) });
	await createIssue(page, 'DRAFT', 'ログイン画面の文言修正', { parent: 1 });
	await page.goto('/projects/DRAFT/issues/1');
	const heading = page.locator('section.detail h1');
	const originalTitle = (await heading.textContent())!.trim();
	const editButton = page.getByRole('button', { name: '編集', exact: true });
	const region = page.getByRole('region', { name: 'タイトル・本文の編集' });
	const titleBox = region.getByRole('textbox', { name: 'タイトル' });
	const body = region.getByRole('textbox', { name: '本文' });
	const banner = page.getByRole('status').filter({ hasText: '保存されていない入力があります' });
	/** 再読み込みして、帯を出すかどうかが決まるまで待つ */
	const reload = async () => {
		await page.reload();
		await page.waitForLoadState('networkidle');
	};

	// 打ってすぐ（書き込みを待たずに）再読み込みしても残る
	await editButton.click();
	await titleBox.fill('復元するタイトル');
	await expect(body).toHaveAttribute('contenteditable', 'true');
	await body.click();
	await page.keyboard.press('ControlOrMeta+End');
	await page.keyboard.type('復元する本文');
	await reload();
	await expect(banner).toBeVisible();
	await expect(heading).toHaveText(originalTitle);
	await banner.getByRole('button', { name: '復元する' }).click();
	await expect(banner).toBeHidden();
	await expect(titleBox).toHaveValue('復元するタイトル');
	await expect(titleBox).toBeFocused();
	await expect(body).toContainText('復元する本文');
	// 保存すると消え、再読み込みしても出ない
	await region.getByRole('button', { name: '保存', exact: true }).click();
	await expect(heading).toHaveText('復元するタイトル');
	await reload();
	await expect(heading).toHaveText('復元するタイトル');
	await expect(banner).toBeHidden();

	// 帯を選ばずに「編集」で打って元に戻しても、前の入力は消さない（キャンセルすると帯が戻る）
	await editButton.click();
	await titleBox.fill('破棄するタイトル');
	await reload();
	await expect(banner).toBeVisible();
	await editButton.click();
	await titleBox.fill('打って');
	await titleBox.fill('復元するタイトル');
	await region.getByRole('button', { name: 'キャンセル' }).click();
	await expect(banner).toBeVisible();
	await reload();
	await expect(banner).toBeVisible();

	// 帯の「破棄する」で消える
	await banner.getByRole('button', { name: '破棄する' }).click();
	await expect(banner).toBeHidden();
	await expect(editButton).toBeFocused();
	await reload();
	await expect(banner).toBeHidden();

	// 下書きの後にほかの人がタイトル・本文を変えていたら、帯で知らせる。
	// 復元しても、下書きで変えていない本文はほかの人の変更のままにする（保存で戻さない）
	await editButton.click();
	await titleBox.fill('古い下書き');
	await reload();
	await expect(banner).toBeVisible();
	await expect(banner).not.toContainText('ほかの人');
	await d1Local(
		`update issue set title = 'ほかの人が変えた', description = 'ほかの人の本文' where id = ${issueIdSql('DRAFT', 1)}`
	);
	await reload();
	await expect(heading).toHaveText('ほかの人が変えた');
	await expect(banner).toContainText('この後に、ほかの人がタイトル・本文を変えています');
	await banner.getByRole('button', { name: '復元する' }).click();
	await expect(titleBox).toHaveValue('古い下書き');
	await expect(page.locator('textarea#issue-description')).toHaveValue('ほかの人の本文');
	await region.getByRole('button', { name: 'キャンセル' }).click();
	await page
		.getByRole('alertdialog', { name: 'タイトル・本文の変更を破棄しますか？' })
		.getByRole('button', { name: '破棄する' })
		.click();
	await expect(region).toBeHidden();

	// 課題のページで編集中に別の課題へ移って戻ると、編集は閉じて帯が出る
	// （編集を始めたときの値で入力欄を開き直さない）
	await editButton.click();
	await titleBox.fill('移る前の下書き');
	await page
		.getByRole('region', { name: '子課題' })
		.getByRole('link', { name: 'ログイン画面の文言修正' })
		.click();
	await expect(page).not.toHaveURL(/\/issues\/1$/);
	// 移った先の課題が出てから戻る（出る前に戻ると、課題 1 のページを離れていない）
	await expect(page.getByRole('heading', { name: 'ログイン画面の文言修正' })).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL(/\/projects\/DRAFT\/issues\/1$/);
	// 帯が出る（課題を読み終えた）後に、入力欄が開いていないことを確かめる
	await expect(banner).toBeVisible();
	await expect(region).toBeHidden();
	await banner.getByRole('button', { name: '破棄する' }).click();
	await expect(banner).toBeHidden();

	// シートで編集中に閉じても残り、開き直すと帯が出る
	await page.goto('/projects/DRAFT/timeline');
	await page.getByTestId('bar-1').click();
	const sheet = page.getByRole('complementary', { name: 'DRAFT-1' });
	await sheet.getByRole('button', { name: '編集', exact: true }).click();
	await sheet
		.getByRole('region', { name: 'タイトル・本文の編集' })
		.getByRole('textbox', { name: 'タイトル' })
		.fill('シートの下書き');
	await sheet.getByRole('button', { name: '閉じる' }).click();
	await expect(sheet).toBeHidden();
	await page.getByTestId('bar-1').click();
	const sheetBanner = sheet
		.getByRole('status')
		.filter({ hasText: '保存されていない入力があります' });
	await expect(sheetBanner).toBeVisible();
	await sheetBanner.getByRole('button', { name: '破棄する' }).click();
	await expect(sheetBanner).toBeHidden();
});

test('起票の添付（ドロップ・アップロード中）・ダウンロードと、タイムラインで日付を調整する', async ({
	page,
	newPage
}) => {
	// 準備: 管理者がプロジェクトにゲストを招待し（メンションの相手）、日付のない課題を起票する
	await login(page, ADMIN);
	await createProject(page, 'TIMELINE', '紅葉システム');
	const guestUrl = await invite(page, 'guest2@example.com', 'guest', '紅葉システム');
	await acceptInvite(await newPage(), guestUrl, '顧客 次郎');
	await createIssue(page, 'TIMELINE', 'ログインできない');

	await page.goto('/projects/TIMELINE/issues/new');
	await page.getByLabel('タイトル').fill('トップページ改修');
	// 見たまま編集でも @ 補完でメンションできる
	const mentionBody = page.getByRole('textbox', { name: '本文' });
	await expect(mentionBody).toHaveAttribute('contenteditable', 'true');
	await page.getByLabel('タイトル').focus();
	await page.keyboard.press('Tab');
	await expect(mentionBody).toBeFocused();
	await page.keyboard.type('@顧客');
	await page
		.getByRole('listbox', { name: 'メンションする人' })
		.getByRole('option', { name: '顧客 次郎' })
		.click();
	await page.keyboard.type('お願いします');
	await expect(mentionBody.locator('.mention')).toHaveText('@顧客 次郎');
	await expect(page.locator('textarea[name="description"]')).toHaveValue(
		/^@\[顧客 次郎\]\(user:[0-9a-f-]{36}\) お願いします$/
	);
	// 確認できたら本文を消してから起票する
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.press('Backspace');
	await expect(page.locator('textarea[name="description"]')).toHaveValue('');
	// 見たまま編集でも、ドロップしたファイルはエディタに添付する（ブラウザがファイルを開かない）
	const descSource = page.locator('textarea[name="description"]');
	const dropAccepted = await mentionBody.evaluate((el, png) => {
		const data = new DataTransfer();
		const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
		data.items.add(new File([bytes], 'drop.png', { type: 'image/png' }));
		const r = el.getBoundingClientRect();
		const init = {
			dataTransfer: data,
			bubbles: true,
			cancelable: true,
			clientX: r.left + 20,
			clientY: r.top + 20
		};
		const over = new DragEvent('dragover', init);
		el.dispatchEvent(over);
		const drop = new DragEvent('drop', init);
		el.dispatchEvent(drop);
		return over.defaultPrevented && drop.defaultPrevented;
	}, PNG.toString('base64'));
	expect(dropAccepted).toBe(true);
	await expect(descSource).toHaveValue(
		/^!\[drop\.png\]\(\/projects\/TIMELINE\/attachments\/[0-9a-f-]{36}\)$/
	);
	// アップロードが終わるまで送信させない。仮の要素は本文（textarea）に入らない
	let releaseDescUpload!: () => void;
	const descUploadHeld = new Promise<void>((r) => (releaseDescUpload = r));
	await page.route('**/projects/TIMELINE/attachments', async (route) => {
		await descUploadHeld;
		await route.continue();
	});
	await page.getByTestId('attach-input').setInputFiles({
		name: 'spec.pdf',
		mimeType: 'application/pdf',
		buffer: SPEC_PDF
	});
	await expect(mentionBody.locator('.upload-placeholder')).toHaveText('アップロード中: spec.pdf');
	await expect(page.getByRole('button', { name: 'Markdown ソースのまま編集' })).toBeDisabled();
	await expect(descSource).not.toHaveValue(/アップロード中/);
	await page.getByRole('button', { name: '起票する' }).first().click();
	await expect(page.getByText('アップロードが終わってから送信してください')).toBeVisible();
	await expect(page.getByRole('heading', { name: 'トップページ改修' })).toBeHidden();
	releaseDescUpload();
	await expect(descSource).toHaveValue(
		/!\[drop\.png\]\(\/projects\/TIMELINE\/attachments\/[0-9a-f-]{36}\)\\?\n\[spec\.pdf\]\(\/projects\/TIMELINE\/attachments\/[0-9a-f-]{36}\)$/
	);
	await expect(mentionBody.locator('.upload-placeholder')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Markdown ソースのまま編集' })).toBeEnabled();
	await page.unroute('**/projects/TIMELINE/attachments');
	await page.getByLabel('開始日').fill(jstDay(0));
	await page.getByLabel('期限日').fill(jstDay(2));
	await page.getByRole('button', { name: '起票する' }).first().click();
	await expect(page.getByRole('heading', { name: 'トップページ改修' })).toBeVisible();
	await expect(page.locator('.markdown img[alt="drop.png"]')).toBeVisible();
	const attachmentsRegion = page.getByRole('region', { name: '添付ファイル' });
	// 画像以外は、リンクではなくボタンで JS からダウンロードする（直接開く扱いだと静的な枠が保存されうる）
	await expect(
		attachmentsRegion.getByRole('button', { name: 'spec.pdf', exact: true })
	).toBeVisible();
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		attachmentsRegion.getByRole('button', { name: 'spec.pdf', exact: true }).click()
	]);
	expect(download.suggestedFilename()).toBe('spec.pdf');
	expect(await readFile((await download.path())!)).toEqual(SPEC_PDF);
	// リンクを直接開く（新しいタブ・Slack に貼ったリンクなど）と、ファイル名とダウンロードのボタンの画面が出る
	const pdfHref = await page.locator('.markdown a', { hasText: 'spec.pdf' }).getAttribute('href');
	expect(pdfHref).toMatch(/^\/projects\/TIMELINE\/attachments\/[0-9a-f-]{36}$/);
	await page.goto(pdfHref!);
	await expect(page.getByRole('heading', { name: 'spec.pdf' })).toBeVisible();
	const [direct] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'ダウンロード' }).click()
	]);
	expect(direct.suggestedFilename()).toBe('spec.pdf');
	expect(await readFile((await direct.path())!)).toEqual(SPEC_PDF);
	await page.goBack();

	// 課題詳細にはプロジェクトのタブがないので、一覧から入る
	await page.goto('/projects/TIMELINE');
	await page.getByRole('link', { name: 'タイムライン' }).click();
	await expect(page).toHaveURL(/\/projects\/TIMELINE\/timeline$/);
	const bar2 = page.getByTestId('bar-2');
	await expect(bar2).toHaveAttribute('data-start', jstDay(0));
	// バーを右へ 2 日（1 日 = 32px）。ドラッグ後に課題詳細へ遷移しない
	const saved2 = savedResponse(page);
	await dragBy(page, bar2, 64);
	await saved2;
	await expect(bar2).toHaveAttribute('data-start', jstDay(2));
	await expect(bar2).toHaveAttribute('data-due', jstDay(4));
	await expect(page).toHaveURL(/\/projects\/TIMELINE\/timeline$/);
	// 日付のない TIMELINE-1 はタイムラインに出さず、案内から課題一覧（日付なしの絞り込み）へ行ける
	await expect(page.getByTestId('bar-1')).toBeHidden();
	const unscheduledHint = page.getByText('開始日と期限日が未設定の課題があります');
	await expect(unscheduledHint).toBeVisible();
	// 一覧は新しいタブで開く
	const [listTab] = await Promise.all([
		page.context().waitForEvent('page'),
		page.getByRole('link', { name: '未設定の課題を一覧で見る' }).click()
	]);
	await expect(listTab).toHaveURL(/\/projects\/TIMELINE\?dates=none$/);
	await expect(page).toHaveURL(/\/projects\/TIMELINE\/timeline$/);
	await expect(listTab.getByRole('link', { name: 'トップページ改修' })).toBeHidden();
	// 課題を開いて日付を入れると、タイムラインに出る
	const issue1Ready = listTab.waitForResponse((r) => r.url().includes('/getIssueDetail'));
	await listTab.getByRole('link', { name: 'ログインできない' }).click();
	await issue1Ready;
	await listTab.getByLabel('開始日').fill(jstDay(1));
	await listTab.getByLabel('期限日').fill(jstDay(1));
	await listTab.getByRole('button', { name: '保存' }).click();
	await expect(listTab.getByText('保存しました')).toBeVisible();
	await listTab.close();
	await page.reload();
	await expect(page.getByTestId('bar-1')).toHaveAttribute('data-start', jstDay(1));
	await expect(page.getByTestId('bar-1')).toHaveAttribute('data-due', jstDay(1));
	await expect(unscheduledHint).toBeHidden();
	// 保存されている
	await page.reload();
	await expect(page.getByTestId('bar-2')).toHaveAttribute('data-start', jstDay(2));
	await expect(page.getByTestId('bar-2')).toHaveAttribute('data-due', jstDay(4));
	await expect(page.getByTestId('bar-1')).toHaveAttribute('data-start', jstDay(1));
	// TIMELINE-1 を TIMELINE-2 より後ろへ動かしても、行はその場で入れ替わらない。読み込み直すと開始日の順に並ぶ
	const rows = () =>
		page
			.locator('[data-testid^="bar-"]')
			.evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
	expect(await rows()).toEqual(['bar-1', 'bar-2']);
	const saved1 = savedResponse(page);
	await dragBy(page, page.getByTestId('bar-1'), 96);
	await saved1;
	await expect(page.getByTestId('bar-1')).toHaveAttribute('data-start', jstDay(4));
	expect(await rows()).toEqual(['bar-1', 'bar-2']);
	await page.reload();
	await expect(page.getByTestId('bar-1')).toHaveAttribute('data-start', jstDay(4));
	expect(await rows()).toEqual(['bar-2', 'bar-1']);
	// グループ切替（なし）
	await page.getByLabel('グルーピング').selectOption('none');
	await expect(page).toHaveURL(/group=none/);
	await expect(page.getByTestId('bar-2')).toBeVisible();
	// 絞り込み: 未完了の TIMELINE-1 は「完了」で消え、「すべて」で戻る
	await page.getByLabel('ステータス').selectOption('done');
	await expect(page.getByTestId('bar-1')).toBeHidden();
	await page.getByLabel('ステータス').selectOption('');
	await expect(page.getByTestId('bar-1')).toBeVisible();
	// 開始日を選ぶと、その日から表示する
	await page.getByLabel('開始日').fill(jstDay(1));
	await expect(page).toHaveURL(new RegExp(`from=${jstDay(1)}`));
	await expect(page.locator('.days [data-date]').first()).toHaveAttribute('data-date', jstDay(1));
});

// 起票していない入力も、次に起票画面を開いたときに帯で復元を勧める。子課題の追加とは別に扱う
test('書きかけの起票は、次に起票画面を開いたときに復元できる', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'NEWDRAFT', '藤システム');
	await createIssue(page, 'NEWDRAFT', 'ログインできない');
	const banner = page.getByRole('status').filter({ hasText: '保存されていない入力があります' });
	const title = page.getByRole('textbox', { name: 'タイトル' });
	const body = page.getByRole('textbox', { name: '本文' });
	const open = async (url: string) => {
		await page.goto(url);
		await page.waitForLoadState('networkidle');
	};

	await open('/projects/NEWDRAFT/issues/new');
	await expect(banner).toBeHidden();
	await title.fill('書きかけの課題');
	await expect(body).toHaveAttribute('contenteditable', 'true');
	await body.click();
	await page.keyboard.type('書きかけの本文');
	await open('/projects/NEWDRAFT/issues/new');
	await expect(banner).toBeVisible();
	// 子課題の追加の画面では出さない
	await open('/projects/NEWDRAFT/issues/new?parent=1');
	await expect(banner).toBeHidden();

	// 帯を選ばずに属性や種別を変えても、前の入力は消さない
	await open('/projects/NEWDRAFT/issues/new');
	await page.getByLabel('優先度').selectOption('high');
	await page.getByLabel('種別').selectOption({ label: 'バグ' });
	await open('/projects/NEWDRAFT/issues/new');
	await expect(banner).toBeVisible();
	await banner.getByRole('button', { name: '復元する' }).click();
	await expect(banner).toBeHidden();
	await expect(title).toHaveValue('書きかけの課題');
	await expect(body).toContainText('書きかけの本文');
	await expect(title).toBeFocused();
	// 起票すると消え、もう一度開いても出ない
	await page.getByRole('button', { name: '起票する' }).first().click();
	await expect(page.getByRole('heading', { name: '書きかけの課題' })).toBeVisible();
	await open('/projects/NEWDRAFT/issues/new');
	await expect(banner).toBeHidden();

	// セッションが切れていて起票できなかったら（ログイン画面へ移る）、バックアップを残す
	await title.fill('ログインし直す前の課題');
	await page.context().clearCookies();
	await page.getByRole('button', { name: '起票する' }).first().click();
	await expect(page).toHaveURL(/\/login/);
	await login(page, ADMIN);
	await open('/projects/NEWDRAFT/issues/new');
	await expect(banner).toBeVisible();
	await banner.getByRole('button', { name: '破棄する' }).click();
	await expect(title).toBeFocused();

	// 子課題の追加から（同じ画面のまま）新規課題へ移っても、入力を持ち越さない。
	// 子課題の追加の入力はそちらのバックアップに残る。今は直接移るリンクがないので、アプリの中に置いて押す
	await open('/projects/NEWDRAFT/issues/new?parent=1');
	await title.fill('子課題の下書き');
	await page.getByLabel('優先度').selectOption('high');
	await page
		.locator('form')
		.first()
		.evaluate((form) => {
			const a = Object.assign(document.createElement('a'), {
				href: '/projects/NEWDRAFT/issues/new'
			});
			form.before(a);
			a.click();
		});
	await expect(page).toHaveURL(/\/issues\/new$/);
	await expect(page.getByRole('heading', { name: '新規課題' })).toBeVisible();
	await expect(title).toHaveValue('');
	await expect(page.getByLabel('優先度')).toHaveValue('medium');
	await expect(banner).toBeHidden();
	await page.goBack();
	await expect(page.getByRole('heading', { name: /子課題を追加/ })).toBeVisible();
	await expect(banner).toBeVisible();
	await banner.getByRole('button', { name: '破棄する' }).click();
});

// コメント・変更履歴は新しいものだけが課題の詳細と一緒に届く（それぞれ 21 件。コメントの多い課題でも、開くたびの
// D1 の読み取りと CPU 時間が増えない）。件数は数えて出し、以前のものは開いたとき・リンク先が以前のものにあるときに取る
test('コメントの多い課題は新しいものだけを取り、以前のものは開いたときに取る', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'MANY', '榎システム');
	await createIssue(page, 'MANY', 'コメントの多い課題');
	const path = new URL(page.url()).pathname;
	const [{ id: issueId }] = await d1Local(`select ${issueIdSql('MANY', 1)} as id`);
	const [{ id: adminId }] = await d1Local(`select id from user where email = '${ADMIN}'`);
	// 1 時間前から 1 分ずつ、コメント 30 件と変更履歴 25 件
	const start = Date.now() - 3_600_000;
	const at = (i: number) => start + i * 60_000;
	const pad = (i: number) => String(i).padStart(2, '0');
	await d1Local(
		`insert into comment (id, issue_id, author_id, body, created_at, updated_at) values ${Array.from(
			{ length: 30 },
			(_, i) =>
				`('e2e-old-${pad(i + 1)}', '${issueId}', '${adminId}', '古いコメント ${pad(i + 1)}', ${at(2 * i + 1)}, ${at(2 * i + 1)})`
		).join(',')}`
	);
	await d1Local(
		`insert into issue_change (id, issue_id, actor_id, changes, created_at) values ${Array.from(
			{ length: 25 },
			(_, i) =>
				`('e2e-change-${pad(i + 1)}', '${issueId}', '${adminId}', '[{"field":"title","from":"旧 ${pad(i + 1)}","to":"新 ${pad(i + 1)}"}]', ${at(2 * i)})`
		).join(',')}`
	);

	// 再読み込みでは HTML は静的な枠で、課題の詳細は getIssueDetail の 1 回で届く
	const detailResponse = page.waitForResponse((r) =>
		new URL(r.url()).pathname.endsWith('/getIssueDetail')
	);
	await page.reload();
	const activity = page.locator('.activity');
	await expect(activity.getByText('古いコメント 30')).toBeVisible();
	// 件数はすべての数。出すのは新しい 20 件（コメント 30〜18 と変更履歴 25〜19）
	await expect(activity.locator('.activity-count')).toHaveText('(30)');
	await expect(activity.locator('.entry')).toHaveCount(20);
	await expect(activity.getByText('古いコメント 18')).toBeVisible();
	await expect(activity.getByText('古いコメント 17')).toHaveCount(0);
	await expect(activity.getByRole('button', { name: '以前の 35 件を表示' })).toBeVisible();
	// 課題の詳細で届いたのは新しい 21 件ずつだけ
	const detailBody = await (await detailResponse).text();
	expect(detailBody).toContain('e2e-old-10');
	expect(detailBody).not.toContain('e2e-old-09');
	expect(detailBody).toContain('e2e-change-05');
	expect(detailBody).not.toContain('e2e-change-04');
	await page.getByRole('button', { name: 'コメントのみ表示' }).click();
	await expect(activity.getByRole('button', { name: '以前の 10 件を表示' })).toBeVisible();
	await page.getByRole('button', { name: 'すべて表示' }).click();

	// 開くと 1 回だけ取り、すべて出す
	const allRequests: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname.endsWith('/getAllActivity')) allRequests.push(r.method());
	});
	await activity.getByRole('button', { name: '以前の 35 件を表示' }).click();
	await expect(activity.getByText('古いコメント 01')).toBeVisible();
	await expect(activity.locator('.entry')).toHaveCount(55);
	expect(allRequests).toEqual(['GET']);

	// 開いたまま投稿すると、投稿の応答ですべてを取り直す（別のリクエストを送らない。以前のものも出たまま）
	await page.getByRole('textbox', { name: 'コメントを追加' }).fill('開いたまま投稿');
	await page.getByRole('button', { name: '登録', exact: true }).click();
	await expect(activity.locator('.markdown').getByText('開いたまま投稿')).toBeVisible();
	await expect(activity.locator('.activity-count')).toHaveText('(31)');
	await expect(activity.locator('.entry')).toHaveCount(56);
	expect(allRequests).toEqual(['GET']);

	// 以前のコメントへのリアクションも、応答で取り直した後まで残る
	const oldComment = page.locator('#comment-e2e-old-01');
	await oldComment.getByLabel('リアクションを追加').first().click();
	const reacted = page.waitForResponse((r) => r.url().includes('/reactToComment'));
	await oldComment
		.getByRole('group', { name: 'リアクション' })
		.getByRole('button', { name: '🎉' })
		.click();
	await reacted;
	const party = oldComment.locator('button.reaction', { hasText: '🎉' });
	await expect(party).toHaveAttribute('aria-pressed', 'true');
	await page.waitForTimeout(300);
	await expect(party).toHaveAttribute('aria-pressed', 'true');
	expect(allRequests).toEqual(['GET']);

	// コメントの「…」→「URLをコピー」で、課題のページ + #comment-<ID> をコピーする
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
	const second = page.locator('#comment-e2e-old-02');
	await second.getByLabel('コメントの操作').click();
	await second.getByRole('button', { name: 'URLをコピー' }).click();
	await expect(page.getByText('コピーしました')).toBeVisible();
	const copied = await page.evaluate(() => navigator.clipboard.readText());
	expect(copied).toBe(`${ORIGIN}${path}#comment-e2e-old-02`);

	// 通知などのリンク先が以前のものなら、すべてを取ってからそこへスクロールする
	await page.goto('/projects/MANY');
	allRequests.length = 0;
	await page.goto(copied);
	const target = page.locator('#comment-e2e-old-02');
	await expect(target).toBeInViewport();
	await expect(target.getByText('古いコメント 02')).toBeVisible();
	expect(allRequests).toEqual(['GET']);
});

// 未読数は最初の画面のデータで届き、取り直しは 1 分に 1 回まで（Workers の無料プランの 1 日のリクエスト数を使いすぎない）。
// 準備の画面に影響させないよう、新しいブラウザコンテキストで時計を差し替える
test('サイドバーの未読数は最初の画面のデータで届き、取り直しは 1 分に 1 回まで', async ({
	browser,
	baseURL,
	locale,
	newPage
}) => {
	// 準備: メンバーが課題を起票する（管理者のコメントが、登録者のメンバーに届く）
	const admin = await newPage();
	await login(admin, ADMIN);
	await createProject(admin, 'UNREAD', '桃システム');
	const member = await newPage();
	await acceptInvite(
		member,
		await invite(admin, 'unread@example.com', 'member', '桃システム'),
		'未読 花子'
	);
	await createIssue(member, 'UNREAD', 'ログインできない');

	const context = await browser.newContext({ baseURL, locale });
	await context.clock.install();
	const page = await context.newPage();
	let counts = 0;
	page.on('request', (r) => {
		if (r.url().includes('/getUnreadCount')) counts++;
	});
	await login(page, 'unread@example.com');
	const badge = page.getByTestId('unread-badge');
	const before = (await badge.isVisible()) ? Number(await badge.innerText()) : 0;

	// ログイン直後の画面と、一覧 → ボード → 自分の課題と移る間は、取りにいかない
	await page
		.locator('aside')
		.getByRole('link', { name: /桃システム/ })
		.click();
	await expect(page).toHaveURL(/\/projects\/UNREAD$/);
	await page.getByRole('link', { name: 'ボード' }).click();
	await expect(page).toHaveURL(/\/projects\/UNREAD\/board$/);
	await page.getByRole('link', { name: '自分の課題' }).click();
	await expect(page).toHaveURL(/\/issues$/);
	expect(counts).toBe(0);

	// 別のユーザーが通知を増やす
	await admin.goto('/projects/UNREAD/issues/1');
	// エディタの読み込みで textarea から入れ替わってから入力する（入れ替わる前の textarea を待ち続けないよう）
	const adminBox = admin.getByRole('textbox', { name: 'コメントを追加' });
	await expect(adminBox).toHaveAttribute('contenteditable', 'true');
	await adminBox.fill('未読数の取り直しの確認');
	await admin.getByRole('button', { name: '登録', exact: true }).click();
	await expect(admin.locator('.markdown').getByText('未読数の取り直しの確認')).toBeVisible();

	// 1 分たつ前に移っても取りにいかず、バッジは増えない
	await page
		.locator('aside')
		.getByRole('link', { name: /桃システム/ })
		.click();
	await expect(page).toHaveURL(/\/projects\/UNREAD$/);
	expect(counts).toBe(0);
	if (before > 0) await expect(badge).toHaveText(String(before));
	else await expect(badge).toBeHidden();

	// 1 分たった後の最初の移動で 1 回取りにいき、続けて移っても増えない
	await page.clock.fastForward('01:01');
	await page.getByRole('link', { name: '自分の課題' }).click();
	await expect(page).toHaveURL(/\/issues$/);
	await expect(badge).toHaveText(String(before + 1));
	expect(counts).toBe(1);
	await page
		.locator('aside')
		.getByRole('link', { name: /桃システム/ })
		.click();
	await expect(page).toHaveURL(/\/projects\/UNREAD$/);
	expect(counts).toBe(1);
	await context.close();
});

test('⌘+Enter（Windows などは Ctrl+Enter）でコメント・タイトルと本文の編集・起票を送る', async ({
	page
}) => {
	await login(page, ADMIN);
	await createProject(page, 'SHORTCUT', '樫システム');
	await createIssue(page, 'SHORTCUT', 'ログインできない');
	const heading = page.locator('section.detail h1');
	const originalTitle = (await heading.textContent())!.trim();

	// コメント。見たまま編集の欄で押しても、改行を足さずに送る
	const box = page.getByRole('textbox', { name: 'コメントを追加' });
	await expect(box).toHaveAttribute('contenteditable', 'true');
	await box.fill('ショートカットで送るコメント');
	await box.press('ControlOrMeta+Enter');
	await expect(
		page
			.locator('article.comment:not(.pending)')
			.filter({ hasText: 'ショートカットで送るコメント' })
	).toBeVisible();
	await expect(box).toHaveText('');
	const [posted] = await d1Local(
		`select body from comment where issue_id = ${issueIdSql('SHORTCUT', 1)} order by created_at desc limit 1`
	);
	expect(posted.body).toBe('ショートカットで送るコメント');

	// タイトル・本文の編集。本文の欄で押しても本文は変えずに（改行を足さずに）保存する
	const editButton = page.getByRole('button', { name: '編集', exact: true });
	const region = page.getByRole('region', { name: 'タイトル・本文の編集' });
	const titleBox = region.getByRole('textbox', { name: 'タイトル' });
	await editButton.click();
	await titleBox.fill('ショートカットで保存');
	const body = region.getByRole('textbox', { name: '本文' });
	await expect(body).toHaveAttribute('contenteditable', 'true');
	await body.press('ControlOrMeta+Enter');
	await expect(heading).toHaveText('ショートカットで保存');
	await expect(region).toBeHidden();
	const [latest] = await d1Local(
		`select changes from issue_change where issue_id = ${issueIdSql('SHORTCUT', 1)} order by created_at desc limit 1`
	);
	expect(String(latest.changes)).toContain('"field":"title"');
	expect(String(latest.changes)).not.toContain('"field":"description"');
	// タイトルの欄でも送れる（元に戻す）
	await editButton.click();
	await titleBox.fill(originalTitle);
	await titleBox.press('ControlOrMeta+Enter');
	await expect(heading).toHaveText(originalTitle);

	// 起票。本文の欄で押す
	await page.goto('/projects/SHORTCUT/issues/new');
	await page.getByRole('textbox', { name: 'タイトル' }).fill('ショートカットで起票');
	const newBody = page.getByRole('textbox', { name: '本文' });
	await expect(newBody).toHaveAttribute('contenteditable', 'true');
	await newBody.fill('ショートカットで起票した本文');
	await newBody.press('ControlOrMeta+Enter');
	await expect(page).toHaveURL(/\/projects\/SHORTCUT\/issues\/\d+$/);
	await expect(page.locator('section.detail h1')).toHaveText('ショートカットで起票');
	const [created] = await d1Local(
		`select description from issue where id = ${issueIdSql('SHORTCUT', 2)}`
	);
	expect(created.description).toBe('ショートカットで起票した本文');
});

// 送っていないコメントも、次に課題を開いたときに帯で復元を勧める
test('書きかけのコメントは、次に開いたときに復元できる', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'COMMENT', '桜システム');
	await createIssue(page, 'COMMENT', 'ログインできない');
	const box = page.getByRole('textbox', { name: 'コメントを追加' });
	const form = page.locator('form.new-comment');
	const banner = form.getByRole('status').filter({ hasText: '保存されていない入力があります' });
	const reload = async () => {
		await page.reload();
		await page.waitForLoadState('networkidle');
	};

	await expect(box).toHaveAttribute('contenteditable', 'true');
	await box.fill('書きかけのコメント');
	await reload();
	await expect(banner).toBeVisible();
	await banner.getByRole('button', { name: '復元する' }).click();
	await expect(banner).toBeHidden();
	await expect(box).toHaveText('書きかけのコメント');
	await expect(box).toBeFocused();
	// 送ると消え、再読み込みしても出ない（送信中の表示ではなく、保存されたコメントが出るのを待つ）
	await form.getByRole('button', { name: '登録', exact: true }).click();
	await expect(
		page.locator('article.comment:not(.pending)').filter({ hasText: '書きかけのコメント' })
	).toBeVisible();
	await reload();
	await expect(banner).toBeHidden();

	// 帯の「破棄する」で消える
	await expect(box).toHaveAttribute('contenteditable', 'true');
	await box.fill('捨てるコメント');
	await reload();
	await expect(banner).toBeVisible();
	// 帯を選ばずに打って消しても、前の入力は消さない
	await expect(box).toHaveAttribute('contenteditable', 'true');
	await box.fill('別のコメント');
	await box.fill('');
	await reload();
	await expect(banner).toBeVisible();
	await banner.getByRole('button', { name: '破棄する' }).click();
	await expect(banner).toBeHidden();
	await expect(box).toBeFocused();
	await reload();
	await expect(banner).toBeHidden();
});

// タイトル・本文は見出しの横の「編集」で編集し、入力欄の下の「キャンセル」「保存」で終える。
// 入力欄の下の「保存」と属性の「保存」は同じフォームを送り、変えた項目をまとめて 1 回で保存する
test('タイトル・本文はタイトルの横の「編集」で編集し、どちらの「保存」でもまとめて保存できる', async ({
	page
}) => {
	await login(page, ADMIN);
	await createProject(page, 'EDIT', '柿システム');
	await createIssue(page, 'EDIT', 'ログインできない');
	const heading = page.locator('section.detail h1');
	const attrs = page.locator('#issue-attributes-page');
	const priority = attrs.locator('#issue-priority');
	const originalPriority = await priority.inputValue();
	const editButton = page.getByRole('button', { name: '編集', exact: true });
	const region = page.getByRole('region', { name: 'タイトル・本文の編集' });
	const titleBox = region.getByRole('textbox', { name: 'タイトル' });
	await expect(page.getByRole('button', { name: 'タイトル・本文を編集' })).toHaveCount(0);

	// 入力欄の下の「保存」。開くとタイトルの欄に、閉じると「編集」にフォーカスを移す
	await editButton.click();
	await expect(region).toBeVisible();
	await expect(heading).toBeHidden();
	await expect(titleBox).toBeFocused();
	await titleBox.fill('編集で変えたタイトル');
	await region.getByRole('button', { name: '保存', exact: true }).click();
	await expect(page.getByText('保存しました').first()).toBeVisible();
	await expect(heading).toHaveText('編集で変えたタイトル');
	await expect(region).toBeHidden();
	await expect(editButton).toBeFocused();

	// 編集中に属性の「保存」を押すと、タイトルも一緒に 1 回で保存される
	await editButton.click();
	await titleBox.fill('属性と一緒に保存');
	await priority.selectOption(originalPriority === 'high' ? 'low' : 'high');
	await attrs.getByRole('button', { name: '保存', exact: true }).click();
	await expect(heading).toHaveText('属性と一緒に保存');
	await expect(region).toBeHidden();
	const [latest] = await d1Local(
		`select changes from issue_change where issue_id = ${issueIdSql('EDIT', 1)} order by created_at desc limit 1`
	);
	expect(String(latest.changes)).toContain('"field":"title"');
	expect(String(latest.changes)).toContain('"field":"priority"');

	// 変えていなければ、キャンセルで確認を出さずに閉じる
	const discard = page.getByRole('alertdialog', { name: 'タイトル・本文の変更を破棄しますか？' });
	await editButton.click();
	await region.getByRole('button', { name: 'キャンセル' }).click();
	await expect(region).toBeHidden();
	await expect(discard).toBeHidden();
	await expect(editButton).toBeFocused();

	// 変えていれば確かめる。「編集を続ける」なら入力が残り、「破棄する」なら閉じて元のまま
	await editButton.click();
	await titleBox.fill('やめる');
	await region.getByRole('button', { name: 'キャンセル' }).click();
	await expect(discard).toBeVisible();
	await discard.getByRole('button', { name: '編集を続ける' }).click();
	await expect(discard).toBeHidden();
	await expect(titleBox).toHaveValue('やめる');
	await region.getByRole('button', { name: 'キャンセル' }).click();
	await discard.getByRole('button', { name: '破棄する' }).click();
	await expect(region).toBeHidden();
	await expect(heading).toHaveText('属性と一緒に保存');
	await expect(editButton).toBeFocused();
});

test('課題の詳細の「新規課題」から、一覧へ戻らずにそのプロジェクトの起票画面を開く', async ({
	page
}) => {
	await login(page, ADMIN);
	await createProject(page, 'NEWISSUE', '椎システム');
	await createIssue(page, 'NEWISSUE', 'ログインできない');
	const main = page.getByRole('main');
	const newIssue = main.getByRole('link', { name: '新規課題' });
	const inSide = main.getByRole('complementary').getByRole('link', { name: '新規課題' });

	// 2 列の画面では属性の列の上（一覧の見出しのボタンと同じ、ページの右上）
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/projects/NEWISSUE/issues/1');
	await expect(inSide).toBeVisible();
	await expect(newIssue).toHaveCount(1);
	await newIssue.click();
	await expect(page).toHaveURL(/\/projects\/NEWISSUE\/issues\/new$/);
	await expect(page.getByRole('heading', { name: '新規課題' })).toBeVisible();

	// 1 列の画面では属性の列が下へ回るので、課題キーの行の右端に 1 つだけ出す
	await page.setViewportSize({ width: 1000, height: 800 });
	await page.goto('/projects/NEWISSUE/issues/1');
	await expect(newIssue).toBeVisible();
	await expect(newIssue).toHaveCount(1);
	await expect(inSide).toHaveCount(0);

	// アーカイブ済みのプロジェクトの課題では出さない
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/admin/projects/new');
	await page.getByLabel('キー').fill('ARCHIVED');
	await page.getByLabel('プロジェクト名').fill('アーカイブ済みの案件');
	await page.getByRole('button', { name: '作成' }).click();
	await expect(page).toHaveURL(/\/projects\/ARCHIVED$/);
	await newIssue.click();
	await page.getByLabel('タイトル').fill('アーカイブ前の課題');
	await page.getByRole('button', { name: '起票する' }).first().click();
	await expect(page.getByRole('heading', { name: 'アーカイブ前の課題' })).toBeVisible();
	await expect(inSide).toBeVisible();
	await page.goto('/projects/ARCHIVED/settings');
	await page.getByRole('button', { name: 'アーカイブする' }).click();
	await page.getByRole('alertdialog').getByRole('button', { name: 'アーカイブする' }).click();
	await expect(page.getByRole('button', { name: 'アーカイブを解除' })).toBeVisible();
	await page.goto('/projects/ARCHIVED/issues/1');
	await expect(page.getByRole('heading', { name: 'アーカイブ前の課題' })).toBeVisible();
	await expect(newIssue).toHaveCount(0);
});

test('本文の Markdown の書き方を保ち、長い行は折り返す', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'MARKDOWN', '檜システム');

	// 1. 見たまま編集で開いて中身を変えずに保存しても、本文の Markdown は 1 文字も変わらない
	// 書き出すと形が変わる書き方（番号の振り直し・Setext 見出し・参照リンク）を含める
	const rawBody = '* a\n* b\n\n1) x\n1) y\n\nSetext\n===\n\n[x][l]\n\n[l]: https://example.com';
	await page.goto('/projects/MARKDOWN/issues/new');
	await page.getByLabel('タイトル').fill('書き方を保つ');
	const newToggle = page.getByRole('button', { name: 'Markdown ソースのまま編集' });
	await expect(page.getByRole('textbox', { name: '本文' })).toHaveAttribute(
		'contenteditable',
		'true'
	);
	await newToggle.click();
	await page.locator('textarea[name="description"]').fill(rawBody);
	await newToggle.click();
	await expect(newToggle).toHaveAttribute('aria-pressed', 'false');
	await page.getByRole('button', { name: '起票する' }).first().click();
	await expect(page.getByRole('heading', { name: '書き方を保つ' })).toBeVisible();
	const editBody = async () => {
		await page.getByRole('button', { name: '編集', exact: true }).click();
		const box = page.getByRole('textbox', { name: '本文' });
		await expect(box).toHaveAttribute('contenteditable', 'true');
		return box;
	};
	const rawBox = page.locator('textarea#issue-description');
	const editRegion = page.getByRole('region', { name: 'タイトル・本文の編集' });
	// 起票時点で変わっていないことを先に確かめる
	await editBody();
	await expect(rawBox).toHaveValue(rawBody);
	await editRegion.getByRole('button', { name: 'キャンセル' }).click();
	await (await editBody()).click();
	// 1 文字入れて消す（書き出しは元と同じになるので、元の文字列のまま送る）
	await page.keyboard.type('z');
	await page.keyboard.press('Backspace');
	await editRegion.getByRole('button', { name: '保存', exact: true }).click();
	await expect(page.getByText('保存しました')).toBeVisible();
	await page.reload();
	await editBody();
	await expect(rawBox).toHaveValue(rawBody);
	await editRegion.getByRole('button', { name: 'キャンセル' }).click();

	// 2. 1 行が長い本文（コードブロック・段落）は折り返し、右の欄に重ならず横スクロールも出ない
	await page.setViewportSize({ width: 1280, height: 900 });
	const long = 'x'.repeat(400);
	await page.goto('/projects/MARKDOWN/issues/new');
	await page.getByLabel('タイトル').fill('長い行');
	await expect(page.getByRole('textbox', { name: '本文' })).toHaveAttribute(
		'contenteditable',
		'true'
	);
	await newToggle.click();
	await page
		.locator('textarea[name="description"]')
		.fill(`${long}\n\n\`\`\`\n${long} ${'word '.repeat(80)}\n\`\`\``);
	await newToggle.click();
	await page.getByRole('button', { name: '起票する' }).first().click();
	await expect(page.getByRole('heading', { name: '長い行' })).toBeVisible();
	const bodyCard = page.locator('.card.body');
	const side = page.locator('aside.side');
	const cardBox = (await bodyCard.boundingBox())!;
	const sideBox = (await side.boundingBox())!;
	expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(sideBox.x);
	const codeScrolls = await bodyCard
		.locator('pre')
		.evaluate((el) => el.scrollWidth > el.clientWidth);
	expect(codeScrolls).toBe(false);
	expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);

	// 3. 本文の課題キーは、見られるプロジェクトのものだけリンクにする（ブラウザで HTML にし、キーはサイドバーと同じ一覧から取る）
	await page.goto('/projects/MARKDOWN/issues/new');
	await page.getByLabel('タイトル').fill('課題キー');
	await expect(page.getByRole('textbox', { name: '本文' })).toHaveAttribute(
		'contenteditable',
		'true'
	);
	await newToggle.click();
	await page.locator('textarea[name="description"]').fill('MARKDOWN-1 と NOPE-1 を見る');
	await newToggle.click();
	await page.getByRole('button', { name: '起票する' }).first().click();
	await expect(page.getByRole('heading', { name: '課題キー' })).toBeVisible();
	const body = page.locator('.card.body .markdown');
	await expect(body.getByRole('link', { name: 'MARKDOWN-1' })).toHaveAttribute(
		'href',
		'/view/MARKDOWN-1?from=MARKDOWN'
	);
	await expect(body).toContainText('NOPE-1 を見る');
	await expect(body.getByRole('link', { name: 'NOPE-1' })).toHaveCount(0);
});

// 本文の変更履歴は差分を圧縮して別の列に持つ。履歴の行には本文を載せず、開いたときに取り寄せる。
// BLOB の書き込みと読み出しを実際の D1 で通す最初のテスト
test('本文の変更履歴は開いたときに差分を取り寄せる', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'DIFF', '栗システム');
	await createIssue(page, 'DIFF', 'ログインできない', { description: '元の本文' });
	await page.getByRole('button', { name: '編集', exact: true }).click();
	const box = page.getByRole('textbox', { name: '本文' });
	await expect(box).toHaveAttribute('contenteditable', 'true');
	await box.click();
	await page.keyboard.press('ControlOrMeta+End');
	await page.keyboard.type('差分の確認');
	await page
		.getByRole('region', { name: 'タイトル・本文の編集' })
		.getByRole('button', { name: '保存', exact: true })
		.click();
	await expect(page.getByText('保存しました')).toBeVisible();

	// 履歴の行の中身は null で、差分は別の列に入る
	const [row] = await d1Local(
		`select id, changes, description_diff is not null as has from issue_change where issue_id = ${issueIdSql('DIFF', 1)} order by created_at desc limit 1`
	);
	expect(String(row.changes)).toContain('"from":null');
	expect(row.has).toBe(1);

	// 開くまでは取りにいかず、開くと 1 回だけ取りにいって差分の追加の行が出る
	let diffRequests = 0;
	page.on('request', (r) => {
		if (r.url().includes('/getDescriptionDiff')) diffRequests++;
	});
	await page.reload();
	const details = page.locator(`#change-${String(row.id)} .desc-diff`);
	await expect(details.getByText('本文を変更しました（差分を表示）')).toBeVisible();
	expect(diffRequests).toBe(0);
	await details.locator('summary').click();
	await expect(details.locator('.row.add', { hasText: '差分の確認' })).toBeVisible();
	expect(diffRequests).toBe(1);
});

test('親課題の候補は欄を使うときに取り、取れなくても番号を入力できる', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'PCAND', '桃システム');
	await createIssue(page, 'PCAND', '親にする課題');
	await createIssue(page, 'PCAND', '子にする課題');
	const parent = page.getByLabel('親課題');
	const options = page.locator('datalist option');

	const url = /\/getParentCandidates/;
	await page.route(url, (r) => r.abort());
	const failed = page.waitForEvent('requestfailed', (r) => url.test(r.url()));
	await parent.click();
	await failed;
	await parent.fill('1');
	await expect(parent).toHaveValue('1');
	await expect(options).toHaveCount(0);

	await page.unroute(url);
	await page.reload();
	await expect(parent).toBeVisible();
	await expect(options).toHaveCount(0);
	await parent.click();
	await expect(options).toHaveText(['PCAND-1 親にする課題']);
});

// カスタム絵文字の一覧（getCustomEmojis）は、ピッカーを開いたときと、カスタム絵文字のリアクションを出すときに取る。
// SvelteKit の query は、呼んだ戻り値（proxy）が GC で消えるとキャッシュから外し、取得中なら届いた値を画面に出さない。
// 取得中に GC を走らせても、ピッカーとリアクションに出る
test('カスタム絵文字の一覧は、取得中にガベージコレクションが走ってもピッカーとリアクションに出る', async ({
	page
}) => {
	await login(page, ADMIN);
	await page.goto('/emoji');
	await page
		.getByLabel('画像', { exact: true })
		.setInputFiles({ name: 'gc_check.png', mimeType: 'image/png', buffer: PNG });
	await page.getByRole('button', { name: '追加する' }).click();
	await expect(
		page.getByRole('list', { name: 'カスタム絵文字一覧' }).getByRole('img', { name: ':gc_check:' })
	).toBeVisible();
	await createProject(page, 'GCEMOJI', '楓システム');
	await createIssue(page, 'GCEMOJI', 'リアクションする課題');
	const box = page.getByRole('textbox', { name: 'コメントを追加' });
	await expect(box).toHaveAttribute('contenteditable', 'true');
	await box.fill('確認しました');
	await page.getByRole('button', { name: '登録', exact: true }).click();
	const comment = page.locator('article.comment:not(.pending)', { hasText: '確認しました' });
	await expect(comment).toBeVisible();

	// ピッカー: 開くと一覧を取りにいく。届く前に GC を走らせる
	const forPicker = await holdRequests(page, /\/getCustomEmojis/);
	await comment.getByLabel('リアクションを追加').click();
	await forPicker.requested;
	await collectGarbage(page);
	await forPicker.release();
	const option = comment
		.getByRole('group', { name: 'リアクション' })
		.getByRole('button', { name: ':gc_check:' });
	await expect(option).toBeVisible();
	const reacted = page.waitForResponse((r) => r.url().includes('/reactToComment'));
	await option.click();
	await reacted;

	// リアクション: 開き直すと、画像を出すために一覧を取りにいく。届く前に GC を走らせる
	const forGlyph = await holdRequests(page, /\/getCustomEmojis/);
	await page.reload();
	await forGlyph.requested;
	await collectGarbage(page);
	await forGlyph.release();
	await expect(comment.locator('button.reaction[aria-label^=":gc_check:"] img')).toHaveAttribute(
		'src',
		/^\/emoji\/[0-9a-f-]{36}$/
	);
});

// 保存の後は課題と変更履歴（getIssueCore）だけを取り直し、選択肢の一覧は開いたときのまま。
// 開いた後にほかの人が新しいマイルストーンを付けると、取り直した値が一覧にない。そのままだと欄が「未設定」になり、
// 次の保存で（変えたと見なされて）マイルストーンを消してしまうので、画面は詳細をまるごと取り直す
test('開いた後にほかの人が付けたマイルストーンは、別の項目を保存しても消えない', async ({
	page
}) => {
	await login(page, ADMIN);
	await createProject(page, 'MSAFE', '若草システム');
	await createIssue(page, 'MSAFE', '請求書の金額がずれる');
	// 1 つ目のタブで開いた時点では、マイルストーンはまだない
	await page.goto('/projects/MSAFE/issues/1');
	await expect(page.getByLabel('優先度')).toBeVisible();

	const other = await page.context().newPage();
	await addMilestone(other, 'MSAFE');
	await other.goto('/projects/MSAFE/issues/1');
	await other.getByLabel('マイルストーン').selectOption({ label: 'v1.0（11/30 リリース）' });
	await other.getByRole('button', { name: '保存', exact: true }).first().click();
	await expect(other.getByText('保存しました')).toBeVisible();
	await other.close();

	const save = async () => {
		await page.getByRole('button', { name: '保存', exact: true }).first().click();
		await expect(page.getByText('保存しました').first()).toBeVisible();
	};
	await page.getByLabel('優先度').selectOption({ label: '高' });
	await save();
	await expect(page.getByLabel('マイルストーン').locator('option:checked')).toHaveText(
		'v1.0（11/30 リリース）'
	);
	// 詳細が追いついた後の保存は、保存の 1 リクエストだけ（取り直す課題は保存の応答に入る。詳細は取り直さない）
	const remote: string[] = [];
	const onRequest = (r: { url(): string }) => {
		const m = new URL(r.url()).pathname.match(/\/_app\/remote\/[^/]+\/(\w+)$/);
		if (m) remote.push(m[1]);
	};
	page.on('request', onRequest);
	await page.getByLabel('優先度').selectOption({ label: '低' });
	await save();
	await page.waitForTimeout(300);
	page.off('request', onRequest);
	expect(remote).toEqual(['saveIssue']);
	await page.reload();
	await expect(page.getByLabel('優先度').locator('option:checked')).toHaveText('低');
	await expect(page.getByLabel('マイルストーン').locator('option:checked')).toHaveText(
		'v1.0（11/30 リリース）'
	);
});

// kit は使わなくなった query の値を少しの間（GC まで）持つ。保存した課題に戻ったとき、残っている保存前の詳細の値を
// 出さない（詳細の取り直しを止めている間も、保存した値が出る）
test('保存した課題に戻ると、詳細の取り直しを待たずに保存後の値が出る', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'BACKS', '小石システム');
	await createIssue(page, 'BACKS', '帳票が出ない');
	await page.goto('/projects/BACKS/issues/1');
	await page.getByLabel('ステータス').selectOption({ label: '進行中' });
	await page.getByRole('button', { name: '保存', exact: true }).first().click();
	await expect(page.getByText('保存しました')).toBeVisible();
	// アプリ内で課題一覧へ移り、ブラウザの「戻る」で課題に戻る
	await page
		.locator('aside')
		.getByRole('link', { name: /小石システム/ })
		.click();
	await expect(page).toHaveURL(/\/projects\/BACKS$/);
	const held = await holdRequests(page, /getIssueDetail/);
	await page.goBack();
	await held.requested;
	const status = page.getByLabel('ステータス');
	// 保存前の詳細は GC まで残っている。取り直しを止めている間も、保存した値が出る
	await expect(status.locator('option:checked')).toHaveText('進行中');
	await held.release();
	await expect(status.locator('option:checked')).toHaveText('進行中');
});

// 保存の後は課題と変更履歴だけを取り直す。本文を変えたときは添付の一覧も取り直す（本文で参照した添付が一覧に出る）
test('本文に添付を足して保存すると、添付の一覧に出る', async ({ page }) => {
	await login(page, ADMIN);
	await createProject(page, 'ATTSV', '青空システム');
	await createIssue(page, 'ATTSV', '画面が崩れる');
	await page.goto('/projects/ATTSV/issues/1');
	const attachments = page.getByRole('region', { name: '添付ファイル' });
	await expect(page.getByLabel('優先度')).toBeVisible();
	await expect(attachments).toBeHidden();
	const region = page.getByRole('region', { name: 'タイトル・本文の編集' });
	await page.getByRole('button', { name: '編集', exact: true }).click();
	const body = region.getByRole('textbox', { name: '本文' });
	await expect(body).toHaveAttribute('contenteditable', 'true');
	await body.click();
	await region
		.getByTestId('attach-input')
		.setInputFiles({ name: 'layout.png', mimeType: 'image/png', buffer: PNG });
	await expect(body.locator('img[alt="layout.png"]')).toBeVisible();
	await region.getByRole('button', { name: '保存', exact: true }).click();
	await expect(page.locator('.markdown img[alt="layout.png"]')).toBeVisible();
	await expect(attachments).toContainText('添付ファイル数: 1');
	await expect(attachments.getByRole('link', { name: 'layout.png' })).toBeVisible();
});

// カンバンでシートを開いたままカードを動かすと、シートの課題と変更履歴も取り直す（getIssueCore）
test('カンバンのシートを開いたままカードを動かすと、シートのステータスと変更履歴が変わる', async ({
	page
}) => {
	await login(page, ADMIN);
	await createProject(page, 'BDSHT', '若芽システム');
	await createIssue(page, 'BDSHT', '検索が遅い');
	await page.goto('/projects/BDSHT/board');
	const sheet = page.getByRole('complementary', { name: 'BDSHT-1' });
	await page.getByTestId('card-1').click();
	await expect(sheet.getByLabel('ステータス').locator('option:checked')).toHaveText('未着手');
	await expect(sheet.locator('.change-field', { hasText: 'ステータス' })).toHaveCount(0);
	const moved = savedResponse(page);
	await dragTo(
		page,
		page.getByTestId('card-1'),
		page.getByTestId('column-in_progress').locator('ul')
	);
	await moved;
	await expect(sheet.getByLabel('ステータス').locator('option:checked')).toHaveText('進行中');
	await expect(sheet.locator('.change-field', { hasText: 'ステータス' })).toBeVisible();
});

// 通知の画面は 25 件ずつ出し、続きは「さらに表示」を押したときだけ読む（D1 の読み取りを抑える）。
// まとめ通知（件数が要約に出る）を D1 に直接入れ、行の文面で順番と重複を確かめる
test('通知は 25 件ずつ出し、「さらに表示」で続きを出す。すべて既読にすると読み込んだ分も既読', async ({
	page,
	newPage
}) => {
	const admin = await newPage();
	await login(admin, ADMIN);
	await createProject(admin, 'MORE', '楢システム');
	await acceptInvite(
		page,
		await invite(admin, 'more@example.com', 'member', '楢システム'),
		'続き 次郎'
	);
	const uuidAt = (ms: number) => {
		const h = ms.toString(16).padStart(12, '0');
		return `${h.slice(0, 8)}-${h.slice(8, 12)}-7000-8000-${String(ms % 1e12).padStart(12, '0')}`;
	};
	// count が要約の件数（「n 件の課題を更新しました」）。新しいものほど大きい
	const insert = (rows: { count: number; ms: number }[]) =>
		d1Local(
			`insert into notification (id, user_id, actor_id, project_id, type, count, created_at) values ${rows
				.map(
					(r) =>
						`('${uuidAt(r.ms)}', (select id from user where email = 'more@example.com'), (select id from user where email = '${ADMIN}'), (select id from project where key = 'MORE'), 'bulk_updated', ${r.count}, ${r.ms})`
				)
				.join(', ')}`
		);
	const now = Date.now();
	await insert(
		Array.from({ length: 30 }, (_, k) => ({ count: 30 - k, ms: now - 3_600_000 - k * 60_000 }))
	);
	const rows = page.locator('ul.notif-list > li');
	const summaries = async () =>
		(await rows.allInnerTexts()).map((t) => t.match(/(\d+) 件の課題/)?.[1]);

	await page.getByRole('link', { name: /通知/ }).click();
	await expect(page).toHaveURL(/\/notifications$/);
	await expect(rows).toHaveCount(25);
	expect((await summaries()).slice(0, 2)).toEqual(['30', '29']);

	// 押したときだけ、続きの 1 ページを読む（読んだ分を読み直さない）
	const listRequests: string[] = [];
	page.on('request', (r) => {
		if (r.url().includes('/getNotifications')) listRequests.push(r.url());
	});
	await page.getByRole('button', { name: 'さらに表示' }).click();
	await expect(rows).toHaveCount(30);
	expect(listRequests).toHaveLength(1);
	expect((await summaries()).at(-1)).toBe('1');
	await expect(page.getByRole('button', { name: 'さらに表示' })).toHaveCount(0);

	// 「すべて既読にする」は、読み込んだ続きのページも同じ応答で取り直して既読にする（取り直しの GET を送らない）
	await page.getByRole('button', { name: 'すべて既読にする' }).click();
	await expect(page.getByLabel('未読', { exact: true })).toHaveCount(0);
	await expect(rows).toHaveCount(30);
	expect(listRequests).toHaveLength(1);
	await expect(page.getByRole('button', { name: 'すべて既読にする' })).toBeDisabled();

	// 新しい通知が届いた後に「すべて既読にする」と 1 ページ目の境目がずれるが、重複も抜けもなく、読み込んだ分も既読になる。
	// 未読を作ってから開き直し、続きを読み込んだ後にもう 1 件届く
	await insert([{ count: 31, ms: Date.now() - 1000 }]);
	await page.reload();
	await expect(rows).toHaveCount(25);
	await page.getByRole('button', { name: 'さらに表示' }).click();
	await expect(rows).toHaveCount(31);
	await insert([{ count: 32, ms: Date.now() }]);
	await page.getByRole('button', { name: 'すべて既読にする' }).click();
	await expect(rows).toHaveCount(32);
	await expect(page.getByLabel('未読', { exact: true })).toHaveCount(0);
	expect(await summaries()).toEqual(Array.from({ length: 32 }, (_, k) => String(32 - k)));
	await expect(page.getByRole('button', { name: 'すべて既読にする' })).toBeDisabled();
});

// 続きのページ: 読み込んだ行は、さらに読み込んでも作り直さない。続きのページから開いた通知は、戻っても既読のまま。
// 続きの読み込みに失敗したら「もう一度読み込む」で読み直せ、その間は読み込み中と出す
test('通知の続きのページは作り直さず、開いた通知は戻っても既読、失敗したらもう一度読み込める', async ({
	page,
	newPage
}) => {
	const admin = await newPage();
	await login(admin, ADMIN);
	await createProject(admin, 'MORE2', '樅システム');
	await acceptInvite(
		page,
		await invite(admin, 'more2@example.com', 'member', '樅システム'),
		'続き 三郎'
	);
	const uuidAt = (ms: number) => {
		const h = ms.toString(16).padStart(12, '0');
		return `${h.slice(0, 8)}-${h.slice(8, 12)}-7000-8000-${String(ms % 1e12).padStart(12, '0')}`;
	};
	const now = Date.now();
	await d1Local(
		`insert into notification (id, user_id, actor_id, project_id, type, count, created_at) values ${Array.from(
			{ length: 55 },
			(_, k) => {
				const ms = now - 3_600_000 - k * 60_000;
				return `('${uuidAt(ms)}', (select id from user where email = 'more2@example.com'), (select id from user where email = '${ADMIN}'), (select id from project where key = 'MORE2'), 'bulk_updated', ${55 - k}, ${ms})`;
			}
		).join(', ')}`
	);
	const rows = page.locator('ul.notif-list > li');
	await page.getByRole('link', { name: /通知/ }).click();
	await expect(rows).toHaveCount(25);

	// 失敗 → もう一度読み込む（読み込み中は押せない）→ 続きが出る
	// 通信が切れたことにする（5xx の応答は E2E の見張りが問題として数える）
	await page.route(/\/getNotifications/, (route) => route.abort('failed'), { times: 1 });
	await page.getByRole('button', { name: 'さらに表示' }).click();
	await expect(page.getByText('続きを読み込めませんでした')).toBeVisible();
	const held = await holdRequests(page, /\/getNotifications/);
	await page.getByRole('button', { name: 'もう一度読み込む' }).click();
	await held.requested;
	await expect(page.getByRole('button', { name: '読み込み中…' })).toBeDisabled();
	await held.release();
	await expect(rows).toHaveCount(50);

	// さらに読み込んでも、読み込んだ行（2 ページ目の 30 件目）は同じ要素のまま
	await rows.nth(29).evaluate((el) => (el.dataset.mark = 'kept'));
	await page.getByRole('button', { name: 'さらに表示' }).click();
	await expect(rows).toHaveCount(55);
	await expect(rows.nth(29)).toHaveAttribute('data-mark', 'kept');

	// 2 ページ目の通知を開いて戻り、もう一度続きを出しても、その通知は既読
	const opened = rows.filter({ hasText: '26 件の課題を更新しました' });
	await expect(opened.getByLabel('未読', { exact: true })).toHaveCount(1);
	await opened.getByRole('button').click();
	await expect(page).toHaveURL(/\/projects\/MORE2$/);
	await page.goBack();
	await expect(page).toHaveURL(/\/notifications$/);
	await expect(rows).toHaveCount(25);
	await page.getByRole('button', { name: 'さらに表示' }).click();
	await expect(rows).toHaveCount(50);
	await expect(opened.getByLabel('未読', { exact: true })).toHaveCount(0);
	await expect(
		rows.filter({ hasText: '27 件の課題を更新しました' }).getByLabel('未読', { exact: true })
	).toHaveCount(1);
});

// 別のタブが変更付きのコメントを消すと、変更が同じ ID の変更履歴に移る。古いコメントを持ったままの画面で属性を保存しても、一覧のキーが重複して画面が落ちない
test('変更付きのコメントを別のタブが消した後で属性を保存しても、課題の画面は落ちない', async ({
	page,
	newPage,
	problems
}) => {
	await login(page, ADMIN);
	await createProject(page, 'DUPK', '重複キー');
	await createIssue(page, 'DUPK', '重複の確認');
	await page.goto('/projects/DUPK/issues/1');
	const bar = page.locator('form.new-comment');
	const box = bar.getByRole('textbox', { name: 'コメントを追加' });
	await expect(box).toHaveAttribute('contenteditable', 'true');
	await box.click();
	await bar.getByLabel('ステータス').selectOption({ label: '進行中' });
	await box.click();
	await page.keyboard.type('一緒に送ったコメント');
	await bar.getByRole('button', { name: '登録', exact: true }).click();
	const entry = page
		.locator('article.entry.comment:not(.pending)')
		.filter({ hasText: '一緒に送ったコメント' });
	await expect(entry).toHaveCount(1);

	// 同じ課題を開いたもう 1 つのタブ（このタブはコメントを持ったまま）
	const other = await newPage();
	await login(other, ADMIN);
	await other.goto('/projects/DUPK/issues/1');
	const otherEntry = other
		.locator('article.entry.comment')
		.filter({ hasText: '一緒に送ったコメント' });
	await expect(otherEntry).toHaveCount(1);
	const errors: string[] = [];
	other.on('pageerror', (e) => errors.push(e.message));
	other.on('console', (m) => {
		if (m.type() === 'error') errors.push(m.text());
	});

	// 最初のタブがコメントを消す（変更は同じ ID で変更履歴に移る）
	await entry.getByRole('button', { name: 'コメントを削除' }).click();
	await page.getByRole('button', { name: 'コメントを削除する' }).click();
	await expect(entry).toHaveCount(0);

	// もう 1 つのタブは右のカードで保存する（課題だけ読み直し、コメントの一覧は古いまま）
	const attrs = other.locator('#issue-attributes-page');
	await attrs.getByLabel('ステータス').selectOption({ label: 'レビュー' });
	await attrs.getByRole('button', { name: '保存', exact: true }).click();
	await expect(other.locator('article.entry.change').first()).toBeVisible();
	await expect(other.getByRole('heading', { name: '重複の確認' })).toBeVisible();
	expect(errors.filter((m) => m.includes('each_key_duplicate'))).toEqual([]);
	problems.length = 0;
});

test('ふりがな（アルファベット）でメンションでき、アイコン写真が担当者・一覧・ボード・タイムラインに出る', async ({
	page,
	newPage
}) => {
	const admin = await newPage();
	await login(admin, ADMIN);
	await createProject(admin, 'FACE', '似顔絵システム');
	const url = await invite(admin, 'face@example.com', 'member', '似顔絵システム');
	await acceptInvite(page, url, '写真 太郎');
	const avatarImg = /^\/avatars\/[0-9a-f-]{36}\.(webp|jpg)$/;

	// 1. アカウントでふりがなを保存する（英字以外は断る）
	await page.goto('/account');
	const profile = page.locator('form', { has: page.getByLabel('ふりがな（アルファベット）') });
	const nameInput = profile.getByLabel('名前', { exact: true });
	const romajiInput = page.getByLabel('ふりがな（アルファベット）');
	await romajiInput.fill('しゃしん');
	await profile.getByRole('button', { name: '保存' }).click();
	await expect(page.getByText('半角の英字で入力してください')).toBeVisible();
	await romajiInput.fill('  Shashin   Taro ');
	await profile.getByRole('button', { name: '保存' }).click();
	await expect(page.getByText('保存しました')).toBeVisible();
	// 保存した後も、変えなかった名前の欄を空にしない（ふりがなは整えた値を出す）
	await expect(nameInput).toHaveValue('写真 太郎');
	await expect(romajiInput).toHaveValue('Shashin Taro');
	// 何も変えずに保存しても、どちらの欄も空にしない
	await expect(page.getByText('保存しました')).toBeHidden();
	await profile.getByRole('button', { name: '保存' }).click();
	await expect(page.getByText('保存しました')).toBeVisible();
	await expect(nameInput).toHaveValue('写真 太郎');
	await expect(romajiInput).toHaveValue('Shashin Taro');
	await page.reload();
	await expect(romajiInput).toHaveValue('Shashin Taro');

	// 2. 写真がなければ名前の 1 文字目。写真を設定すると、縮めて送り、サイドバーにもすぐ出る
	const sidebarAvatar = page.getByTestId('user-menu-trigger').locator('.avatar');
	await expect(sidebarAvatar).toHaveAttribute('data-initial', '写');
	await page
		.getByLabel('画像', { exact: true })
		.setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
	await expect(page.getByRole('button', { name: '設定' })).toBeEnabled();
	await page.getByRole('button', { name: '設定' }).click();
	await expect(page.getByText('アイコン写真を設定しました')).toBeVisible();
	await expect(sidebarAvatar).toHaveAttribute('src', avatarImg);
	const src = (await sidebarAvatar.getAttribute('src'))!;
	const res = await page.request.get(src);
	expect(res.status()).toBe(200);
	expect(res.headers()['content-type']).toMatch(/^image\/(webp|jpeg)$/);

	// 3. 自分を担当者にすると、属性の担当者の欄にアイコンと名前が出る
	await createIssue(page, 'FACE', '写真の課題', { start: jstDay(0), due: jstDay(2) });
	const assignee = page.locator('summary', { has: page.locator('#issue-assignee-page-value') });
	await assignee.click();
	const option = page.locator('label', { has: page.getByRole('checkbox', { name: '写真 太郎' }) });
	await expect(option.locator('img.avatar')).toHaveAttribute('src', avatarImg);
	await option.getByRole('checkbox').check();
	await page.getByRole('button', { name: '保存' }).click();
	await expect(page.getByText('保存しました')).toBeVisible();
	await page.reload();
	await expect(page.locator('#issue-assignee-page-value')).toHaveText('写真 太郎');
	await expect(page.locator('#issue-assignee-page-value img.avatar')).toHaveAttribute(
		'src',
		avatarImg
	);

	// 4. 課題一覧の行と、担当者の絞り込みの選択肢
	await page.goto('/projects/FACE');
	const row = page.locator('.issue-row', { hasText: '写真の課題' });
	await expect(row.locator('.who')).toHaveText('写真 太郎');
	await expect(row.locator('.who img.avatar')).toHaveAttribute('src', avatarImg);
	await page.locator('summary[aria-labelledby^="filter-assignee-"]').click();
	await expect(
		page
			.locator('label', { has: page.getByRole('checkbox', { name: '写真 太郎' }) })
			.locator('img.avatar')
	).toHaveAttribute('src', avatarImg);
	// 写真のない管理者は名前の 1 文字目
	await expect(
		page
			.locator('label', { has: page.getByRole('checkbox', { name: '管理者' }) })
			.first()
			.locator('.avatar')
	).toHaveAttribute('data-initial', '管');
	await page.keyboard.press('Escape');

	// 5. ボードのカード
	await page.goto('/projects/FACE/board');
	await expect(
		page.locator('li', { hasText: '写真の課題' }).locator('.who img.avatar')
	).toHaveAttribute('src', avatarImg);

	// 6. タイムラインの行と、担当者の絞り込み（選ぶと絞り込む）
	await page.goto('/projects/FACE/timeline');
	await expect(page.getByTestId('open-1').locator('..').locator('img.avatar')).toHaveAttribute(
		'src',
		avatarImg
	);
	await page.locator('#tl-assignee').click();
	const tlOption = page.getByRole('radio', { name: '写真 太郎' });
	await expect(page.locator('label', { has: tlOption }).locator('img.avatar')).toHaveAttribute(
		'src',
		avatarImg
	);
	await tlOption.check();
	await expect(page).toHaveURL(/assignee=[0-9a-f-]{36}/);
	await expect(page.locator('#tl-assignee-value')).toHaveText('写真 太郎');
	await expect(page.locator('#tl-assignee-value img.avatar')).toHaveAttribute('src', avatarImg);

	// 7. 管理者がコメントで @shashin と打つと、名前に含まれなくても候補に出る（アイコンとふりがな付き）
	await admin.goto('/projects/FACE/issues/1');
	const box = admin.getByRole('textbox', { name: 'コメントを追加' });
	await expect(box).toHaveAttribute('contenteditable', 'true');
	await box.click();
	await admin.keyboard.type('@taro');
	const menu = admin.getByRole('listbox', { name: 'メンションする人' });
	await expect(menu.getByRole('option')).toHaveCount(1);
	const cand = menu.getByRole('option', { name: /写真 太郎/ });
	await expect(cand.locator('img.avatar')).toHaveAttribute('src', avatarImg);
	await expect(cand).toContainText('Shashin Taro');
	await cand.click();
	await expect(admin.locator('#new-comment')).toHaveValue(/^@\[写真 太郎\]\(user:[0-9a-f-]{36}\)/);

	// 8. 写真を外すと、名前の 1 文字目に戻る（外した写真は開けない）
	await page.goto('/account');
	await page.getByRole('button', { name: '写真を外す' }).click();
	await expect(page.getByText('アイコン写真を外しました')).toBeVisible();
	await expect(sidebarAvatar).toHaveAttribute('data-initial', '写');
	await expect.poll(async () => (await page.request.get(src)).status()).toBe(404);
});

test('管理者は削除した課題・課題すべて・プロジェクトを完全に削除でき、同じキーで作り直せる', async ({
	page
}) => {
	await login(page, ADMIN);
	await createProject(page, 'PURGE', '試し取り込み');
	await createIssue(page, 'PURGE', '消す課題');
	await page.getByRole('button', { name: '課題を削除' }).click();
	await page.getByRole('alertdialog').getByRole('button', { name: '課題を削除する' }).click();
	await createIssue(page, 'PURGE', '残す課題');

	// 削除した課題を 1 件、完全に削除する。古い画面（別のタブ）から同じ課題を消しても、エラーにせず一覧を新しくする
	const purgeFromList = async (p: typeof page) => {
		const deleted = p.locator('details.deleted');
		await deleted
			.getByRole('listitem')
			.filter({ hasText: '消す課題' })
			.getByRole('button', { name: '完全に削除' })
			.click();
		await p.getByRole('alertdialog').getByRole('button', { name: '完全に削除する' }).click();
		await expect(deleted).toHaveCount(0);
	};
	const stale = await page.context().newPage();
	for (const p of [page, stale]) {
		await p.goto('/projects/PURGE');
		await p.locator('details.deleted summary', { hasText: '削除した課題 1 件' }).click();
	}
	await purgeFromList(page);
	await expect(page.getByText('課題を 1 件完全に削除しました')).toBeVisible();
	await expect(page.getByRole('link', { name: '残す課題' })).toBeVisible();
	await purgeFromList(stale);
	await expect(stale.getByText('すでに完全に削除されています')).toBeVisible();
	await stale.close();

	// 残す課題（2 番）に送っていないコメントを残す（番号を使い直した別の課題では出さない）
	await page.getByRole('link', { name: '残す課題' }).click();
	const commentBox = page
		.locator('form.new-comment')
		.getByRole('textbox', { name: 'コメントを追加' });
	await expect(commentBox).toHaveAttribute('contenteditable', 'true');
	await commentBox.click();
	await page.keyboard.type('消える課題への書きかけ');
	const hasCommentDraft = () =>
		page.evaluate(() => Object.keys(localStorage).some((k) => k.endsWith(':PURGE:comment:2')));
	await expect.poll(hasCommentDraft).toBe(true);

	// 課題をすべて完全に削除する。キーを打つまで確定できない
	await page.goto('/projects/PURGE/settings');
	await page.getByRole('button', { name: '課題をすべて完全に削除' }).click();
	const dialog = page.getByRole('alertdialog');
	await expect(dialog).toContainText('課題 1 件');
	const confirm = dialog.getByRole('button', { name: '完全に削除する' });
	await expect(confirm).toBeDisabled();
	await dialog.getByLabel('確認のため「PURGE」と入力してください').fill('purge');
	await expect(confirm).toBeDisabled();
	await dialog.getByLabel('確認のため「PURGE」と入力してください').fill('PURGE');
	await confirm.click();
	await expect(page.getByText('課題を 1 件完全に削除しました')).toBeVisible();
	await page.goto('/projects/PURGE');
	await expect(page.getByRole('link', { name: '残す課題' })).toHaveCount(0);
	await createIssue(page, 'PURGE', '新しい課題');
	await expect(page).toHaveURL(/\/projects\/PURGE\/issues\/1$/);
	// 2 番を使い直した課題では、前の 2 番の書きかけを出さずに消す
	await createIssue(page, 'PURGE', '二つ目の新しい課題');
	await expect(page).toHaveURL(/\/projects\/PURGE\/issues\/2$/);
	await expect(commentBox).toHaveAttribute('contenteditable', 'true');
	await expect.poll(hasCommentDraft).toBe(false);
	await expect(page.getByText('保存されていない入力があります')).toHaveCount(0);

	// プロジェクトを完全に削除すると、キーが空いて同じキーで作り直せる
	await page.goto('/projects/PURGE/settings');
	await page.getByRole('button', { name: 'プロジェクトを完全に削除' }).click();
	await page
		.getByRole('alertdialog')
		.getByLabel('確認のため「PURGE」と入力してください')
		.fill('PURGE');
	await page.getByRole('alertdialog').getByRole('button', { name: '完全に削除する' }).click();
	await expect(page).toHaveURL(HOME);
	await page.goto('/projects/PURGE');
	await expect(page.getByRole('heading', { name: '404' })).toBeVisible();
	await createProject(page, 'PURGE', '作り直したプロジェクト');
});
