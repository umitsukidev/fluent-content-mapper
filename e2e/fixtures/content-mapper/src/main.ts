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

const a: string = appTitle();
const b: string = saveButton();
const c: string = welcome({ name: "Alice" });
const d: string = itemCount({ count: 42 });
const e: string = updatedAt({ date: new Date() });
const f: string = loginInput.placeholder();
const g: string = loginInput.ariaLabel();
const h: string = searchBox();
const i: string = searchBox.placeholder();
const btn: string = button();
const btnLabel: string = button.label();
const lang: string = language({ locale: "ja" });

const single = createMessages([enCommon, en]);
const choice = Math.random() ? en : ja;
createMessages([choice, enCommon]);
createMessages([enCommon, choice]);
createAsyncMessages(() => [Promise.resolve(choice), Promise.resolve(enCommon)]);
createAsyncMessages(() => [Promise.resolve(enCommon), Promise.resolve(choice)]);
const singleClose: string = single.close();
const singleWelcome: string = single.welcome({ name: "Alice" });
const t = createMessages({ en: [enCommon, en], ja: [jaCommon, ja] });
setLocale("ja");
setLocaleResolver(() => undefined);
const j: string = t.welcome({ name: "太郎" });
const k: string = t.welcome({ name: "Alice" }, { locale: "en" });
const closeJa: string = t.close();
const bound = bindLocale(t, "ja");
const l: string = bound.language({ locale: "en" });
const mixed: string = t.different({ locale: "value" });
const shared: string = t.different.shared({ first: "one", second: "two" });
const optional: string | undefined = t.different.name();
const groupOptional: string | undefined = t.group.japanese();
const sparse: string | undefined = t.sparse.extra();
const typed: string = t.typed({ count: 1 });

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
async function checkLoaded() {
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
	[singleAsyncClose, loadedClose, exact, exactAttr];
}
[
	singleClose,
	singleWelcome,
	closeJa,
	singleLoader,
	loader,
	checkLoaded,
	mixed,
	shared,
	optional,
	groupOptional,
	sparse,
	typed,
];
[a, b, c, d, e, f, g, h, i, j, k, l, btn, btnLabel, lang];
