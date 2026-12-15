import { expect, it } from "vitest";

import { formatDiagnosticsError, offsetToLineColumn } from "./diagnostics.js";

it("formats diagnostics with 1-based line and column positions", () => {
	const source = "ok = OK\nbad = { -missing }\n";
	expect(offsetToLineColumn(source, 8)).toEqual({ line: 2, column: 1 });
	const message = formatDiagnosticsError("messages.ftl", source, [
		{
			start: 16,
			length: 8,
			messageText: "Unknown term: -missing",
			code: 1004,
		},
	]);
	expect(message).toBe("[fluent] messages.ftl:2:9: Unknown term: -missing");
});
