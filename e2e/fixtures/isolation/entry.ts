import { hello } from "./messages.ftl";
export function run() {
	return hello({ name: "Alice" });
}
