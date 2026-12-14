import { createMessages, createAsyncMessages, setLocale } from "fluent-content-mapper";

import * as en from "./en/messages.ftl";
import * as ja from "./ja/messages.ftl";
export async function run() {
	const t = createMessages({ en: [en], ja: [ja] });
	setLocale("en");
	const loader = createAsyncMessages({
		en: () => [import("./en/messages.ftl")],
		ja: () => [import("./ja/messages.ftl")],
	});
	const asyncJa = await loader.load("ja");
	return [
		t.greeting({ name: "Alice" }),
		t.greeting({ name: "太郎" }, { locale: "ja" }),
		asyncJa.greeting({ name: "花子" }),
	];
}
