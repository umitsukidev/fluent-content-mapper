import { expect, it } from "vitest";

import { isTargetFtlId } from "./module-id.js";

it("identifies target .ftl IDs while excluding virtual and non-ftl modules", () => {
	expect(isTargetFtlId("/app/src/messages.ftl")).toBe("/app/src/messages.ftl");
	expect(isTargetFtlId("/app/src/messages.ftl?import")).toBe("/app/src/messages.ftl");
	expect(isTargetFtlId("\0virtual.ftl")).toBeNull();
	expect(isTargetFtlId("/app/src/main.ts")).toBeNull();
});
