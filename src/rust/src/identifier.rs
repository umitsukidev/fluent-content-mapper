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

pub fn is_valid_export_identifier(name: &str) -> bool {
    is_valid_property_identifier(name) && !JS_RESERVED_WORDS.contains(&name)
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
        assert!(is_valid_export_identifier("saveButton"));
        assert!(!is_valid_export_identifier("default"));
        assert!(!is_valid_export_identifier("123abc"));
        assert!(is_valid_property_identifier("default"));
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
