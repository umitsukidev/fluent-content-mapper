import {
	bindLocale,
	createAsyncMessages,
	createMessages,
	setLocale,
	setLocaleResolver,
} from "fluent-content-mapper";

import * as enCommon from "./locales/en/common.ftl";
import {
	appTitle,
	button,
	itemCount,
	language,
	loginInput,
	saveButton,
	searchBox,
	updatedAt,
	welcome,
} from "./locales/en/messages.ftl";
import * as en from "./locales/en/messages.ftl";
import * as jaCommon from "./locales/ja/common.ftl";
import * as ja from "./locales/ja/messages.ftl";

export const a: string = appTitle();
export const b: string = saveButton();
export const c: string = welcome({ name: "Alice" });
export const d: string = itemCount({ count: 42 });
export const e: string = updatedAt({ date: new Date() });
export const f: string = loginInput.placeholder();
export const g: string = loginInput.ariaLabel();
export const h: string = searchBox();
export const i: string = searchBox.placeholder();
export const btn: string = button();
export const btnLabel: string = button.label();
export const lang: string = language({ locale: "ja" });

const single = createMessages([enCommon, en]);
const choice = Math.random() ? en : ja;
createMessages([choice, enCommon]);
createMessages([enCommon, choice]);
createAsyncMessages(() => [Promise.resolve(choice), Promise.resolve(enCommon)]);
createAsyncMessages(() => [Promise.resolve(enCommon), Promise.resolve(choice)]);
export const singleClose: string = single.close();
export const singleWelcome: string = single.welcome({ name: "Alice" });
const t = createMessages({ en: [enCommon, en], ja: [jaCommon, ja] });
setLocale("ja");
setLocaleResolver(() => undefined);
export const j: string = t.welcome({ name: "太郎" });
export const k: string = t.welcome({ name: "Alice" }, { locale: "en" });
export const closeJa: string = t.close();
const bound = bindLocale(t, "ja");
export const l: string = bound.language({ locale: "en" });
export const mixed: string = t.different({ locale: "value" });
export const shared: string = t.different.shared({ first: "one", second: "two" });
export const optional: string | undefined = t.different.name();
export const groupOptional: string | undefined = t.group.japanese();
export const sparse: string | undefined = t.sparse.extra();
export const typed: string = t.typed({ count: 1 });

const singleLoader = createAsyncMessages(() => [
	import("./locales/en/common.ftl"),
	import("./locales/en/messages.ftl"),
]);
const loader = createAsyncMessages({
	en: () => [import("./locales/en/common.ftl"), import("./locales/en/messages.ftl")],
	ja: () => [import("./locales/ja/common.ftl"), import("./locales/ja/messages.ftl")],
});
const regional = createAsyncMessages({
	"ja-JP": () => [Promise.resolve(ja)],
	"zh-Hant-TW": () => [Promise.resolve(en)],
});
export async function checkLoaded() {
	await regional.preload("JA");
	(await regional.load("ja")).different.length();
	(await regional.load("zh-HANT")).different.name();
	const loadedSingle = await singleLoader.load();
	const singleAsyncClose: string = loadedSingle.close();
	const loaded = await loader.load("ja");
	const loadedClose: string = loaded.close({}, { locale: "ja" });
	const dynamic = await loader.load(Math.random() ? "en" : "ja");
	dynamic.different({ locale: "en" }, { locale: "ja" });
	dynamic.different.shared({ first: "a", second: "b" });
	const exact: string = loaded.different({ locale: "value" });
	const exactAttr: string = loaded.different.length();
	return [singleAsyncClose, loadedClose, exact, exactAttr];
}
