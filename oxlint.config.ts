import { defineConfig } from "oxlint";

export default defineConfig({
	rules: {
		"typescript/no-deprecated": "warn",
	},
	options: {
		typeAware: true,
		typeCheck: false,
	},
});
