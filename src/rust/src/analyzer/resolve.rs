use super::{AnalyzedMessage, AnalyzedTerm, SharedTermDef, cycle::NodeKey};
use crate::{
    pattern::{AnalyzedPattern, RefKind, merge_var_map},
    types::{FtlDiagnostic, VarType, diag_code},
};
use std::collections::{BTreeMap, BTreeSet, HashSet};

struct ResolveContext<'a> {
    terms: &'a BTreeMap<String, AnalyzedTerm>,
    messages: &'a BTreeMap<String, AnalyzedMessage>,
    shared_terms: &'a BTreeMap<String, Vec<SharedTermDef>>,
    configured_locales: &'a BTreeSet<String>,
    cyclic_nodes: &'a HashSet<NodeKey>,
}

struct PatternResolver<'a> {
    ctx: &'a ResolveContext<'a>,
    out_vars: &'a mut BTreeMap<String, VarType>,
    out_term_deps: &'a mut BTreeSet<String>,
    out_message_deps: &'a mut BTreeSet<String>,
    out_shared_term_deps: &'a mut BTreeSet<String>,
    referenced_messages: &'a mut HashSet<String>,
    visited_local: HashSet<NodeKey>,
    visited_shared: HashSet<String>,
    diagnostics: &'a mut Vec<FtlDiagnostic>,
}

impl PatternResolver<'_> {
    fn resolve_shared_term(
        &mut self,
        term_id: &str,
        attr: Option<&str>,
        ref_start: u32,
        ref_len: u32,
    ) -> bool {
        let Some(defs) = self.ctx.shared_terms.get(term_id) else {
            return false;
        };

        if !self.ctx.configured_locales.is_empty() {
            for loc in self.ctx.configured_locales {
                let has_for_loc = defs
                    .iter()
                    .any(|d| d.locale.as_deref() == Some(loc.as_str()));
                if !has_for_loc {
                    self.diagnostics.push(FtlDiagnostic {
                        message_text: format!(
                            "Shared term \"-{term_id}\" is missing for locale \"{loc}\"."
                        ),
                        start: ref_start,
                        length: ref_len,
                        code: diag_code::SHARED_TERM_ERROR,
                    });
                }
            }
        }

        self.out_shared_term_deps.insert(term_id.to_string());
        let visit_key = match attr {
            Some(a) => format!("{term_id}.{a}"),
            None => term_id.to_string(),
        };
        if !self.visited_shared.insert(visit_key) {
            return true;
        }

        let mut reported_undefined = HashSet::new();
        for def in defs {
            let pattern = match attr {
                Some(attr_name) => {
                    let Some(pat) = def.attribute_patterns.get(attr_name) else {
                        self.diagnostics.push(FtlDiagnostic {
                            message_text: format!(
                                "Undefined shared term attribute \"-{term_id}.{attr_name}\"."
                            ),
                            start: ref_start,
                            length: ref_len,
                            code: diag_code::UNDEFINED_TERM,
                        });
                        continue;
                    };
                    pat
                }
                None => &def.value_pattern,
            };
            for nested in &pattern.references {
                if let RefKind::Term = nested.kind
                    && !self.resolve_shared_term(
                        &nested.id,
                        nested.attribute.as_deref(),
                        ref_start,
                        ref_len,
                    )
                    && reported_undefined.insert(nested.id.clone())
                {
                    self.diagnostics.push(FtlDiagnostic {
                        message_text: format!("Undefined Fluent term \"-{}\".", nested.id),
                        start: ref_start,
                        length: ref_len,
                        code: diag_code::UNDEFINED_TERM,
                    });
                }
            }
        }
        true
    }

    fn resolve_pattern(&mut self, pattern: &AnalyzedPattern, in_term: bool) {
        if !in_term {
            merge_var_map(self.out_vars, &pattern.direct_vars);
        }

        for r in &pattern.references {
            match r.kind {
                RefKind::Term => {
                    if let Some(target_term) = self.ctx.terms.get(&r.id) {
                        let (target_pattern, key) = match &r.attribute {
                            Some(attr_name) => {
                                let Some(pat) = target_term.attribute_patterns.get(attr_name)
                                else {
                                    self.diagnostics.push(FtlDiagnostic {
                                        message_text: format!(
                                            "Undefined term attribute \"-{}.{attr_name}\".",
                                            r.id
                                        ),
                                        start: r.utf16_start,
                                        length: r.utf16_len,
                                        code: diag_code::UNDEFINED_TERM,
                                    });
                                    continue;
                                };
                                (pat, NodeKey::TermAttr(r.id.clone(), attr_name.clone()))
                            }
                            None => (&target_term.value_pattern, NodeKey::TermValue(r.id.clone())),
                        };
                        self.out_term_deps.insert(r.id.clone());
                        if self.ctx.cyclic_nodes.contains(&key) || !self.visited_local.insert(key) {
                            continue;
                        }
                        self.resolve_pattern(target_pattern, true);
                    } else if !self.resolve_shared_term(
                        &r.id,
                        r.attribute.as_deref(),
                        r.utf16_start,
                        r.utf16_len,
                    ) {
                        self.diagnostics.push(FtlDiagnostic {
                            message_text: format!("Undefined Fluent term \"-{}\".", r.id),
                            start: r.utf16_start,
                            length: r.utf16_len,
                            code: diag_code::UNDEFINED_TERM,
                        });
                    }
                }
                RefKind::Message => {
                    let Some(target_msg) = self.ctx.messages.get(&r.id) else {
                        self.diagnostics.push(FtlDiagnostic {
                            message_text: format!("Undefined Fluent message \"{}\".", r.id),
                            start: r.utf16_start,
                            length: r.utf16_len,
                            code: diag_code::UNDEFINED_MESSAGE,
                        });
                        continue;
                    };
                    let (target_pattern, key) = match &r.attribute {
                        Some(attr_name) => {
                            let Some(attr) =
                                target_msg.attributes.iter().find(|a| a.name == *attr_name)
                            else {
                                self.diagnostics.push(FtlDiagnostic {
                                    message_text: format!(
                                        "Undefined message attribute \"{}.{attr_name}\".",
                                        r.id
                                    ),
                                    start: r.utf16_start,
                                    length: r.utf16_len,
                                    code: diag_code::UNDEFINED_MESSAGE,
                                });
                                continue;
                            };
                            (
                                &attr.pattern,
                                NodeKey::MessageAttr(r.id.clone(), attr_name.clone()),
                            )
                        }
                        None => {
                            let Some(val_pat) = &target_msg.value_pattern else {
                                self.diagnostics.push(FtlDiagnostic {
                                    message_text: format!(
                                        "Message \"{}\" has no value pattern.",
                                        r.id
                                    ),
                                    start: r.utf16_start,
                                    length: r.utf16_len,
                                    code: diag_code::UNDEFINED_MESSAGE,
                                });
                                continue;
                            };
                            (val_pat, NodeKey::MessageValue(r.id.clone()))
                        }
                    };
                    self.referenced_messages.insert(r.id.clone());
                    self.out_message_deps.insert(r.id.clone());
                    if self.ctx.cyclic_nodes.contains(&key) || !self.visited_local.insert(key) {
                        continue;
                    }
                    self.resolve_pattern(target_pattern, in_term);
                }
            }
        }
    }
}

pub(super) fn resolve_bundle_references(
    terms: &mut BTreeMap<String, AnalyzedTerm>,
    messages: &mut BTreeMap<String, AnalyzedMessage>,
    message_order: &[String],
    shared_term_defs: &BTreeMap<String, Vec<SharedTermDef>>,
    configured_locales: &BTreeSet<String>,
    cyclic_nodes: &HashSet<NodeKey>,
    diagnostics: &mut Vec<FtlDiagnostic>,
) {
    let mut referenced_messages = HashSet::new();

    let term_ids: Vec<String> = terms.keys().cloned().collect();
    for term_id in term_ids {
        let term = terms.get(&term_id).cloned().expect("term exists");
        let mut dummy_vars = BTreeMap::new();
        let mut t_deps = BTreeSet::new();
        let mut m_deps = BTreeSet::new();
        let mut st_deps = BTreeSet::new();
        {
            let ctx = ResolveContext {
                terms,
                messages,
                shared_terms: shared_term_defs,
                configured_locales,
                cyclic_nodes,
            };
            let mut resolver = PatternResolver {
                ctx: &ctx,
                out_vars: &mut dummy_vars,
                out_term_deps: &mut t_deps,
                out_message_deps: &mut m_deps,
                out_shared_term_deps: &mut st_deps,
                referenced_messages: &mut referenced_messages,
                visited_local: HashSet::from([NodeKey::TermValue(term_id.clone())]),
                visited_shared: HashSet::new(),
                diagnostics,
            };
            resolver.resolve_pattern(&term.value_pattern, true);
            for (attr_name, pat) in &term.attribute_patterns {
                let mut attr_resolver = PatternResolver {
                    ctx: &ctx,
                    out_vars: &mut dummy_vars,
                    out_term_deps: &mut t_deps,
                    out_message_deps: &mut m_deps,
                    out_shared_term_deps: &mut st_deps,
                    referenced_messages: &mut referenced_messages,
                    visited_local: HashSet::from([NodeKey::TermAttr(
                        term_id.clone(),
                        attr_name.clone(),
                    )]),
                    visited_shared: HashSet::new(),
                    diagnostics,
                };
                attr_resolver.resolve_pattern(pat, true);
            }
        }
        if let Some(target) = terms.get_mut(&term_id) {
            target.term_deps = t_deps;
            target.message_deps = m_deps;
            target.shared_term_deps = st_deps;
        }
    }

    for msg_id in message_order {
        let msg = messages.get(msg_id).cloned().expect("message exists");
        let mut val_vars = BTreeMap::new();
        let mut val_t_deps = BTreeSet::new();
        let mut val_m_deps = BTreeSet::new();
        let mut val_st_deps = BTreeSet::new();
        let mut resolved_attrs = msg.attributes.clone();

        {
            let ctx = ResolveContext {
                terms,
                messages,
                shared_terms: shared_term_defs,
                configured_locales,
                cyclic_nodes,
            };
            if let Some(val_pat) = &msg.value_pattern {
                let mut resolver = PatternResolver {
                    ctx: &ctx,
                    out_vars: &mut val_vars,
                    out_term_deps: &mut val_t_deps,
                    out_message_deps: &mut val_m_deps,
                    out_shared_term_deps: &mut val_st_deps,
                    referenced_messages: &mut referenced_messages,
                    visited_local: HashSet::from([NodeKey::MessageValue(msg_id.clone())]),
                    visited_shared: HashSet::new(),
                    diagnostics,
                };
                resolver.resolve_pattern(val_pat, false);
            }
            for attr in &mut resolved_attrs {
                let mut resolver = PatternResolver {
                    ctx: &ctx,
                    out_vars: &mut attr.resolved_vars,
                    out_term_deps: &mut attr.term_deps,
                    out_message_deps: &mut attr.message_deps,
                    out_shared_term_deps: &mut attr.shared_term_deps,
                    referenced_messages: &mut referenced_messages,
                    visited_local: HashSet::from([NodeKey::MessageAttr(
                        msg_id.clone(),
                        attr.name.clone(),
                    )]),
                    visited_shared: HashSet::new(),
                    diagnostics,
                };
                resolver.resolve_pattern(&attr.pattern, false);
            }
        }

        if let Some(target) = messages.get_mut(msg_id) {
            target.resolved_value_vars = val_vars;
            target.value_term_deps = val_t_deps;
            target.value_message_deps = val_m_deps;
            target.value_shared_term_deps = val_st_deps;
            target.attributes = resolved_attrs;
        }
    }

    for msg_id in referenced_messages {
        if let Some(msg) = messages.get_mut(&msg_id) {
            msg.referenced_by_others = true;
        }
    }
}
