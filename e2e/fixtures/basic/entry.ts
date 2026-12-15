import {
	first,
	last,
	only,
	mixed,
	published,
	appTitle,
	button,
	itemCount,
	language,
	loginInput,
	searchBox,
	welcome,
} from "./messages.ftl";
export function run() {
	return {
		first: first({ name: "Bob" }),
		last: last({ name: "Bob" }),
		only: only(),
		mixed: mixed.text({ name: "Bob" }),
		appTitle: appTitle(),
		published: published({ date: new Date("2020-06-15T12:00:00Z") }),
		welcome: welcome({ name: "Alice" }),
		language: language({ locale: "ja" }),
		button: button(),
		itemCount: itemCount({ count: 1500 }),
		placeholder: loginInput.placeholder(),
		ariaLabel: loginInput.ariaLabel(),
		searchValue: searchBox(),
		searchPlaceholder: searchBox.placeholder(),
	};
}
