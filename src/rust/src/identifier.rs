use std::collections::HashSet;

const JS_RESERVED_WORDS: &[&str] = &[
    "await",
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "debugger",
    "default",
    "delete",
    "do",
    "else",
    "enum",
    "export",
    "extends",
    "false",
    "finally",
    "for",
    "function",
    "if",
    "implements",
    "import",
    "in",
    "instanceof",
    "interface",
    "let",
    "new",
    "null",
    "package",
    "private",
    "protected",
    "public",
    "return",
    "static",
    "super",
    "switch",
    "this",
    "throw",
    "true",
    "try",
    "typeof",
    "var",
    "void",
    "while",
    "with",
    "yield",
];

const JS_STRICT_RESTRICTED_IDENTIFIERS: &[&str] = &["arguments", "eval"];

const THENABLE_PROPERTY_NAMES: &[&str] = &["then"];

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ExportKind {
    Message,
    Attribute,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ExportNameError {
    InvalidIdentifier,
    ReservedWord,
    StrictRestricted,
    ThenableConflict,
}

pub fn to_camel_case(raw: &str) -> String {
    let segments: Vec<&str> = raw
        .split(['-', '_'])
        .filter(|segment| !segment.is_empty())
        .collect();

    if segments.is_empty() {
        return String::new();
    }

    let mut result = String::new();
    for (index, segment) in segments.iter().enumerate() {
        let mut chars = segment.chars();
        if let Some(first) = chars.next() {
            if index == 0 {
                for ch in first.to_lowercase() {
                    result.push(ch);
                }
            } else {
                for ch in first.to_uppercase() {
                    result.push(ch);
                }
            }
            result.push_str(chars.as_str());
        }
    }
    result
}

pub fn is_valid_property_identifier(name: &str) -> bool {
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || first == '_' || first == '$') {
        return false;
    }
    chars.all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '$')
}

pub fn validate_export_name(name: &str, kind: ExportKind) -> Result<(), ExportNameError> {
    match (kind, name) {
        (_, n) if !is_valid_property_identifier(n) => Err(ExportNameError::InvalidIdentifier),
        (_, n) if THENABLE_PROPERTY_NAMES.contains(&n) => Err(ExportNameError::ThenableConflict),
        (ExportKind::Message, n) if JS_STRICT_RESTRICTED_IDENTIFIERS.contains(&n) => {
            Err(ExportNameError::StrictRestricted)
        }
        (ExportKind::Message, n) if JS_RESERVED_WORDS.contains(&n) => {
            Err(ExportNameError::ReservedWord)
        }
        _ => Ok(()),
    }
}

fn normalize_ident_part(raw: &str) -> String {
    raw.chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '_' || ch == '$' {
                ch
            } else {
                '_'
            }
        })
        .collect()
}

pub fn to_internal_const_name(prefix: &str, id: &str, used: &mut HashSet<String>) -> String {
    let normalized_prefix = normalize_ident_part(prefix);
    let normalized_id = normalize_ident_part(id);
    let base = format!("_{normalized_prefix}_{normalized_id}");
    let mut candidate = base.clone();
    let mut suffix = 1usize;
    while used.contains(&candidate) {
        candidate = format!("{base}_{suffix}");
        suffix += 1;
    }
    used.insert(candidate.clone());
    candidate
}

/// Bijective, collision-free JS identifier for a shared Fluent term ID.
pub fn shared_term_export_name(id: &str) -> String {
    let mut out = String::from("_st_");
    for ch in id.chars() {
        match ch {
            '-' => out.push_str("_d"),
            '_' => out.push_str("_u"),
            c if c.is_ascii_alphanumeric() => out.push(c),
            c => {
                use std::fmt::Write;
                let _ = write!(out, "_x{:x}_", c as u32);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasm_bindgen_test::wasm_bindgen_test;

    #[wasm_bindgen_test]
    fn camel_case_conversion() {
        assert_eq!(to_camel_case("save-button"), "saveButton");
        assert_eq!(to_camel_case("aria-label"), "ariaLabel");
        assert_eq!(to_camel_case("welcome"), "welcome");
        assert_eq!(to_camel_case("foo_bar-baz"), "fooBarBaz");
    }

    #[wasm_bindgen_test]
    fn export_identifier_validation() {
        assert_eq!(
            validate_export_name("saveButton", ExportKind::Message),
            Ok(())
        );
        assert_eq!(
            validate_export_name("default", ExportKind::Message),
            Err(ExportNameError::ReservedWord)
        );
        assert_eq!(
            validate_export_name("123abc", ExportKind::Message),
            Err(ExportNameError::InvalidIdentifier)
        );
        assert_eq!(
            validate_export_name("eval", ExportKind::Message),
            Err(ExportNameError::StrictRestricted)
        );
        assert_eq!(
            validate_export_name("arguments", ExportKind::Message),
            Err(ExportNameError::StrictRestricted)
        );
        assert_eq!(
            validate_export_name("then", ExportKind::Message),
            Err(ExportNameError::ThenableConflict)
        );

        assert_eq!(
            validate_export_name("then", ExportKind::Attribute),
            Err(ExportNameError::ThenableConflict)
        );
        assert_eq!(
            validate_export_name("default", ExportKind::Attribute),
            Ok(())
        );
        assert_eq!(validate_export_name("eval", ExportKind::Attribute), Ok(()));
        assert_eq!(
            validate_export_name("arguments", ExportKind::Attribute),
            Ok(())
        );
        assert_eq!(
            validate_export_name("123abc", ExportKind::Attribute),
            Err(ExportNameError::InvalidIdentifier)
        );

        assert!(is_valid_property_identifier("default"));
        assert!(is_valid_property_identifier("then"));
    }

    #[wasm_bindgen_test]
    fn shared_term_export_is_injective() {
        assert_ne!(
            shared_term_export_name("brand-name"),
            shared_term_export_name("brand_name")
        );
    }

    #[wasm_bindgen_test]
    fn internal_const_name_normalizes_prefix_and_deduplicates() {
        let mut used = HashSet::new();
        assert_eq!(
            to_internal_const_name("loc_en-US", "brand", &mut used),
            "_loc_en_US_brand"
        );
        assert_eq!(
            to_internal_const_name("loc_en_US", "brand", &mut used),
            "_loc_en_US_brand_1"
        );
    }
}
