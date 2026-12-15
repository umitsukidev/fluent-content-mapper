import { createMessages } from "fluent-content-mapper";

import * as en from "./src/locales/en/messages.ftl";
import * as ja from "./src/locales/ja/messages.ftl";

const t = createMessages({ en: [en], ja: [ja] });
console.log(
	JSON.stringify({
		en: t.greeting({ name: "Alice" }, { locale: "en" }),
		ja: t.greeting({ name: "太郎" }, { locale: "ja" }),
	}),
);
