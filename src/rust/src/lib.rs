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
use types::{
    AnalyzeInput, CompileJsOutput, CompileTsOutput, SharedTermsJsInput, SharedTermsJsOutput,
};
use wasm_bindgen::{JsError, prelude::wasm_bindgen};

pub fn compile_ftl_to_ts(input: AnalyzeInput) -> CompileTsOutput {
    let runtime_import = input
        .runtime_import
        .as_deref()
        .unwrap_or("fluent-content-mapper/runtime");
    let bundle = analyze_resource(&input);
    let ts = emit_ts_module(&bundle, runtime_import);
    CompileTsOutput {
        ts_code: ts.ts_code,
        mappings: ts.mappings,
        diagnostics: bundle.diagnostics,
    }
}

pub fn compile_ftl_to_js(input: AnalyzeInput) -> CompileJsOutput {
    let runtime_import = input
        .runtime_import
        .as_deref()
        .unwrap_or("fluent-content-mapper/runtime");
    let shared_terms_import = input
        .shared_terms_import
        .as_deref()
        .unwrap_or("virtual:fluent-content-mapper/shared-terms");

    let bundle = analyze_resource(&input);
    let js_code = emit_js_module(
        &bundle,
        runtime_import,
        shared_terms_import,
        input.default_locale.as_deref(),
        input.use_isolating,
    );

    CompileJsOutput {
        js_code,
        diagnostics: bundle.diagnostics,
    }
}

pub fn generate_shared_terms_js(input: SharedTermsJsInput) -> SharedTermsJsOutput {
    emit_shared_terms_js(&input)
}

#[wasm_bindgen(js_name = compileFtlToTs)]
pub fn compile_ftl_to_ts_wasm(input: Ts<AnalyzeInput>) -> Result<Ts<CompileTsOutput>, JsError> {
    let parsed = input.to_rust()?;
    let output = compile_ftl_to_ts(parsed);
    Ok(output.into_ts()?)
}

#[wasm_bindgen(js_name = compileFtlToJs)]
pub fn compile_ftl_to_js_wasm(input: Ts<AnalyzeInput>) -> Result<Ts<CompileJsOutput>, JsError> {
    let parsed = input.to_rust()?;
    let output = compile_ftl_to_js(parsed);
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
