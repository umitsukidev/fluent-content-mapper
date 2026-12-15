import { title } from "./messages.ftl";
import raw from "./messages.ftl?raw";
import url from "./messages.ftl?url";

const source = await (await fetch(url)).text();

export function run() {
	return [title(), raw.trim(), source.trim()].join(" | ");
}
