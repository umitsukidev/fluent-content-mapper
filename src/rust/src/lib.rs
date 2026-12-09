pub mod analyzer;
pub mod codegen_js;
pub mod codegen_ts;
pub mod identifier;
pub mod pattern;
pub mod types;
pub mod utf16;

use analyzer::analyze_resource;
use codegen_js::{emit_js_module, emit_shared_terms_js};
use codegen_ts::emit_ts_module;
use serde::Serialize;
use types::{AnalyzeInput, AnalyzeOutput, SharedTermsJsInput, SharedTermsJsOutput};

pub fn analyze_ftl(input: AnalyzeInput) -> AnalyzeOutput {
	let runtime_import = input
		.runtime_import
		.as_deref()
		.unwrap_or("fluent-content-mapper/runtime");
	let shared_terms_import = input
		.shared_terms_import
		.as_deref()
		.unwrap_or("virtual:fluent-content-mapper/shared-terms");

	let bundle = analyze_resource(&input);
	let ts = emit_ts_module(&bundle, runtime_import);
	let (js_code, referenced_shared_terms) =
		emit_js_module(&bundle, runtime_import, shared_terms_import);

	AnalyzeOutput {
		ts_code: ts.ts_code,
		js_code,
		mappings: ts.mappings,
		diagnostics: bundle.diagnostics,
		referenced_shared_terms,
	}
}

pub fn generate_shared_terms_js(input: SharedTermsJsInput) -> SharedTermsJsOutput {
	emit_shared_terms_js(&input)
}

#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
	let mut buf = Vec::<u8>::with_capacity(len);
	let ptr = buf.as_mut_ptr();
	std::mem::forget(buf);
	ptr
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
	if !ptr.is_null() && len > 0 {
		unsafe {
			drop(Vec::from_raw_parts(ptr, len, len));
		}
	}
}

fn pack_json_output<T: Serialize>(value: &T) -> u64 {
	let bytes = serde_json::to_vec(value).expect("serialize output");
	let len = bytes.len();
	let ptr = alloc(len);
	unsafe {
		std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, len);
	}
	((ptr as usize as u64) << 32) | (len as u64)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn analyze_ftl_json(ptr: *const u8, len: usize) -> u64 {
	let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
	let input: AnalyzeInput = serde_json::from_slice(slice).expect("valid AnalyzeInput JSON");
	let output = analyze_ftl(input);
	pack_json_output(&output)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn shared_terms_js_json(ptr: *const u8, len: usize) -> u64 {
	let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
	let input: SharedTermsJsInput =
		serde_json::from_slice(slice).expect("valid SharedTermsJsInput JSON");
	let output = generate_shared_terms_js(input);
	pack_json_output(&output)
}

#[cfg(test)]
mod tests {
	use super::*;
	use types::{SharedTermFile, diag_code};

	#[test]
	fn analyzes_messages_attributes_and_types() {
		let source = "\
-brand = Fluent
# Greeting
welcome = Welcome, { $name }!
save-button = Save
item-count = { NUMBER($count) } items
updated-at = Updated { DATETIME($date) }
login-input =
    .placeholder = Email
    .aria-label = Email address
search-box = Search
    .placeholder = Type...
brand-title = { -brand } App
";
		let out = analyze_ftl(AnalyzeInput {
			file_name: "messages.ftl".to_string(),
			source: source.to_string(),
			shared_terms: vec![],
			runtime_import: None,
			shared_terms_import: None,
		});

		assert!(out.diagnostics.is_empty(), "diagnostics: {:?}", out.diagnostics);
		assert!(out.ts_code.contains("export declare const welcome: (args: { readonly name: string | number }, options?: FormatOptions) => string;"));
		assert!(out.ts_code.contains("export declare const saveButton: (options?: FormatOptions) => string;"));
		assert!(out.ts_code.contains("readonly count: number"));
		assert!(out.ts_code.contains("readonly date: Date | number"));
		assert!(out.ts_code.contains("export declare const loginInput: {"));
		assert!(out.ts_code.contains("readonly ariaLabel: (options?: FormatOptions) => string;"));
		assert!(out.ts_code.contains("export declare const searchBox: ((options?: FormatOptions) => string) & {"));
		assert!(out.ts_code.contains("Greeting"));
		assert!(out.ts_code.contains("Welcome, { $name }!"));
		assert!(out.js_code.contains("defineAttributeGroup"));
		assert!(out.js_code.contains("defineMessageWithAttributes"));
		assert!(out.js_code.contains("/* @__PURE__ */"));

		// Verify mappings are strictly ordered and disjoint in both virtual and original spaces.
		for pair in out.mappings.windows(2) {
			let a = pair[0];
			let b = pair[1];
			assert!(a[0] + a[1] <= b[0], "virtual overlap: {a:?} vs {b:?}");
			assert!(a[2] + a[3] <= b[2], "original overlap: {a:?} vs {b:?}");
		}
	}

	#[test]
	fn detects_syntax_and_reference_errors_with_utf16_spans() {
		let source = "hello = こんにちは\nbad = { -missing }\ngarb@ge\n";
		let out = analyze_ftl(AnalyzeInput {
			file_name: "err.ftl".to_string(),
			source: source.to_string(),
			shared_terms: vec![],
			runtime_import: None,
			shared_terms_import: None,
		});
		assert!(out.diagnostics.iter().any(|d| d.code == diag_code::SYNTAX_ERROR));
		assert!(out.diagnostics.iter().any(|d| d.code == diag_code::UNDEFINED_TERM));
	}

	#[test]
	fn resolves_shared_terms_across_locales() {
		let out = analyze_ftl(AnalyzeInput {
			file_name: "app.ftl".to_string(),
			source: "title = { -brand } Portal\n".to_string(),
			shared_terms: vec![
				SharedTermFile {
					path: "en/terms.ftl".to_string(),
					source: "-brand = Acme\n".to_string(),
					locale: Some("en".to_string()),
				},
				SharedTermFile {
					path: "ja/terms.ftl".to_string(),
					source: "-brand = アクメ\n".to_string(),
					locale: Some("ja".to_string()),
				},
			],
			runtime_import: None,
			shared_terms_import: None,
		});
		assert!(out.diagnostics.is_empty(), "diagnostics: {:?}", out.diagnostics);
		assert_eq!(out.referenced_shared_terms, vec!["brand"]);
		assert!(out.js_code.contains("_st_brand"));

		let shared_js = generate_shared_terms_js(SharedTermsJsInput {
			shared_terms: vec![
				SharedTermFile {
					path: "en/terms.ftl".to_string(),
					source: "-brand = Acme\n".to_string(),
					locale: Some("en".to_string()),
				},
				SharedTermFile {
					path: "ja/terms.ftl".to_string(),
					source: "-brand = アクメ\n".to_string(),
					locale: Some("ja".to_string()),
				},
			],
			runtime_import: None,
		});
		assert!(shared_js.diagnostics.is_empty());
		assert!(shared_js.js_code.contains("defineLocaleTerm"));
		assert!(shared_js.js_code.contains("_st_brand"));
	}
}
