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

it("ignores a leading UTF-8 BOM when computing diagnostic columns", () => {
	const source = "\uFEFFbad = { -missing }\nnext = { -other }\n";
	expect(offsetToLineColumn(source, 0)).toEqual({ line: 1, column: 1 });
	expect(offsetToLineColumn(source, 1)).toEqual({ line: 1, column: 1 });
	expect(offsetToLineColumn(source, 9)).toEqual({ line: 1, column: 9 });
	expect(offsetToLineColumn(source, 20)).toEqual({ line: 2, column: 1 });
	const message = formatDiagnosticsError("messages.ftl", source, [
		{
			start: 9,
			length: 8,
			messageText: "Unknown term: -missing",
			code: 1004,
		},
	]);
	expect(message).toBe("[fluent] messages.ftl:1:9: Unknown term: -missing");
});
