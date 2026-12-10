use super::graph::strongly_connected_components;
use crate::{
    identifier::{shared_term_export_name, to_internal_const_name},
    pattern::{RefKind, analyze_pattern},
    types::{FtlDiagnostic, SharedTermFile, SharedTermsJsInput, SharedTermsJsOutput, diag_code},
    utf16::Utf16Index,
};
use fluent_syntax::{ast, parser, serializer};
use std::collections::{BTreeMap, BTreeSet, HashSet};

struct ParsedTermEntry {
    snippet: String,
    term_deps: BTreeSet<String>,
}

fn parse_locale_terms(
    files: &[(&str, &str)],
    diagnostics: &mut Vec<FtlDiagnostic>,
) -> BTreeMap<String, ParsedTermEntry> {
    let mut map = BTreeMap::new();
    for (path, source) in files {
        let index = Utf16Index::new(source);
        let resource = match parser::parse(*source) {
            Ok(res) => res,
            Err((res, errors)) => {
                for err in errors {
                    diagnostics.push(FtlDiagnostic {
                        message_text: format!("Shared term syntax error in {path}: {err}"),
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
                let id = term.id.name.to_string();
                let mut deps = BTreeSet::new();
                let val_pat = analyze_pattern(&term.value, source, &index);
                for r in &val_pat.references {
                    if let RefKind::Term = r.kind {
                        deps.insert(r.id.clone());
                    }
                }
                for attr in &term.attributes {
                    let attr_pat = analyze_pattern(&attr.value, source, &index);
                    for r in &attr_pat.references {
                        if let RefKind::Term = r.kind {
                            deps.insert(r.id.clone());
                        }
                    }
                }
                let clean = ast::Term {
                    id: term.id.clone(),
                    value: term.value.clone(),
                    attributes: term.attributes.clone(),
                    comment: None,
                };
                let snippet = serializer::serialize(&ast::Resource {
                    body: vec![ast::Entry::Term(clean)],
                })
                .trim_end()
                .to_string();
                map.insert(
                    id,
                    ParsedTermEntry {
                        snippet,
                        term_deps: deps,
                    },
                );
            }
        }
    }
    map
}

fn build_shared_term_adjacency(
    terms: &BTreeMap<String, ParsedTermEntry>,
) -> BTreeMap<String, BTreeSet<String>> {
    let mut adjacency = BTreeMap::new();
    for (id, entry) in terms {
        let deps = entry
            .term_deps
            .iter()
            .filter(|dep| terms.contains_key(*dep))
            .cloned()
            .collect();
        adjacency.insert(id.clone(), deps);
    }
    adjacency
}

fn format_shared_term_deps_suffix(
    scc: &[String],
    terms: &BTreeMap<String, ParsedTermEntry>,
    const_names: &BTreeMap<String, String>,
) -> String {
    let scc_set: HashSet<&str> = scc.iter().map(String::as_str).collect();
    let mut external_deps = BTreeSet::new();
    for id in scc {
        for dep in &terms[id].term_deps {
            if !scc_set.contains(dep.as_str()) {
                external_deps.insert(dep.as_str());
            }
        }
    }
    let mut refs = Vec::new();
    let mut seen = HashSet::new();
    for dep in external_deps {
        if let Some(name) = const_names.get(dep)
            && seen.insert(name.clone())
        {
            refs.push(name.clone());
        }
    }
    if refs.is_empty() {
        String::new()
    } else {
        format!(", [{}]", refs.join(", "))
    }
}

fn emit_common_shared_terms(
    shared_terms: &[SharedTermFile],
    runtime_import: &str,
    diagnostics: &mut Vec<FtlDiagnostic>,
) -> String {
    let files: Vec<(&str, &str)> = shared_terms
        .iter()
        .map(|f| (f.path.as_str(), f.source.as_str()))
        .collect();
    let terms = parse_locale_terms(&files, diagnostics);
    if terms.is_empty() {
        return String::from("export {};\n");
    }

    let adjacency = build_shared_term_adjacency(&terms);
    let sccs = strongly_connected_components(&adjacency);
    let mut used_consts = HashSet::from([String::from("_scope")]);
    for id in terms.keys() {
        used_consts.insert(shared_term_export_name(id));
    }

    let mut term_consts = BTreeMap::new();
    let mut scc_consts = Vec::with_capacity(sccs.len());
    for scc in &sccs {
        let const_name = if scc.len() == 1 {
            shared_term_export_name(&scc[0])
        } else {
            to_internal_const_name("scc", &scc[0], &mut used_consts)
        };
        for id in scc {
            term_consts.insert(id.clone(), const_name.clone());
        }
        scc_consts.push(const_name);
    }

    let mut lines = vec![format!(
        "import {{ defineTerm }} from {};",
        serde_json::to_string(runtime_import).expect("string serializes")
    )];
    lines.push(String::new());
    for (scc, const_name) in sccs.iter().zip(scc_consts.iter()) {
        let deps_suffix = format_shared_term_deps_suffix(scc, &terms, &term_consts);
        if scc.len() == 1 {
            let entry = &terms[&scc[0]];
            lines.push(format!(
                "export const {const_name} = /* @__PURE__ */ defineTerm({}{deps_suffix});",
                serde_json::to_string(&entry.snippet).expect("string serializes")
            ));
        } else {
            let combined_snippet = scc
                .iter()
                .map(|id| terms[id].snippet.as_str())
                .collect::<Vec<_>>()
                .join("\n\n");
            lines.push(format!(
                "const {const_name} = /* @__PURE__ */ defineTerm({}{deps_suffix});",
                serde_json::to_string(&combined_snippet).expect("string serializes")
            ));
            for id in scc {
                let export_name = shared_term_export_name(id);
                lines.push(format!("export const {export_name} = {const_name};"));
            }
        }
    }
    lines.push(String::new());
    lines.join("\n")
}

fn emit_per_locale_shared_terms(
    shared_terms: &[SharedTermFile],
    runtime_import: &str,
    diagnostics: &mut Vec<FtlDiagnostic>,
) -> String {
    let mut by_locale: BTreeMap<String, Vec<(&str, &str)>> = BTreeMap::new();
    for file in shared_terms {
        if let Some(loc) = &file.locale {
            by_locale
                .entry(loc.clone())
                .or_default()
                .push((file.path.as_str(), file.source.as_str()));
        }
    }

    let mut parsed_by_locale = BTreeMap::new();
    let mut all_term_ids = BTreeSet::new();
    for (loc, files) in &by_locale {
        let parsed = parse_locale_terms(files, diagnostics);
        for id in parsed.keys() {
            all_term_ids.insert(id.clone());
        }
        parsed_by_locale.insert(loc.clone(), parsed);
    }

    if all_term_ids.is_empty() {
        return String::from("export {};\n");
    }

    let mut used_consts = HashSet::from([String::from("_scope")]);
    for id in &all_term_ids {
        used_consts.insert(shared_term_export_name(id));
    }

    let mut lines = vec![format!(
        "import {{ defineLocaleTerm, defineTerm }} from {};",
        serde_json::to_string(runtime_import).expect("string serializes")
    )];
    lines.push(String::new());

    let mut locale_term_consts: BTreeMap<(String, String), String> = BTreeMap::new();
    for (loc, terms) in &parsed_by_locale {
        let adjacency = build_shared_term_adjacency(terms);
        let sccs = strongly_connected_components(&adjacency);
        let mut const_names_for_loc = BTreeMap::new();
        let mut scc_consts = Vec::with_capacity(sccs.len());
        for scc in &sccs {
            let const_name =
                to_internal_const_name(&format!("loc_{loc}"), &scc[0], &mut used_consts);
            for id in scc {
                const_names_for_loc.insert(id.clone(), const_name.clone());
            }
            scc_consts.push(const_name);
        }
        for (scc, const_name) in sccs.iter().zip(scc_consts.iter()) {
            let deps_suffix = format_shared_term_deps_suffix(scc, terms, &const_names_for_loc);
            let combined_snippet = scc
                .iter()
                .map(|id| terms[id].snippet.as_str())
                .collect::<Vec<_>>()
                .join("\n\n");
            lines.push(format!(
                "const {const_name} = /* @__PURE__ */ defineTerm({}{deps_suffix});",
                serde_json::to_string(&combined_snippet).expect("string serializes")
            ));
            for id in scc {
                locale_term_consts.insert((loc.clone(), id.clone()), const_name.clone());
            }
        }
    }

    lines.push(String::new());
    for id in &all_term_ids {
        let export_name = shared_term_export_name(id);
        let mut map_entries = Vec::new();
        for loc in parsed_by_locale.keys() {
            if let Some(const_name) = locale_term_consts.get(&(loc.clone(), id.clone())) {
                map_entries.push(format!(
                    "{}: {const_name}",
                    serde_json::to_string(loc).expect("string serializes")
                ));
            }
        }
        lines.push(format!(
            "export const {export_name} = /* @__PURE__ */ defineLocaleTerm({{ {} }});",
            map_entries.join(", ")
        ));
    }
    lines.push(String::new());
    lines.join("\n")
}

pub fn emit_shared_terms_js(input: &SharedTermsJsInput) -> SharedTermsJsOutput {
    let runtime_import = input
        .runtime_import
        .as_deref()
        .unwrap_or("fluent-content-mapper/runtime");
    let mut diagnostics = Vec::new();

    let has_per_locale = input.shared_terms.iter().any(|f| f.locale.is_some());
    let js_code = if has_per_locale {
        emit_per_locale_shared_terms(&input.shared_terms, runtime_import, &mut diagnostics)
    } else {
        emit_common_shared_terms(&input.shared_terms, runtime_import, &mut diagnostics)
    };

    SharedTermsJsOutput {
        js_code,
        diagnostics,
    }
}
