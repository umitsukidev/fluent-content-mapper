use super::{SharedTermDef, format::serialize_term_snippet, strip_bom};
use crate::{
    pattern::analyze_pattern,
    types::{AnalyzeInput, FtlDiagnostic, SharedTermFile, diag_code},
    utf16::Utf16Index,
};
use fluent_syntax::{ast, parser};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub(crate) fn collect_shared_terms(
    shared_files: &[SharedTermFile],
    current: Option<&AnalyzeInput>,
    diagnostics: &mut Vec<FtlDiagnostic>,
) -> (BTreeMap<String, Vec<SharedTermDef>>, BTreeSet<String>) {
    let mut defs: BTreeMap<String, Vec<SharedTermDef>> = BTreeMap::new();
    let mut locales = BTreeSet::new();

    if let (Some(common), Some(localized)) = (
        shared_files.iter().find(|file| file.locale.is_none()),
        shared_files.iter().find(|file| file.locale.is_some()),
    ) {
        diagnostics.push(FtlDiagnostic {
            message_text: format!(
                "Cannot mix common and per-locale shared term files ({} and {}).",
                common.path, localized.path
            ),
            start: 0,
            length: 0,
            code: diag_code::SHARED_TERM_ERROR,
        });
        return (defs, locales);
    }

    let mut owners = HashMap::new();
    for file in shared_files {
        if let Some(loc) = &file.locale {
            locales.insert(loc.clone());
        }
        let active = current.filter(|input| input.file_name == file.path);
        let source = active.map_or(file.source.as_str(), |input| input.source.as_str());
        let index = Utf16Index::new(source);
        let (parse_source, _bom_len) = strip_bom(source);
        let resource = match parser::parse(parse_source) {
            Ok(res) => res,
            Err((res, _)) if active.is_some() => res, // Local parsing reports precise syntax spans.
            Err((res, errors)) => {
                for err in errors {
                    diagnostics.push(FtlDiagnostic {
                        message_text: format!("Shared term syntax error in {}: {err}", file.path),
                        start: 0,
                        length: 0,
                        code: diag_code::SHARED_TERM_ERROR,
                    });
                }
                res
            }
        };

        for entry in resource.body {
            if let ast::Entry::Term(term) = entry {
                let id = term.id.name;
                let owner = owners.entry((file.locale.as_deref(), id));
                if let std::collections::hash_map::Entry::Occupied(first) = owner {
                    let scope = file.locale.as_deref().map_or_else(
                        || "common shared terms".to_string(),
                        |locale| format!("locale \"{locale}\""),
                    );
                    diagnostics.push(FtlDiagnostic {
                        message_text: format!(
                            "Duplicate shared term \"-{id}\" in {scope} in {} (first defined in {}).",
                            file.path, first.get()
                        ),
                        start: 0,
                        length: 0,
                        code: diag_code::DUPLICATE_ID,
                    });
                    continue;
                }
                owner.or_insert(file.path.as_str());
                let mut attr_patterns = BTreeMap::new();
                for attr in &term.attributes {
                    attr_patterns.insert(
                        attr.id.name.to_string(),
                        analyze_pattern(&attr.value, source, &index),
                    );
                }
                let def = SharedTermDef {
                    path: file.path.clone(),
                    locale: file.locale.clone(),
                    snippet: serialize_term_snippet(&term),
                    value_pattern: analyze_pattern(&term.value, source, &index),
                    attribute_patterns: attr_patterns,
                };
                defs.entry(term.id.name.to_string()).or_default().push(def);
            }
        }
    }

    (defs, locales)
}
