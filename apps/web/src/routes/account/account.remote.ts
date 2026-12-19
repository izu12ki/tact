import * as v from 'valibot';
import { command } from '$app/server';
import { locales } from '#lib/paraglide/runtime.js';
import { remoteContext, runCommand } from '#lib/server/remote-helpers.ts';
import { saveLocale } from '#lib/server/services/profile.ts';

/** 表示言語をアカウントに保存する（通知のメール・Slack の言語。画面の言語は Cookie で、画面が saveLocale で書く） */
export const saveAccountLocale = command(v.picklist(locales), (locale) =>
	runCommand(() => saveLocale(remoteContext(), locale))
);
