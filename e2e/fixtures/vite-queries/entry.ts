import { title } from "./messages.ftl";
import raw from "./messages.ftl?raw";
import url from "./messages.ftl?url";

export async function run(serverUrl?: string) {
	// The Node-based module runner has no document URL for root-relative assets.
	const response = await fetch(serverUrl ? new URL(url, serverUrl) : url);
	const source = await response.text();
	return [title(), raw.trim(), source.trim()].join(" | ");
}
