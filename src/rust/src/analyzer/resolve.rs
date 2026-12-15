use super::{
    AnalyzedMessage, SharedTermDef,
    graph::{NodeKey, ReferenceGraph, ref_to_node_key},
};
use crate::types::{FtlDiagnostic, diag_code};
use std::collections::{BTreeMap, BTreeSet, HashSet};

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Dependencies {
    pub terms: BTreeSet<String>,
    pub messages: BTreeSet<String>,
    pub shared: BTreeSet<String>,
}

pub type PatternDependencies = BTreeMap<Option<String>, Dependencies>;

#[derive(Default)]
pub(super) struct Resolution {
    pub patterns: BTreeMap<NodeKey, PatternDependencies>,
    pub referenced_messages: HashSet<String>,
}

struct Resolver<'a> {
    graph: &'a ReferenceGraph<'a>,
    messages: &'a BTreeMap<String, AnalyzedMessage>,
    shared: &'a BTreeMap<String, Vec<SharedTermDef>>,
    locale: Option<&'a str>,
    diagnostics: &'a mut Vec<FtlDiagnostic>,
}

impl Resolver<'_> {
    fn undefined(&mut self, key: &NodeKey, (start, length): (u32, u32)) {
        let label = key.label();
        let (code, message_text) = match key {
            NodeKey::TermValue(id) | NodeKey::TermAttr(id, _)
                if self.shared.contains_key(id)
                    && !self.graph.contains_key(&NodeKey::TermValue(id.clone())) =>
            {
                (
                    diag_code::SHARED_TERM_ERROR,
                    format!(
                        "Shared term \"-{id}\" is missing for locale \"{}\".",
                        self.locale.unwrap_or_default()
                    ),
                )
            }
            NodeKey::TermValue(_) => (
                diag_code::UNDEFINED_TERM,
                format!("Undefined Fluent term \"{label}\"."),
            ),
            NodeKey::TermAttr(_, _) => (
                diag_code::UNDEFINED_TERM,
                format!("Undefined term attribute \"{label}\"."),
            ),
            NodeKey::MessageValue(id) if self.messages.contains_key(id) => (
                diag_code::UNDEFINED_MESSAGE,
                format!("Message \"{label}\" has no value pattern."),
            ),
            NodeKey::MessageValue(_) => (
                diag_code::UNDEFINED_MESSAGE,
                format!("Undefined Fluent message \"{label}\"."),
            ),
            NodeKey::MessageAttr(_, _) => (
                diag_code::UNDEFINED_MESSAGE,
                format!("Undefined message attribute \"{label}\"."),
            ),
        };
        let diagnostic = FtlDiagnostic {
            code,
            message_text,
            start,
            length,
        };
        if !self.diagnostics.contains(&diagnostic) {
            self.diagnostics.push(diagnostic);
        }
    }

    fn resolve(&mut self, root: &NodeKey) -> Dependencies {
        let mut deps = Dependencies::default();
        let mut visited = HashSet::from([root.clone()]);
        let mut pending = vec![(root.clone(), (0, 0))];
        while let Some((key, anchor)) = pending.pop() {
            let node = &self.graph[&key];
            for reference in &node.pattern.references {
                // Shared spans belong to another file. Anchor them at the consuming reference.
                let span = if node.shared.is_some() {
                    anchor
                } else {
                    (reference.utf16_start, reference.utf16_len)
                };
                let next = ref_to_node_key(reference);
                let Some(target) = self.graph.get(&next) else {
                    self.undefined(&next, span);
                    continue;
                };
                match &next {
                    NodeKey::TermValue(id) | NodeKey::TermAttr(id, _) => {
                        if target.shared.is_some() {
                            deps.shared.insert(id.clone());
                        } else {
                            deps.terms.insert(id.clone());
                        }
                    }
                    NodeKey::MessageValue(id) | NodeKey::MessageAttr(id, _) => {
                        deps.messages.insert(id.clone());
                    }
                }
                if visited.insert(next.clone()) {
                    pending.push((next, span));
                }
            }
        }
        deps
    }
}

impl Resolution {
    pub(super) fn resolve_locale(
        &mut self,
        graph: &ReferenceGraph<'_>,
        messages: &BTreeMap<String, AnalyzedMessage>,
        shared: &BTreeMap<String, Vec<SharedTermDef>>,
        locale: Option<&str>,
        diagnostics: &mut Vec<FtlDiagnostic>,
    ) {
        let mut resolver = Resolver {
            graph,
            messages,
            shared,
            locale,
            diagnostics,
        };
        for (key, node) in graph {
            if node.shared.is_some() {
                continue;
            }
            let deps = resolver.resolve(key);
            self.referenced_messages
                .extend(deps.messages.iter().cloned());
            if matches!(key, NodeKey::MessageValue(_) | NodeKey::MessageAttr(_, _)) {
                self.patterns
                    .entry(key.clone())
                    .or_default()
                    .insert(locale.map(str::to_owned), deps);
            }
        }
    }
}
