use super::*;
use types::{FtlDiagnostic, SharedTermFile, diag_code};
use wasm_bindgen_test::wasm_bindgen_test;

struct TestOutput {
    ts_code: String,
    js_code: String,
    mappings: Vec<[u32; 5]>,
    diagnostics: Vec<FtlDiagnostic>,
}

fn compile_both(input: AnalyzeInput) -> TestOutput {
    let ts = compile_ftl_to_ts(input.clone());
    let js = compile_ftl_to_js(input);
    assert_eq!(ts.diagnostics, js.diagnostics);
    TestOutput {
        ts_code: ts.ts_code,
        js_code: js.js_code,
        mappings: ts.mappings,
        diagnostics: ts.diagnostics,
    }
}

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
    let out = compile_both(AnalyzeInput {
        file_name: "messages.ftl".to_string(),
        source: source.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: Some("ja".to_string()),
        use_isolating: None,
    });

    assert!(
        out.diagnostics.is_empty(),
        "diagnostics: {:?}",
        out.diagnostics
    );
    assert!(out.ts_code.contains("export declare const welcome: (args: { readonly name: string | number }, options?: FormatOptions) => string;"));
    assert!(
        out.ts_code
            .contains("export declare const saveButton: (args?: Record<string, never>, options?: FormatOptions) => string;")
    );
    assert!(out.ts_code.contains("readonly count: number"));
    assert!(out.ts_code.contains("readonly date: Date | number"));
    assert!(out.ts_code.contains("export declare const loginInput: {"));
    assert!(out.ts_code.contains(
        "readonly ariaLabel: (args?: Record<string, never>, options?: FormatOptions) => string;"
    ));
    assert!(
        out.ts_code
            .contains("export declare const searchBox: ((args?: Record<string, never>, options?: FormatOptions) => string) & {")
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
    let out = compile_both(AnalyzeInput {
        file_name: "err.ftl".to_string(),
        source: source.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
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
    let out = compile_both(AnalyzeInput {
        file_name: "app.ftl".to_string(),
        source: "title = { -brand } Portal\n".to_string(),
        shared_terms: vec![
            SharedTermFile {
                path: "en/terms.ftl".to_string(),
                source: "-brand = Example\n".to_string(),
                locale: Some("en".to_string()),
            },
            SharedTermFile {
                path: "ja/terms.ftl".to_string(),
                source: "-brand = サンプル\n".to_string(),
                locale: Some("ja".to_string()),
            },
        ],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        out.diagnostics.is_empty(),
        "diagnostics: {:?}",
        out.diagnostics
    );
    assert!(
        out.js_code
            .contains("import { _st_brand } from \"fluent-content-mapper/shared-terms\";")
    );

    let shared_js = generate_shared_terms_js(SharedTermsJsInput {
        shared_terms: vec![
            SharedTermFile {
                path: "en/terms.ftl".to_string(),
                source: "-brand = Example\n".to_string(),
                locale: Some("en".to_string()),
            },
            SharedTermFile {
                path: "ja/terms.ftl".to_string(),
                source: "-brand = サンプル\n".to_string(),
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
    let out = compile_both(AnalyzeInput {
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
        use_isolating: None,
    });
    assert!(
        out.diagnostics.is_empty(),
        "diagnostics: {:?}",
        out.diagnostics
    );
    assert!(
        out.ts_code
            .contains("export declare const title: (args?: Record<string, never>, options?: FormatOptions) => string;")
    );
    assert!(
        out.ts_code
            .contains("export declare const sharedTitle: (args?: Record<string, never>, options?: FormatOptions) => string;")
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
    let valid_out = compile_both(AnalyzeInput {
        file_name: "button.ftl".to_string(),
        source: valid_source.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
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
    let cyclic_out = compile_both(AnalyzeInput {
        file_name: "cyclic.ftl".to_string(),
        source: cyclic_source.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        cyclic_out
            .diagnostics
            .iter()
            .any(|d| d.code == diag_code::CIRCULAR_REFERENCE)
    );
}

#[wasm_bindgen_test]
fn condenses_mutual_message_attribute_cycle_into_single_resource() {
    let source = "\
a = { b.label }
    .label = A
b = { a.label }
    .label = B
c = { a } { b }
";
    let out = compile_both(AnalyzeInput {
        file_name: "mutual_msg.ftl".to_string(),
        source: source.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        out.diagnostics.is_empty(),
        "diagnostics: {:?}",
        out.diagnostics
    );
    assert_eq!(out.js_code.matches("defineResource(").count(), 1);
    assert!(
        out.js_code
            .contains("const _scc_a = /* @__PURE__ */ defineResource(")
    );
    assert!(!out.js_code.contains("_scc_a, _scc_a"));
    assert!(
        out.js_code
            .contains("_scope.defineMessageFromResource(\"a\", _scc_a)")
    );
    assert!(
        out.js_code
            .contains("_scope.defineMessageFromResource(\"b\", _scc_a)")
    );
    assert!(
        out.js_code
            .contains("export const c = /* @__PURE__ */ _scope.defineMessage(\"c\", \"c = { a } { b }\", [_scc_a]);")
    );
}

#[wasm_bindgen_test]
fn condenses_term_and_mixed_resource_cycles() {
    let term_source = "\
-t1 = { -t2.kind ->
    [x] T1
   *[other] T1-other
}
    .kind = x
-t2 = { -t1.kind ->
    [x] T2
   *[other] T2-other
}
    .kind = x
-self = { -self.kind ->
    [x] Self
   *[other] Self-other
}
    .kind = x
out = { -t1 } { -self }
";
    let term_out = compile_both(AnalyzeInput {
        file_name: "mutual_terms.ftl".to_string(),
        source: term_source.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        term_out.diagnostics.is_empty(),
        "diagnostics: {:?}",
        term_out.diagnostics
    );
    assert_eq!(term_out.js_code.matches("defineTerm(").count(), 2);
    assert!(
        term_out
            .js_code
            .contains("const _scc_t1 = /* @__PURE__ */ defineTerm(")
    );
    assert!(
        term_out
            .js_code
            .contains("const _term_self = /* @__PURE__ */ defineTerm(")
    );
    assert!(!term_out.js_code.contains("[_term_self]"));
    assert!(!term_out.js_code.contains("[_scc_t1]"));

    let mixed_source = "\
-t = { m.label }
    .attr = x
m = { -t.attr ->
    [x] M
   *[other] M-other
}
    .label = T
entry = { -t } { m }
";
    let mixed_out = compile_both(AnalyzeInput {
        file_name: "mixed_cycle.ftl".to_string(),
        source: mixed_source.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        mixed_out.diagnostics.is_empty(),
        "diagnostics: {:?}",
        mixed_out.diagnostics
    );
    assert_eq!(mixed_out.js_code.matches("defineResource(").count(), 1);
    assert_eq!(mixed_out.js_code.matches("defineTerm(").count(), 0);
    assert!(
        mixed_out
            .js_code
            .contains("const _scc_t = /* @__PURE__ */ defineResource(")
    );
    assert!(
        mixed_out
            .js_code
            .contains("_scope.defineMessageFromResource(\"m\", _scc_t)")
    );
    assert!(
        mixed_out
            .js_code
            .contains("_scope.defineMessage(\"entry\", \"entry = { -t } { m }\", [_scc_t]);")
    );
}

#[wasm_bindgen_test]
fn condenses_shared_term_sccs_for_common_and_per_locale_modes() {
    let common = generate_shared_terms_js(SharedTermsJsInput {
        shared_terms: vec![SharedTermFile {
            path: "terms.ftl".to_string(),
            source: "\
-a = { -b.kind ->
    [x] A
   *[other] A-other
}
    .kind = x
-b = { -a.kind ->
    [x] B
   *[other] B-other
}
    .kind = x
-user = { -a } { -b }
"
            .to_string(),
            locale: None,
        }],
        runtime_import: None,
    });
    assert!(
        common.diagnostics.is_empty(),
        "diagnostics: {:?}",
        common.diagnostics
    );
    assert_eq!(common.js_code.matches("defineTerm(").count(), 2);
    assert!(
        common
            .js_code
            .contains("const _scc_a = /* @__PURE__ */ defineTerm(")
    );
    assert!(common.js_code.contains("export const _st_a = _scc_a;"));
    assert!(common.js_code.contains("export const _st_b = _scc_a;"));
    assert!(common.js_code.contains(
        "export const _st_user = /* @__PURE__ */ defineTerm(\"-user = { -a } { -b }\");"
    ));

    let per_locale = generate_shared_terms_js(SharedTermsJsInput {
        shared_terms: vec![
            SharedTermFile {
                path: "en/terms.ftl".to_string(),
                source: "-a = { -b.kind ->\n    [x] A\n   *[other] A-other\n}\n    .kind = x\n-b = { -a.kind ->\n    [x] B\n   *[other] B-other\n}\n    .kind = x\n"
                    .to_string(),
                locale: Some("en".to_string()),
            },
            SharedTermFile {
                path: "ja/terms.ftl".to_string(),
                source: "-a = { -b.kind ->\n    [x] あ\n   *[other] あ他\n}\n    .kind = x\n-b = { -a.kind ->\n    [x] い\n   *[other] い他\n}\n    .kind = x\n"
                    .to_string(),
                locale: Some("ja".to_string()),
            },
        ],
        runtime_import: None,
    });
    assert!(
        per_locale.diagnostics.is_empty(),
        "diagnostics: {:?}",
        per_locale.diagnostics
    );
    assert_eq!(per_locale.js_code.matches("defineTerm(").count(), 2);
    assert!(
        per_locale
            .js_code
            .contains("const _loc_en_a = /* @__PURE__ */ defineTerm(")
    );
    assert!(
        per_locale
            .js_code
            .contains("const _loc_ja_a = /* @__PURE__ */ defineTerm(")
    );
    assert!(
        per_locale
            .js_code
            .contains("export const _st_a = /* @__PURE__ */ defineLocaleTerm({ \"en\": _loc_en_a, \"ja\": _loc_ja_a });")
    );
    assert!(
        per_locale
            .js_code
            .contains("export const _st_b = /* @__PURE__ */ defineLocaleTerm({ \"en\": _loc_en_a, \"ja\": _loc_ja_a });")
    );
}

#[wasm_bindgen_test]
fn diagnoses_undefined_nested_term_references_in_shared_terms() {
    let direct_missing = compile_both(AnalyzeInput {
        file_name: "messages.ftl".to_string(),
        source: "welcome = Welcome to { -brand }\n".to_string(),
        shared_terms: vec![SharedTermFile {
            path: "terms.ftl".to_string(),
            source: "-brand = { -undefined-term }\n".to_string(),
            locale: None,
        }],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert_eq!(direct_missing.diagnostics.len(), 1);
    assert_eq!(
        direct_missing.diagnostics[0].code,
        diag_code::UNDEFINED_TERM
    );
    assert!(
        direct_missing.diagnostics[0]
            .message_text
            .contains("-undefined-term")
    );

    let chained_missing = compile_both(AnalyzeInput {
        file_name: "messages.ftl".to_string(),
        source: "welcome = Welcome to { -a }\n".to_string(),
        shared_terms: vec![SharedTermFile {
            path: "terms.ftl".to_string(),
            source: "-a = { -b }\n-b = { -missing }\n".to_string(),
            locale: None,
        }],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert_eq!(chained_missing.diagnostics.len(), 1);
    assert_eq!(
        chained_missing.diagnostics[0].code,
        diag_code::UNDEFINED_TERM
    );
    assert!(
        chained_missing.diagnostics[0]
            .message_text
            .contains("-missing")
    );

    let per_locale_missing = compile_both(AnalyzeInput {
        file_name: "messages.ftl".to_string(),
        source: "welcome = Welcome to { -brand }\n".to_string(),
        shared_terms: vec![
            SharedTermFile {
                path: "en/terms.ftl".to_string(),
                source: "-brand = { -missing }\n".to_string(),
                locale: Some("en".to_string()),
            },
            SharedTermFile {
                path: "ja/terms.ftl".to_string(),
                source: "-brand = { -missing }\n".to_string(),
                locale: Some("ja".to_string()),
            },
        ],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert_eq!(per_locale_missing.diagnostics.len(), 1);
    assert_eq!(
        per_locale_missing.diagnostics[0].code,
        diag_code::UNDEFINED_TERM
    );
    assert!(
        per_locale_missing.diagnostics[0]
            .message_text
            .contains("-missing")
    );

    let valid_nested = compile_both(AnalyzeInput {
        file_name: "messages.ftl".to_string(),
        source: "welcome = Welcome to { -a }\n".to_string(),
        shared_terms: vec![SharedTermFile {
            path: "terms.ftl".to_string(),
            source: "-a = { -b }\n-b = OK\n".to_string(),
            locale: None,
        }],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        valid_nested.diagnostics.is_empty(),
        "diagnostics: {:?}",
        valid_nested.diagnostics
    );
}

#[wasm_bindgen_test]
fn aliases_runtime_imports_that_collide_with_message_exports() {
    let source = "\
-brand = Fluent
create-fluent-scope = Create scope
define-attribute-group =
    .label = Group label
define-message-with-attributes = With attrs
    .hint = Hint
define-resource = { -brand } { define-fluent-helper }
define-fluent-helper = Helper
define-term = Term
";
    let out = compile_both(AnalyzeInput {
        file_name: "collisions.ftl".to_string(),
        source: source.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        out.diagnostics.is_empty(),
        "diagnostics: {:?}",
        out.diagnostics
    );
    assert!(
        out.js_code
            .contains("createFluentScope as _rt_createFluentScope")
    );
    assert!(
        out.js_code
            .contains("defineAttributeGroup as _rt_defineAttributeGroup")
    );
    assert!(
        out.js_code
            .contains("defineMessageWithAttributes as _rt_defineMessageWithAttributes")
    );
    assert!(out.js_code.contains("defineResource as _rt_defineResource"));
    assert!(out.js_code.contains("defineTerm as _rt_defineTerm"));

    assert!(
        out.js_code
            .contains("const _scope = /* @__PURE__ */ _rt_createFluentScope();")
    );
    assert!(out.js_code.contains("/* @__PURE__ */ _rt_defineTerm("));
    assert!(out.js_code.contains("/* @__PURE__ */ _rt_defineResource("));
    assert!(
        out.js_code
            .contains("/* @__PURE__ */ _rt_defineAttributeGroup(")
    );
    assert!(
        out.js_code
            .contains("/* @__PURE__ */ _rt_defineMessageWithAttributes(")
    );

    assert!(out.js_code.contains("export const createFluentScope ="));
    assert!(out.js_code.contains("export const defineAttributeGroup ="));
    assert!(
        out.js_code
            .contains("export const defineMessageWithAttributes =")
    );
    assert!(out.js_code.contains("export const defineResource ="));
    assert!(out.js_code.contains("export const defineTerm ="));
}

#[wasm_bindgen_test]
fn avoids_synthetic_attribute_id_collisions_with_existing_messages() {
    let declared_before = "\
f-attr--login--label = Existing message

login =
    .label = Login
";
    let before_out = compile_both(AnalyzeInput {
        file_name: "before.ftl".to_string(),
        source: declared_before.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        before_out.diagnostics.is_empty(),
        "diagnostics: {:?}",
        before_out.diagnostics
    );
    assert!(before_out.js_code.contains(
        "_scope.defineMessage(\"f-attr--login--label--1\", \"f-attr--login--label--1 = Login\")"
    ));

    let declared_after = "\
login =
    .label = Login

f-attr--login--label = Existing message
";
    let after_out = compile_both(AnalyzeInput {
        file_name: "after.ftl".to_string(),
        source: declared_after.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        after_out.diagnostics.is_empty(),
        "diagnostics: {:?}",
        after_out.diagnostics
    );
    assert!(after_out.js_code.contains(
        "_scope.defineMessage(\"f-attr--login--label--1\", \"f-attr--login--label--1 = Login\")"
    ));

    let multiple_collisions = "\
login =
    .label = Login

f-attr--login--label = First existing
f-attr--login--label--1 = Second existing
";
    let multi_out = compile_both(AnalyzeInput {
        file_name: "multi.ftl".to_string(),
        source: multiple_collisions.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        multi_out.diagnostics.is_empty(),
        "diagnostics: {:?}",
        multi_out.diagnostics
    );
    assert!(multi_out.js_code.contains(
        "_scope.defineMessage(\"f-attr--login--label--2\", \"f-attr--login--label--2 = Login\")"
    ));
}

#[wasm_bindgen_test]
fn normalizes_hyphenated_locale_identifiers_in_shared_terms() {
    let out = generate_shared_terms_js(SharedTermsJsInput {
        shared_terms: vec![
            SharedTermFile {
                path: "en-US/terms.ftl".to_string(),
                source: "-brand = Example US\n".to_string(),
                locale: Some("en-US".to_string()),
            },
            SharedTermFile {
                path: "zh-Hant/terms.ftl".to_string(),
                source: "-brand = 範例\n".to_string(),
                locale: Some("zh-Hant".to_string()),
            },
            SharedTermFile {
                path: "en_US/terms.ftl".to_string(),
                source: "-brand = Underscore US\n".to_string(),
                locale: Some("en_US".to_string()),
            },
        ],
        runtime_import: None,
    });
    assert!(
        out.diagnostics.is_empty(),
        "diagnostics: {:?}",
        out.diagnostics
    );
    assert!(
        out.js_code
            .contains("const _loc_en_US_brand = /* @__PURE__ */ defineTerm(")
    );
    assert!(
        out.js_code
            .contains("const _loc_en_US_brand_1 = /* @__PURE__ */ defineTerm(")
    );
    assert!(
        out.js_code
            .contains("const _loc_zh_Hant_brand = /* @__PURE__ */ defineTerm(")
    );
    assert!(out.js_code.contains(
        "export const _st_brand = /* @__PURE__ */ defineLocaleTerm({ \"en-US\": _loc_en_US_brand, \"en_US\": _loc_en_US_brand_1, \"zh-Hant\": _loc_zh_Hant_brand });"
    ));
}

#[wasm_bindgen_test]
fn disallows_thenable_and_strict_restricted_export_names() {
    let invalid_top_level = compile_both(AnalyzeInput {
        file_name: "disallowed.ftl".to_string(),
        source: "\
then = Then
eval = Eval
arguments = Arguments
"
        .to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert_eq!(invalid_top_level.diagnostics.len(), 3);
    assert!(
        invalid_top_level
            .diagnostics
            .iter()
            .all(|d| d.code == diag_code::INVALID_EXPORT_NAME)
    );
    assert!(
        invalid_top_level.diagnostics[0]
            .message_text
            .contains("thenable")
    );
    assert!(
        invalid_top_level.diagnostics[1]
            .message_text
            .contains("strict mode")
    );
    assert!(
        invalid_top_level.diagnostics[2]
            .message_text
            .contains("strict mode")
    );
    assert_eq!(invalid_top_level.ts_code, "export {};\n");
    assert_eq!(invalid_top_level.js_code, "export {};\n");

    let attr_only_then = compile_both(AnalyzeInput {
        file_name: "attr_only_then.ftl".to_string(),
        source: "\
then =
    .label = Label
"
        .to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert_eq!(attr_only_then.diagnostics.len(), 1);
    assert_eq!(
        attr_only_then.diagnostics[0].code,
        diag_code::INVALID_EXPORT_NAME
    );
    assert!(
        attr_only_then.diagnostics[0]
            .message_text
            .contains("thenable")
    );
    assert_eq!(attr_only_then.ts_code, "export {};\n");
    assert_eq!(attr_only_then.js_code, "export {};\n");

    let attr_then = compile_both(AnalyzeInput {
        file_name: "attr_then.ftl".to_string(),
        source: "\
step =
    .then = Next
    .ok = OK
"
        .to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert_eq!(attr_then.diagnostics.len(), 1);
    assert_eq!(
        attr_then.diagnostics[0].code,
        diag_code::INVALID_EXPORT_NAME
    );
    assert!(attr_then.diagnostics[0].message_text.contains("thenable"));
    assert!(!attr_then.ts_code.contains("readonly then:"));
    assert!(!attr_then.js_code.contains("\tthen:"));
    assert!(attr_then.ts_code.contains("export declare const step:"));
    assert!(attr_then.ts_code.contains("readonly ok:"));
    assert!(attr_then.js_code.contains("export const step ="));
    assert!(attr_then.js_code.contains("\tok:"));

    let allowed = compile_both(AnalyzeInput {
        file_name: "allowed.ftl".to_string(),
        source: "\
greeting = { $then }
step =
    .eval = Eval
    .arguments = Args
    .default = Default
"
        .to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        allowed.diagnostics.is_empty(),
        "diagnostics: {:?}",
        allowed.diagnostics
    );
    assert!(allowed.ts_code.contains("readonly then: string | number"));
    assert!(allowed.ts_code.contains("readonly eval:"));
    assert!(allowed.ts_code.contains("readonly arguments:"));
    assert!(allowed.ts_code.contains("readonly default:"));
}

#[wasm_bindgen_test]
fn formats_jsdoc_with_code_preview_italic_comment_and_separator() {
    let source = "\
value-only = Simple text

# Comment line 1
#
# Comment line 2
comment-only =
    .label = Label text

# Greeting shown on the home screen
welcome = Hello, { $name }!

multiline =
    Line one

    Line two

# /help
# **/ stars */ and */
escape-comment = /* stay */

backtick = Use `code` here
";
    let out = compile_both(AnalyzeInput {
        file_name: "jsdoc.ftl".to_string(),
        source: source.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        out.diagnostics.is_empty(),
        "diagnostics: {:?}",
        out.diagnostics
    );

    assert!(out.ts_code.contains(
        "\
/**
 * `Simple text`
 *
 * ---
 *
 */
export declare const valueOnly:"
    ));

    assert!(out.ts_code.contains(
        "\
/**
 * *Comment line 1*
 *
 * *Comment line 2*
 *
 * ---
 *
 */
export declare const commentOnly: {
\t/**
\t * `Label text`
\t *
\t * ---
\t *
\t */
\treadonly label:"
    ));

    assert!(out.ts_code.contains(
        "\
/**
 * `Hello, { $name }!`
 *
 * *Greeting shown on the home screen*
 *
 * ---
 *
 */
export declare const welcome:"
    ));

    assert!(out.ts_code.contains(
        "\
/**
 * ```
 * Line one
 *
 * Line two
 * ```
 *
 * ---
 *
 */
export declare const multiline:"
    ));

    assert!(out.ts_code.contains(
        "\
/**
 * `/* stay *\\/`
 *
 * *\\/help*
 * ***\\/ stars *\\/ and *\\/*
 *
 * ---
 *
 */
export declare const escapeComment:"
    ));

    assert!(out.ts_code.contains(
        "\
/**
 * ``Use `code` here``
 *
 * ---
 *
 */
export declare const backtick:"
    ));
}

#[wasm_bindgen_test]
fn supports_utf8_bom_and_preserves_utf16_offsets() {
    let base = "welcome = Welcome, { $name }!\nmissing = { -unknown }\n";
    let with_bom = format!("\u{feff}{base}");

    let plain = compile_both(AnalyzeInput {
        file_name: "messages.ftl".to_string(),
        source: base.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: Some("en".to_string()),
        use_isolating: None,
    });
    let bom = compile_both(AnalyzeInput {
        file_name: "messages.ftl".to_string(),
        source: with_bom,
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: Some("en".to_string()),
        use_isolating: None,
    });

    assert_eq!(bom.ts_code, plain.ts_code);
    assert_eq!(bom.js_code, plain.js_code);
    assert_eq!(bom.mappings.len(), plain.mappings.len());
    for (b, p) in bom.mappings.iter().zip(plain.mappings.iter()) {
        assert_eq!(b[0], p[0]);
        assert_eq!(b[1], p[1]);
        assert_eq!(b[2], p[2] + 1);
        assert_eq!(b[3], p[3]);
        assert_eq!(b[4], p[4]);
    }

    assert_eq!(bom.diagnostics.len(), plain.diagnostics.len());
    assert_eq!(bom.diagnostics.len(), 1);
    assert_eq!(bom.diagnostics[0].code, diag_code::UNDEFINED_TERM);
    assert_eq!(bom.diagnostics[0].start, plain.diagnostics[0].start + 1);
    assert_eq!(bom.diagnostics[0].length, plain.diagnostics[0].length);
}

#[wasm_bindgen_test]
fn shifts_syntax_error_offsets_after_leading_bom_only() {
    let base_syntax = "garb@ge\n";
    let plain_err = compile_both(AnalyzeInput {
        file_name: "bad.ftl".to_string(),
        source: base_syntax.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    let bom_err = compile_both(AnalyzeInput {
        file_name: "bad.ftl".to_string(),
        source: format!("\u{feff}{base_syntax}"),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });

    assert_eq!(bom_err.diagnostics.len(), plain_err.diagnostics.len());
    assert_eq!(bom_err.diagnostics[0].code, diag_code::SYNTAX_ERROR);
    assert_eq!(
        bom_err.diagnostics[0].start,
        plain_err.diagnostics[0].start + 1
    );
    assert_eq!(
        bom_err.diagnostics[0].length,
        plain_err.diagnostics[0].length
    );

    let mid_bom = compile_both(AnalyzeInput {
        file_name: "mid.ftl".to_string(),
        source: "hello = Hello\n\u{feff}world = World\n".to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: None,
        use_isolating: None,
    });
    assert!(
        mid_bom
            .diagnostics
            .iter()
            .any(|d| d.code == diag_code::SYNTAX_ERROR)
    );
}

#[wasm_bindgen_test]
fn supports_utf8_bom_in_shared_terms() {
    let shared_source = "\u{feff}-brand = Fluent Mapper\nshared-msg = { -brand }\n";
    let shared = vec![SharedTermFile {
        path: "terms.ftl".to_string(),
        source: shared_source.to_string(),
        locale: None,
    }];

    let consumer = compile_both(AnalyzeInput {
        file_name: "app.ftl".to_string(),
        source: "\u{feff}title = { -brand } App\n".to_string(),
        shared_terms: shared.clone(),
        runtime_import: None,
        shared_terms_import: None,
        default_locale: Some("en".to_string()),
        use_isolating: None,
    });
    assert!(
        consumer.diagnostics.is_empty(),
        "consumer diagnostics: {:?}",
        consumer.diagnostics
    );

    let self_shared = compile_both(AnalyzeInput {
        file_name: "terms.ftl".to_string(),
        source: shared_source.to_string(),
        shared_terms: shared.clone(),
        runtime_import: None,
        shared_terms_import: None,
        default_locale: Some("en".to_string()),
        use_isolating: None,
    });
    assert!(
        self_shared.diagnostics.is_empty(),
        "self diagnostics: {:?}",
        self_shared.diagnostics
    );
    assert!(
        self_shared
            .ts_code
            .contains("export declare const sharedMsg:")
    );

    let shared_js = generate_shared_terms_js(SharedTermsJsInput {
        shared_terms: shared,
        runtime_import: None,
    });
    assert!(
        shared_js.diagnostics.is_empty(),
        "shared_js diagnostics: {:?}",
        shared_js.diagnostics
    );
    assert!(shared_js.js_code.contains("-brand = Fluent Mapper"));
}

#[wasm_bindgen_test]
fn detects_invalid_term_arguments_without_false_positives() {
    let source = "\
-req = Term { $x }
-brand = { $case ->
   *[nominative] Firefox
    [accusative] Firefoxa
}
-plural = { NUMBER($count) ->
    [1] One
   *[other] Many
}
-mode = { $mode ->
   *[short] Short
    [long] Long: { $detail }
}
-default-req = { $case ->
   *[a] { $x }
    [b] Fixed
}
-with-attr = { $x }
    .attr = { $y }
-inner = Inner { $x }
-outer = { -inner }
label = { $name }
-wrapper = { label }

missing-req = { -req }
provided-req = { -req(x: \"ok\") }
default-brand = { -brand }
plural-omitted = { -plural }
plural-provided = { -plural(count: 1) }
mode-default = { -mode }
mode-long-missing = { -mode(mode: \"long\") }
mode-long-ok = { -mode(mode: \"long\", detail: \"x\") }
mode-fallback = { -mode(mode: \"other\") }
default-req-missing = { -default-req }
default-req-b = { -default-req(case: \"b\") }
unknown-arg = { -req(x: \"ok\", typo: \"bad\") }
positional-arg = { -req(\"pos\") }
dup-arg = { -req(x: \"a\", x: \"b\") }
attr-missing = { -with-attr.attr ->
   *[a] A
}
attr-ok = { -with-attr.attr(y: \"ok\") ->
   *[a] A
}
outer-unknown = { -outer(x: \"a\") }
wrapper-ok = { -wrapper(name: \"Alice\") }
wrapper-missing = { -wrapper }
";
    let out = compile_both(AnalyzeInput {
        file_name: "term_args.ftl".to_string(),
        source: source.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: Some("en".to_string()),
        use_isolating: None,
    });

    let messages: Vec<(i32, &str)> = out
        .diagnostics
        .iter()
        .map(|d| (d.code, d.message_text.as_str()))
        .collect();

    assert!(
        messages.contains(&(
            diag_code::INVALID_TERM_ARGUMENT,
            "Missing required argument \"$x\" for Fluent term \"-req\"."
        )),
        "diagnostics: {messages:?}"
    );
    assert!(
        messages.contains(&(
            diag_code::INVALID_TERM_ARGUMENT,
            "Missing required argument \"$detail\" for Fluent term \"-mode\"."
        )),
        "diagnostics: {messages:?}"
    );
    assert!(
        messages.contains(&(
            diag_code::INVALID_TERM_ARGUMENT,
            "Missing required argument \"$x\" for Fluent term \"-default-req\"."
        )),
        "diagnostics: {messages:?}"
    );
    assert!(
        messages.contains(&(
            diag_code::INVALID_TERM_ARGUMENT,
            "Unknown argument \"typo\" for Fluent term \"-req\"."
        )),
        "diagnostics: {messages:?}"
    );
    assert!(
        messages.contains(&(
            diag_code::INVALID_TERM_ARGUMENT,
            "Fluent term \"-req\" does not accept positional arguments."
        )),
        "diagnostics: {messages:?}"
    );
    // Duplicate named arguments are reported once by fluent-syntax (code 1001).
    assert_eq!(
        messages
            .iter()
            .filter(|(_, msg)| msg.contains("appears twice") || msg.contains("Duplicate argument"))
            .count(),
        1,
        "diagnostics: {messages:?}"
    );
    assert!(
        messages.contains(&(
            diag_code::INVALID_TERM_ARGUMENT,
            "Missing required argument \"$x\" for Fluent term \"-inner\"."
        )),
        "diagnostics: {messages:?}"
    );
    assert!(
        messages.contains(&(
            diag_code::INVALID_TERM_ARGUMENT,
            "Unknown argument \"x\" for Fluent term \"-outer\"."
        )),
        "diagnostics: {messages:?}"
    );
    assert!(
        messages.contains(&(
            diag_code::INVALID_TERM_ARGUMENT,
            "Missing required argument \"$name\" for Fluent term \"-wrapper\"."
        )),
        "diagnostics: {messages:?}"
    );
    assert_eq!(
        messages
            .iter()
            .filter(|(code, _)| *code == diag_code::INVALID_TERM_ARGUMENT)
            .count(),
        9,
        "unexpected diagnostics: {messages:?}"
    );
    assert_eq!(
        out.diagnostics.len(),
        10,
        "unexpected diagnostics: {messages:?}"
    );

    // Ensure term variable scope remains isolated from external message arguments.
    assert!(
        out.ts_code
            .contains("export declare const wrapperOk: (args?: Record<string, never>")
    );
    assert!(
        out.ts_code
            .contains("export declare const providedReq: (args?: Record<string, never>")
    );

    // Ensure UTF-16 span points directly at the offending unknown argument name `typo`.
    let utf16_offset = |needle: &str| {
        let idx = source.find(needle).expect("needle present");
        source[..idx].encode_utf16().count() as u32
    };
    let typo_diag = out
        .diagnostics
        .iter()
        .find(|d| d.message_text.contains("\"typo\""))
        .expect("typo diagnostic");
    assert_eq!(typo_diag.start, utf16_offset("typo: \"bad\""));
    assert_eq!(typo_diag.length, 4);
}

#[wasm_bindgen_test]
fn checks_multi_locale_shared_term_arguments_conservatively() {
    let shared = vec![
        SharedTermFile {
            path: "en/terms.ftl".to_string(),
            source: "-brand = Firefox\n-partial = { $x }\n-always = { $x }\n".to_string(),
            locale: Some("en".to_string()),
        },
        SharedTermFile {
            path: "pl/terms.ftl".to_string(),
            source: "-brand = { $case ->\n   *[nom] Firefox\n    [acc] Firefoxa\n}\n-partial = Fixed\n-always = { $x }\n".to_string(),
            locale: Some("pl".to_string()),
        },
    ];
    let source = "\
ok-brand = { -brand(case: \"acc\") }
bad-brand = { -brand(typo: \"x\") }
ok-partial = { -partial }
bad-always = { -always }
";
    let out = compile_both(AnalyzeInput {
        file_name: "messages.ftl".to_string(),
        source: source.to_string(),
        shared_terms: shared,
        runtime_import: None,
        shared_terms_import: None,
        default_locale: Some("en".to_string()),
        use_isolating: None,
    });
    let messages: Vec<(i32, &str)> = out
        .diagnostics
        .iter()
        .map(|d| (d.code, d.message_text.as_str()))
        .collect();
    assert_eq!(
        messages,
        vec![
            (
                diag_code::INVALID_TERM_ARGUMENT,
                "Missing required argument \"$x\" for Fluent term \"-always\"."
            ),
            (
                diag_code::INVALID_TERM_ARGUMENT,
                "Unknown argument \"typo\" for Fluent term \"-brand\"."
            ),
        ]
    );
}

#[wasm_bindgen_test]
fn handles_numeric_selector_order_and_escaped_string_term_args() {
    let source = r#"-count = { $n ->
    [one] One
    [1] { $detail }
   *[other] Other
}
-count-num-first = { $n ->
    [1] { $detail }
    [one] One
   *[other] Other
}
-escaped-ok = { $mode ->
    [long] Long
   *[short] { $detail }
}
-escaped-req = { $mode ->
   *[short] Short
    [long] Long: { $detail }
}

ok-plural-order = { -count(n: 1) }
bad-num-first = { -count-num-first(n: 1.0) }
ok-escaped = { -escaped-ok(mode: "lo\u006Eg") }
bad-escaped = { -escaped-req(mode: "lo\u006Eg") }
"#;
    let out = compile_both(AnalyzeInput {
        file_name: "selector_edge_cases.ftl".to_string(),
        source: source.to_string(),
        shared_terms: vec![],
        runtime_import: None,
        shared_terms_import: None,
        default_locale: Some("en".to_string()),
        use_isolating: None,
    });
    let messages: Vec<(i32, &str)> = out
        .diagnostics
        .iter()
        .map(|d| (d.code, d.message_text.as_str()))
        .collect();
    assert_eq!(
        messages,
        vec![
            (
                diag_code::INVALID_TERM_ARGUMENT,
                "Missing required argument \"$detail\" for Fluent term \"-escaped-req\"."
            ),
            (
                diag_code::INVALID_TERM_ARGUMENT,
                "Missing required argument \"$detail\" for Fluent term \"-count-num-first\"."
            ),
        ]
    );
}
