import { back, a, b, sharedPair, termPair } from "./messages.ftl";
export function run() {
	return {
		localPair: back(),
		a: a(),
		aLabel: a.label(),
		b: b(),
		bLabel: b.label(),
		termPair: termPair(),
		sharedPair: sharedPair(),
	};
}
