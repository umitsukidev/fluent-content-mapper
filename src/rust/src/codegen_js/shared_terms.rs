use super::graph::strongly_connected_components;
use crate::{
    analyzer::{SharedTermDef, check_shared_cycles, collect_shared_terms},
    identifier::{shared_term_export_name, to_internal_const_name},
    pattern::RefKind,
    types::{SharedTermsJsInput, SharedTermsJsOutput},
};
use std::collections::{BTreeMap, BTreeSet, HashSet};

struct ParsedTermEntry {
    snippet: String,
    term_deps: BTreeSet<String>,
}

impl From<SharedTermDef> for ParsedTermEntry {
    fn from(def: SharedTermDef) -> Self {
        let term_deps = std::iter::once(def.value_pattern)
            .chain(def.attribute_patterns.into_values())
            .flat_map(|pattern| pattern.references)
            .filter(|reference| matches!(reference.kind, RefKind::Term))
            .map(|reference| reference.id)
            .collect();
        Self {
            snippet: def.snippet,
            term_deps,
        }
    }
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
    terms: BTreeMap<String, ParsedTermEntry>,
    runtime_import: &str,
) -> String {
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
    parsed_by_locale: BTreeMap<String, BTreeMap<String, ParsedTermEntry>>,
    runtime_import: &str,
) -> String {
    let all_term_ids: BTreeSet<_> = parsed_by_locale
        .values()
        .flat_map(|terms| terms.keys().cloned())
        .collect();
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

    let (defs, locales) = collect_shared_terms(&input.shared_terms, &mut diagnostics);
    check_shared_cycles(&defs, &locales, &mut diagnostics);
    let mut common = BTreeMap::new();
    let mut localized = BTreeMap::<String, BTreeMap<String, ParsedTermEntry>>::new();
    for (id, variants) in defs {
        for def in variants {
            let terms = match &def.locale {
                Some(locale) => localized.entry(locale.clone()).or_default(),
                None => &mut common,
            };
            terms.entry(id.clone()).or_insert_with(|| def.into());
        }
    }
    let js_code = if locales.is_empty() {
        emit_common_shared_terms(common, runtime_import)
    } else {
        emit_per_locale_shared_terms(localized, runtime_import)
    };

    SharedTermsJsOutput {
        js_code,
        diagnostics,
    }
}
