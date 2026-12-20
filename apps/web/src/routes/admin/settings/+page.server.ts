import { appContext } from '#lib/server/context.ts';
import { handleAction } from '#lib/server/errors.ts';
import { removeAppIcon, setAppIcon } from '#lib/server/services/app-icon.ts';
import { getHeavyOpsPolicy, updateHeavyOpsPolicy } from '#lib/server/services/instance-settings.ts';
import { formObject } from '#lib/server/validation.ts';
import type { Actions, PageServerLoad } from './$types';

// 管理者以外は admin/+layout.server.ts が 404 にする。
// サイドバーのアイコンの ID はレイアウトのデータ（appIconId）にあるので、ここでは読まない
export const load: PageServerLoad = async ({ locals }) => {
	return { policy: await getHeavyOpsPolicy(appContext(locals)) };
};

export const actions: Actions = {
	policy: async ({ request, locals }) => {
		const input = formObject(await request.formData());
		return handleAction(async () => {
			await updateHeavyOpsPolicy(appContext(locals), input);
			return { saved: true };
		});
	},
	setAppIcon: async ({ request, locals }) => {
		const file = (await request.formData()).get('image');
		return handleAction(async () => {
			await setAppIcon(appContext(locals), file);
			return { saved: true };
		});
	},
	removeAppIcon: async ({ locals }) => {
		return handleAction(async () => {
			await removeAppIcon(appContext(locals));
			return { saved: true };
		});
	}
};
