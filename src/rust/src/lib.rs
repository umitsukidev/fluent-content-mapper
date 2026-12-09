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
use tsify::{Ts, Tsify};
use types::{AnalyzeInput, AnalyzeOutput, SharedTermsJsInput, SharedTermsJsOutput};
use wasm_bindgen::{JsError, prelude::wasm_bindgen};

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
    let (js_code, referenced_shared_terms) = emit_js_module(
        &bundle,
        runtime_import,
        shared_terms_import,
        input.default_locale.as_deref(),
    );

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

#[wasm_bindgen(js_name = analyzeFtl)]
pub fn analyze_ftl_wasm(input: Ts<AnalyzeInput>) -> Result<Ts<AnalyzeOutput>, JsError> {
    let parsed = input.to_rust()?;
    let output = analyze_ftl(parsed);
    Ok(output.into_ts()?)
}

#[wasm_bindgen(js_name = generateSharedTermsJs)]
pub fn generate_shared_terms_js_wasm(
    input: Ts<SharedTermsJsInput>,
) -> Result<Ts<SharedTermsJsOutput>, JsError> {
    let parsed = input.to_rust()?;
    let output = generate_shared_terms_js(parsed);
    Ok(output.into_ts()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use types::{SharedTermFile, diag_code};
    use wasm_bindgen_test::wasm_bindgen_test;

    #[wasm_bindgen_test]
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
            default_locale: Some("ja".to_string()),
        });

        assert!(
            out.diagnostics.is_empty(),
            "diagnostics: {:?}",
            out.diagnostics
        );
        assert!(out.ts_code.contains("export declare const welcome: (args: { readonly name: string | number }, options?: FormatOptions) => string;"));
        assert!(
            out.ts_code
                .contains("export declare const saveButton: (options?: FormatOptions) => string;")
        );
        assert!(out.ts_code.contains("readonly count: number"));
        assert!(out.ts_code.contains("readonly date: Date | number"));
        assert!(out.ts_code.contains("export declare const loginInput: {"));
        assert!(
            out.ts_code
                .contains("readonly ariaLabel: (options?: FormatOptions) => string;")
        );
        assert!(
            out.ts_code.contains(
                "export declare const searchBox: ((options?: FormatOptions) => string) & {"
            )
        );
        assert!(out.ts_code.contains("Greeting"));
        assert!(out.ts_code.contains("Welcome, { $name }!"));
        assert!(out.js_code.contains(r#"createFluentScope("ja")"#));
        assert!(out.js_code.contains("_scope.defineMessageWithArgs("));
        assert!(out.js_code.contains("_scope.defineMessage("));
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

    #[wasm_bindgen_test]
    fn detects_syntax_and_reference_errors_with_utf16_spans() {
        let source = "hello = こんにちは\nbad = { -missing }\ngarb@ge\n";
        let out = analyze_ftl(AnalyzeInput {
            file_name: "err.ftl".to_string(),
            source: source.to_string(),
            shared_terms: vec![],
            runtime_import: None,
            shared_terms_import: None,
            default_locale: None,
        });
        assert!(
            out.diagnostics
                .iter()
                .any(|d| d.code == diag_code::SYNTAX_ERROR)
        );
        assert!(
            out.diagnostics
                .iter()
                .any(|d| d.code == diag_code::UNDEFINED_TERM)
        );
    }

    #[wasm_bindgen_test]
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
            default_locale: None,
        });
        assert!(
            out.diagnostics.is_empty(),
            "diagnostics: {:?}",
            out.diagnostics
        );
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

    #[wasm_bindgen_test]
    fn isolates_term_parameters_from_calling_message_scope() {
        let source = "\
-brand = { $variant }
title = { -brand(variant: \"Example\") }
dynamic-title = { -brand(variant: \"Example\") } { $v }
shared-title = { -shared-brand(kind: \"Pro\") }
";
        let out = analyze_ftl(AnalyzeInput {
            file_name: "terms.ftl".to_string(),
            source: source.to_string(),
            shared_terms: vec![SharedTermFile {
                path: "shared.ftl".to_string(),
                source: "-shared-brand = { $kind }\n".to_string(),
                locale: None,
            }],
            runtime_import: None,
            shared_terms_import: None,
            default_locale: None,
        });
        assert!(
            out.diagnostics.is_empty(),
            "diagnostics: {:?}",
            out.diagnostics
        );
        assert!(
            out.ts_code
                .contains("export declare const title: (options?: FormatOptions) => string;")
        );
        assert!(
            out.ts_code
                .contains("export declare const sharedTitle: (options?: FormatOptions) => string;")
        );
        assert!(
            out.ts_code.contains(
                "export declare const dynamicTitle: (args: { readonly v: string | number }, options?: FormatOptions) => string;"
            )
        );
        assert!(!out.ts_code.contains("readonly variant"));
        assert!(!out.ts_code.contains("readonly kind"));
    }

    #[wasm_bindgen_test]
    fn detects_cycles_at_pattern_granularity() {
        let valid_source = "\
button = { button.label }
    .label = Save
";
        let valid_out = analyze_ftl(AnalyzeInput {
            file_name: "button.ftl".to_string(),
            source: valid_source.to_string(),
            shared_terms: vec![],
            runtime_import: None,
            shared_terms_import: None,
            default_locale: None,
        });
        assert!(
            valid_out.diagnostics.is_empty(),
            "diagnostics: {:?}",
            valid_out.diagnostics
        );
        assert!(valid_out.js_code.contains("defineResource("));
        assert!(
            valid_out
                .js_code
                .contains("_scope.defineMessageFromResource(")
        );

        let cyclic_source = "\
bad = { bad.label }
    .label = { bad }
";
        let cyclic_out = analyze_ftl(AnalyzeInput {
            file_name: "cyclic.ftl".to_string(),
            source: cyclic_source.to_string(),
            shared_terms: vec![],
            runtime_import: None,
            shared_terms_import: None,
            default_locale: None,
        });
        assert!(
            cyclic_out
                .diagnostics
                .iter()
                .any(|d| d.code == diag_code::CIRCULAR_REFERENCE)
        );
    }
}
