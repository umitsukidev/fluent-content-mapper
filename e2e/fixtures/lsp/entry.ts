import { bindLocale, createAsyncMessages, createMessages } from "fluent-content-mapper";

import * as enCommon from "./en/common.ftl";
import * as en from "./en/messages.ftl";
import { appTitle, itemCount, loginInput, searchBox, updatedAt, welcome } from "./en/messages.ftl";
import * as jaCommon from "./ja/common.ftl";
import * as ja from "./ja/messages.ftl";

const single = createMessages([enCommon, en]);
const t = createMessages({
	en: [enCommon, en],
	ja: [jaCommon, ja],
});

const boundSingle = bindLocale(en, "en");
const boundMulti = bindLocale(t, "ja");

const singleLoader = createAsyncMessages(() => [
	import("./en/common.ftl"),
	import("./en/messages.ftl"),
]);

const loader = createAsyncMessages({
	en: () => [import("./en/common.ftl"), import("./en/messages.ftl")],
	ja: () => [import("./ja/common.ftl"), import("./ja/messages.ftl")],
});

export async function run(locale: "en" | "ja") {
	const directTitle = appTitle();
	const directWelcome = welcome({ name: "Alice" });
	const directCount = itemCount({ count: 42 });
	const directUpdated = updatedAt({ date: new Date() });
	const directInputAttr = loginInput.placeholder();
	const directInputAria = loginInput.ariaLabel();
	const directSearch = searchBox();
	const directSearchAttr = searchBox.placeholder();
	const namespaceWelcome = en.welcome({ name: "Bob" });

	const singleClose = single.close();
	const singleWelcome = single.welcome({ name: "Alice" });
	const singleInputAttr = single.loginInput.placeholder();
	const singleSearch = single.searchBox();
	const singleSearchAttr = single.searchBox.placeholder();

	const multiClose = t.close();
	const multiTitle = t.appTitle();
	const multiWelcome = t.welcome({ name: "太郎" });
	const multiInput = t.loginInput.placeholder();
	const multiInputAria = t.loginInput.ariaLabel();
	const multiSearch = t.searchBox();
	const multiSearchAttr = t.searchBox.placeholder();
	const multiDiffShared = t.different.shared({ first: "one", second: "two" });
	const multiDiffName = t.different.name();
	const multiDiffLength = t.different.length();
	const multiSparseExtra = t.sparse.extra();

	const boundSingleWelcome = boundSingle.welcome({ name: "Alice" });
	const boundSingleAttr = boundSingle.loginInput.placeholder();
	const boundMultiWelcome = boundMulti.welcome({ name: "太郎" });
	const boundMultiAttr = boundMulti.loginInput.placeholder();
	const boundMultiSearchAttr = boundMulti.searchBox.placeholder();

	const loadedSingle = await singleLoader.load();
	const asyncSingleClose = loadedSingle.close();
	const asyncSingleWelcome = loadedSingle.welcome({ name: "Alice" });
	const asyncSingleAttr = loadedSingle.loginInput.placeholder();

	const loaded = await loader.load("ja");
	const asyncMultiClose = loaded.close();
	const asyncMultiWelcome = loaded.welcome({ name: "太郎" });
	const asyncMultiAttr = loaded.loginInput.placeholder();
	const asyncMultiDiffLength = loaded.different.length();

	const dynamic = await loader.load(locale);
	const dynamicWelcome = dynamic.welcome({ name: "Alice" });
	const dynamicShared = dynamic.different.shared({ first: "one", second: "two" });

	return [
		dynamicWelcome,
		dynamicShared,
		directTitle,
		directWelcome,
		directCount,
		directUpdated,
		directInputAttr,
		directInputAria,
		directSearch,
		directSearchAttr,
		namespaceWelcome,
		singleClose,
		singleWelcome,
		singleInputAttr,
		singleSearch,
		singleSearchAttr,
		multiClose,
		multiTitle,
		multiWelcome,
		multiInput,
		multiInputAria,
		multiSearch,
		multiSearchAttr,
		multiDiffShared,
		multiDiffName,
		multiDiffLength,
		multiSparseExtra,
		boundSingleWelcome,
		boundSingleAttr,
		boundMultiWelcome,
		boundMultiAttr,
		boundMultiSearchAttr,
		asyncSingleClose,
		asyncSingleWelcome,
		asyncSingleAttr,
		asyncMultiClose,
		asyncMultiWelcome,
		asyncMultiAttr,
		asyncMultiDiffLength,
	];
}
