use super::{
    SharedTermDef,
    graph::{NodeKey, ReferenceGraph, ref_to_node_key},
};
use crate::{
    pattern::{
        AnalyzedPattern, RefKind, ReferenceTarget, SelectProfile, TermArgValue, TermVarProfile,
        VariantKeyProfile, VariantProfile,
    },
    types::{FtlDiagnostic, diag_code},
};
use std::collections::{BTreeMap, BTreeSet, HashSet};

fn message_ref_key((id, attr): &(String, Option<String>)) -> NodeKey {
    match attr {
        Some(attr) => NodeKey::MessageAttr(id.clone(), attr.clone()),
        None => NodeKey::MessageValue(id.clone()),
    }
}

fn collect_all_vars(
    profile: &TermVarProfile,
    graph: &ReferenceGraph<'_>,
    visited: &mut HashSet<NodeKey>,
    out: &mut BTreeSet<String>,
) {
    out.extend(profile.all_vars.iter().cloned());
    for msg_ref in &profile.all_message_refs {
        let key = message_ref_key(msg_ref);
        if visited.insert(key.clone())
            && let Some(node) = graph.get(&key)
        {
            collect_all_vars(&node.pattern.term_vars, graph, visited, out);
        }
    }
}

fn select_variant<'a>(
    select: &'a SelectProfile,
    provided: &BTreeMap<&str, &TermArgValue>,
) -> Option<&'a VariantProfile> {
    let sel = select.selector_var.as_deref()?;
    match provided.get(sel).copied() {
        None => select.variants.iter().find(|variant| variant.default),
        Some(TermArgValue::String(value)) => select
            .variants
            .iter()
            .find(|variant| {
                matches!(&variant.key, VariantKeyProfile::Identifier(key) if key == value)
            })
            .or_else(|| select.variants.iter().find(|variant| variant.default)),
        Some(TermArgValue::Number(value)) => {
            let target = value.parse::<f64>().ok()?;
            if !target.is_finite() {
                return None;
            }
            for variant in &select.variants {
                match &variant.key {
                    // An identifier variant may match a locale-dependent plural category
                    // before any later numeric variant, so do not guess which branch wins.
                    VariantKeyProfile::Identifier(_) => return None,
                    VariantKeyProfile::Number(key) => {
                        if key
                            .parse::<f64>()
                            .ok()
                            .is_some_and(|n| n.is_finite() && n == target)
                        {
                            return Some(variant);
                        }
                    }
                }
            }
            None
        }
        Some(TermArgValue::Dynamic) => None,
    }
}

fn required_vars(
    profile: &TermVarProfile,
    provided: &BTreeMap<&str, &TermArgValue>,
    graph: &ReferenceGraph<'_>,
    visiting: &mut HashSet<NodeKey>,
) -> BTreeSet<String> {
    let mut required = profile.unconditional_vars.clone();
    for msg_ref in &profile.unconditional_message_refs {
        let key = message_ref_key(msg_ref);
        if let Some(node) = graph.get(&key)
            && visiting.insert(key.clone())
        {
            required.extend(required_vars(
                &node.pattern.term_vars,
                provided,
                graph,
                visiting,
            ));
            visiting.remove(&key);
        }
    }

    for select in &profile.selects {
        if let Some(variant) = select_variant(select, provided) {
            required.extend(required_vars(&variant.profile, provided, graph, visiting));
        } else if let Some((first, rest)) = select.variants.split_first() {
            let mut common = required_vars(&first.profile, provided, graph, visiting);
            for variant in rest {
                let branch = required_vars(&variant.profile, provided, graph, visiting);
                common.retain(|name| branch.contains(name));
                if common.is_empty() {
                    break;
                }
            }
            required.extend(common);
        }
    }

    required
}

fn push_unique(diagnostics: &mut Vec<FtlDiagnostic>, diagnostic: FtlDiagnostic) {
    if !diagnostics.contains(&diagnostic) {
        diagnostics.push(diagnostic);
    }
}

fn target_profiles<'a>(
    reference: &ReferenceTarget,
    target_key: &NodeKey,
    graph: &'a ReferenceGraph<'a>,
    shared_term_defs: &'a BTreeMap<String, Vec<SharedTermDef>>,
) -> Vec<&'a TermVarProfile> {
    if let Some(local) = graph.get(target_key) {
        return vec![&local.pattern.term_vars];
    }
    let Some(defs) = shared_term_defs.get(&reference.id) else {
        return Vec::new();
    };
    defs.iter()
        .filter_map(|def| match &reference.attribute {
            None => Some(&def.value_pattern.term_vars),
            Some(attr) => def.attribute_patterns.get(attr).map(|p| &p.term_vars),
        })
        .collect()
}

fn check_pattern_term_calls(
    pattern: &AnalyzedPattern,
    graph: &ReferenceGraph<'_>,
    shared_term_defs: &BTreeMap<String, Vec<SharedTermDef>>,
    diagnostics: &mut Vec<FtlDiagnostic>,
) {
    for reference in &pattern.references {
        if !matches!(reference.kind, RefKind::Term) {
            continue;
        }
        let Some(call) = &reference.term_args else {
            continue;
        };
        let target_key = ref_to_node_key(reference);
        let label = target_key.label();

        for &(start, length) in &call.positional_spans {
            push_unique(
                diagnostics,
                FtlDiagnostic {
                    code: diag_code::INVALID_TERM_ARGUMENT,
                    message_text: format!(
                        "Fluent term \"{label}\" does not accept positional arguments."
                    ),
                    start,
                    length,
                },
            );
        }

        let mut provided: BTreeMap<&str, &TermArgValue> = BTreeMap::new();
        for arg in &call.named {
            // Duplicate named arguments are already reported by fluent-syntax (code 1001).
            provided.insert(arg.name.as_str(), &arg.value);
        }

        let targets = target_profiles(reference, &target_key, graph, shared_term_defs);
        if targets.is_empty() {
            continue;
        }

        let mut known_vars = BTreeSet::new();
        for target in &targets {
            let mut visited = HashSet::new();
            collect_all_vars(target, graph, &mut visited, &mut known_vars);
        }

        if !reference.in_selector {
            let (first, rest) = targets.split_first().expect("non-empty targets");
            let mut required = required_vars(first, &provided, graph, &mut HashSet::new());
            for target in rest {
                let branch = required_vars(target, &provided, graph, &mut HashSet::new());
                required.retain(|name| branch.contains(name));
                if required.is_empty() {
                    break;
                }
            }

            for var in required {
                if !provided.contains_key(var.as_str()) {
                    push_unique(
                        diagnostics,
                        FtlDiagnostic {
                            code: diag_code::INVALID_TERM_ARGUMENT,
                            message_text: format!(
                                "Missing required argument \"${var}\" for Fluent term \"{label}\"."
                            ),
                            start: reference.utf16_start,
                            length: reference.utf16_len,
                        },
                    );
                }
            }
        }

        for arg in &call.named {
            if !known_vars.contains(&arg.name) {
                push_unique(
                    diagnostics,
                    FtlDiagnostic {
                        code: diag_code::INVALID_TERM_ARGUMENT,
                        message_text: format!(
                            "Unknown argument \"{}\" for Fluent term \"{label}\".",
                            arg.name
                        ),
                        start: arg.utf16_start,
                        length: arg.utf16_len,
                    },
                );
            }
        }
    }
}

pub(super) fn check_term_arguments(
    graph: &ReferenceGraph<'_>,
    shared_term_defs: &BTreeMap<String, Vec<SharedTermDef>>,
    file_name: &str,
    is_shared_file: bool,
    diagnostics: &mut Vec<FtlDiagnostic>,
) {
    for node in graph.values() {
        check_pattern_term_calls(node.pattern, graph, shared_term_defs, diagnostics);
    }
    if is_shared_file {
        for defs in shared_term_defs.values() {
            for def in defs {
                if def.path == file_name {
                    check_pattern_term_calls(
                        &def.value_pattern,
                        graph,
                        shared_term_defs,
                        diagnostics,
                    );
                    for attr_pattern in def.attribute_patterns.values() {
                        check_pattern_term_calls(
                            attr_pattern,
                            graph,
                            shared_term_defs,
                            diagnostics,
                        );
                    }
                }
            }
        }
    }
}
