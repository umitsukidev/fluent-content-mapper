export type Edit =
	| { file: string; source: string; recreate?: boolean }
	| { options: { useIsolating?: boolean; sharedTerms?: string[] } };

interface Scenario {
	name: string;
	fixture: string;
	initial: string;
	changes: { edit: Edit; expected: string }[];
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
		name: "isolation setting",
		fixture: "isolation",
		initial: "Hello, \u2068Alice\u2069!",
		changes: [{ edit: { options: { useIsolating: false } }, expected: "Hello, Alice!" }],
	},
];
