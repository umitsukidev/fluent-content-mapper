import { createAsyncMessages } from "fluent-content-mapper";

import * as en from "./en.ftl";
const loader = createAsyncMessages({
	en: () => [Promise.resolve(en)],
	fr: () => [import("./fr.ftl")],
});
export async function run() {
	return [en.greeting(), (await loader.load("fr")).greeting()];
}
