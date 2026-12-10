import { describe, expect, it } from "vitest";

import { licenseRequirements } from "./generate-rust-licenses.js";

describe("licenseRequirements", () => {
	it("collects distinct SPDX requirements, including exceptions", () => {
		expect(
			licenseRequirements([
				{ license: "(MIT OR Apache-2.0) AND Unicode-3.0" },
				{ license: "Apache-2.0 WITH LLVM-exception OR MIT" },
				{ license: null },
			]),
		).toEqual(["Apache-2.0", "Apache-2.0 WITH LLVM-exception", "MIT", "Unicode-3.0"]);
	});
});
