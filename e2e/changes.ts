import type { Bundler } from "./targets.ts";

export type Edit =
	| { file: string; source: string; recreate?: boolean }
	| { options: { useIsolating?: boolean; sharedTerms?: string[] } };

interface Scenario {
	name: string;
	fixture: string;
	initial: string;
	changes: { edit: Edit; expected?: string; error?: string | RegExp }[];
}

export const scenarios: Scenario[] = [
	{
		name: "message updates and recreation",
		fixture: "isolation",
		initial: "Hello, \u2068Alice\u2069!",
		changes: [
			{
				edit: { file: "messages.ftl", source: "hello = Hi { $name }" },
				expected: "Hi \u2068Alice\u2069",
			},
			{
				edit: { file: "messages.ftl", source: "hello = Welcome { $name }", recreate: true },
				expected: "Welcome \u2068Alice\u2069",
			},
		],
	},
	{
		name: "shared term updates and recreation",
		fixture: "updates",
		initial: "Hello Alpha",
		changes: [
			{ edit: { file: "terms.ftl", source: "-brand = Beta" }, expected: "Hello Beta" },
			{
				edit: { file: "terms.ftl", source: "-brand = Restored", recreate: true },
				expected: "Hello Restored",
			},
		],
	},
	{
		name: "reconfigured shared term and subsequent edits",
		fixture: "updates",
		initial: "Hello Alpha",
		changes: [
			{ edit: { options: { sharedTerms: ["./other.ftl"] } }, expected: "Hello Gamma" },
			{ edit: { file: "other.ftl", source: "-brand = Delta" }, expected: "Hello Delta" },
		],
	},
	{
		name: "broken tsconfig recovery",
		fixture: "updates",
		initial: "Hello Alpha",
		changes: [
			{
				edit: { file: "tsconfig.json", source: "{ invalid json" },
				error: /Invalid JSONC|Failed to load tsconfig/,
			},
			{
				edit: {
					file: "tsconfig.json",
					source: `{
	"compilerOptions": {
		"target": "ESNext",
		"module": "ESNext",
		"moduleResolution": "bundler",
		"strict": true,
		"noEmit": true,
		"types": [],
		"skipLibCheck": true,
	},
	"contentMappers": [
		{
			"package": "fluent-content-mapper",
			"extensions": [".ftl"],
			"options": {
				"defaultLocale": "en",
				"sharedTerms": ["./other.ftl"],
				"useIsolating": false,
			},
		},
	], // trailing comma followed by comment
}`,
				},
				expected: "Hello Gamma",
			},
		],
	},
	{
		name: "inherited tsconfig updates and recreation",
		fixture: "extends",
		initial: "Hello Extended Brand World",
		changes: [
			{
				edit: { file: "base/terms.ftl", source: "-brand = Updated Brand" },
				expected: "Hello Updated Brand World",
			},
			{
				edit: {
					file: "base/tsconfig.base.json",
					source: `{
	"compilerOptions": {
		"target": "ESNext",
		"module": "ESNext",
		"moduleResolution": "bundler",
		"strict": true,
		"noEmit": true,
		"types": [],
		"skipLibCheck": true,
	},
	"contentMappers": [
		{
			"package": "fluent-content-mapper",
			"extensions": [".ftl"],
			"options": {
				"defaultLocale": "en",
				"sharedTerms": ["./terms.ftl"],
				"useIsolating": true,
			},
		},
	], // trailing comma followed by comment
}`,
					recreate: true,
				},
				expected: "Hello \u2068Updated Brand\u2069 \u2068World\u2069",
			},
		],
	},
	{
		name: "isolation setting",
		fixture: "isolation",
		initial: "Hello, \u2068Alice\u2069!",
		changes: [{ edit: { options: { useIsolating: false } }, expected: "Hello, Alice!" }],
	},
];

// Vite owns ?raw and ?url. Its dev server serves an asset URL while its library
// build inlines the asset, so both paths must return the original Fluent source.
export const viteQueries: Scenario = {
	name: "Vite asset queries",
	fixture: "vite-queries",
	initial: "Hello | title = Hello | title = Hello",
	changes: [
		{
			edit: { file: "messages.ftl", source: "title = Updated" },
			expected: "Updated | title = Updated | title = Updated",
		},
	],
};

export function devScenarios(target: Bundler) {
	return target === "vite" ? [...scenarios, viteQueries] : scenarios;
}
