pub mod analyzer;
pub mod codegen_js;
pub mod codegen_ts;
pub mod identifier;
pub mod pattern;
pub mod types;
pub mod utf16;

#[cfg(test)]
mod tests;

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
        input.use_isolating,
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
