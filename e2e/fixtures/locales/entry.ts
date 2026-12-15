import { createAsyncMessages, createMessages, setLocale } from "fluent-content-mapper";

import * as enCommon from "./en/common.ftl";
import * as en from "./en/messages.ftl";
import * as jaCommon from "./ja/common.ftl";
import * as ja from "./ja/messages.ftl";

export async function run() {
	const single = createMessages([enCommon, en]);
	const singleLoader = createAsyncMessages(() => [
		import("./en/common.ftl"),
		import("./en/messages.ftl"),
	]);
	const singleAsync = await singleLoader.load();

	const t = createMessages({
		en: [enCommon, en],
		"ja-JP": [jaCommon, ja],
	});
	setLocale("en");
	const loader = createAsyncMessages({
		en: () => [import("./en/common.ftl"), import("./en/messages.ftl")],
		"ja-JP": () => [import("./ja/common.ftl"), import("./ja/messages.ftl")],
	});
	async function brandGreeting(locale: "en" | "ja") {
		const messages = await loader.load(locale);
		return messages.brandGreeting({ locale: "en" }, { locale: "ja" });
	}
	await loader.preload("JA");
	const asyncJa = await loader.load("ja");
	return [
		en.consumer({}, { locale: "en" }),
		en.consumer({}, { locale: "ja" }),
		ja.consumer({}, { locale: "en" }),
		ja.consumer({}, { locale: "ja" }),
		single.close(),
		single.greeting({ name: "Alice" }),
		singleAsync.close(),
		singleAsync.greeting({ name: "Bob" }),
		t.close(),
		t.greeting({ name: "Alice" }),
		t.close({}, { locale: "ja" }),
		t.greeting({ name: "太郎" }, { locale: "ja" }),
		asyncJa.close(),
		asyncJa.greeting({ name: "花子" }),
		await brandGreeting("en"),
		await brandGreeting("ja"),
	];
}
