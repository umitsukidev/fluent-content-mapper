import { bindLocale, createMessages, type FormatOptions } from "fluent-content-mapper";

import * as en from "./en.ftl";
import * as ja from "./ja.ftl";
const messages = createMessages({ en: [en], ja: [ja] });
const bound = bindLocale(messages, "ja");
function read(profile: typeof messages.profile, options?: FormatOptions) {
	return [
		profile({ user: "Ada" }, options),
		profile.name({ user: "Ada" }, options),
		profile.length({}, options),
		profile.prototype({}, options),
		profile.call({}, options),
		profile.bind({}, options),
		profile.this({}, options),
		Object.keys(profile).sort(),
	];
}
export function run() {
	return [
		read(en.profile),
		read(messages.profile, { locale: "en" }),
		read(bound.profile),
		read(bound.profile, { locale: "en" }),
	];
}
