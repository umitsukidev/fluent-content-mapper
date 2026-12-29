use serde::{Deserialize, Serialize};
use tsify::Tsify;

#[derive(Clone, Debug, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct SharedTermFile {
    pub path: String,
    pub source: String,
    #[tsify(optional)]
    pub locale: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct AnalyzeInput {
    pub file_name: String,
    pub source: String,
    #[serde(default)]
    #[tsify(optional)]
    pub shared_terms: Vec<SharedTermFile>,
    #[tsify(optional)]
    pub runtime_import: Option<String>,
    #[tsify(optional)]
    pub shared_terms_import: Option<String>,
    #[tsify(optional)]
    pub default_locale: Option<String>,
    #[tsify(optional)]
    pub use_isolating: Option<bool>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct FtlDiagnostic {
    pub message_text: String,
    pub start: u32,
    pub length: u32,
    pub code: i32,
}

#[derive(Clone, Debug, Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct CompileTsOutput {
    pub ts_code: String,
    pub mappings: Vec<[u32; 5]>,
    pub diagnostics: Vec<FtlDiagnostic>,
}

#[derive(Clone, Debug, Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct CompileJsOutput {
    pub js_code: String,
    pub diagnostics: Vec<FtlDiagnostic>,
}

#[derive(Clone, Debug, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct SharedTermsJsInput {
    pub shared_terms: Vec<SharedTermFile>,
    #[tsify(optional)]
    pub runtime_import: Option<String>,
}

#[derive(Clone, Debug, Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct SharedTermsJsOutput {
    pub js_code: String,
    pub diagnostics: Vec<FtlDiagnostic>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub enum VarType {
    StringOrNumber,
    DateOrNumber,
    Number,
}

impl VarType {
    pub fn merge(self, other: Self) -> Self {
        match (self, other) {
            (Self::Number, _) | (_, Self::Number) => Self::Number,
            (Self::DateOrNumber, _) | (_, Self::DateOrNumber) => Self::DateOrNumber,
            _ => Self::StringOrNumber,
        }
    }

    pub fn as_ts(self) -> &'static str {
        match self {
            Self::StringOrNumber => "string | number",
            Self::DateOrNumber => "Date | number",
            Self::Number => "number",
        }
    }
}

pub mod diag_code {
    pub const SYNTAX_ERROR: i32 = 1001;
    pub const DUPLICATE_ID: i32 = 1002;
    pub const INVALID_EXPORT_NAME: i32 = 1003;
    pub const UNDEFINED_TERM: i32 = 1004;
    pub const UNDEFINED_MESSAGE: i32 = 1005;
    pub const CIRCULAR_REFERENCE: i32 = 1006;
    pub const SHARED_TERM_ERROR: i32 = 1007;
    pub const INVALID_TERM_ARGUMENT: i32 = 1009;
}
