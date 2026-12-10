use super::{AnalyzedMessage, AnalyzedTerm};
use crate::{
    pattern::{RefKind, ReferenceTarget},
    types::{FtlDiagnostic, diag_code},
};
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub(super) enum NodeKey {
    TermValue(String),
    TermAttr(String, String),
    MessageValue(String),
    MessageAttr(String, String),
}

impl NodeKey {
    fn label(&self) -> String {
        match self {
            Self::TermValue(id) => format!("-{id}"),
            Self::TermAttr(id, attr) => format!("-{id}.{attr}"),
            Self::MessageValue(id) => id.clone(),
            Self::MessageAttr(id, attr) => format!("{id}.{attr}"),
        }
    }
}

fn ref_to_node_key(r: &ReferenceTarget) -> NodeKey {
    match (&r.kind, &r.attribute) {
        (RefKind::Term, None) => NodeKey::TermValue(r.id.clone()),
        (RefKind::Term, Some(attr)) => NodeKey::TermAttr(r.id.clone(), attr.clone()),
        (RefKind::Message, None) => NodeKey::MessageValue(r.id.clone()),
        (RefKind::Message, Some(attr)) => NodeKey::MessageAttr(r.id.clone(), attr.clone()),
    }
}

#[derive(Clone, Copy, Eq, PartialEq)]
enum VisitState {
    Visiting,
    Visited,
}

struct CycleDetector<'a> {
    adjacency: &'a BTreeMap<NodeKey, Vec<NodeKey>>,
    node_spans: &'a HashMap<NodeKey, (u32, u32)>,
    state: HashMap<NodeKey, VisitState>,
    stack: Vec<NodeKey>,
    cyclic_nodes: HashSet<NodeKey>,
    reported_cycles: HashSet<String>,
    diagnostics: &'a mut Vec<FtlDiagnostic>,
}

impl CycleDetector<'_> {
    fn visit(&mut self, node: &NodeKey) {
        match self.state.get(node).copied() {
            Some(VisitState::Visited) => return,
            Some(VisitState::Visiting) => {
                if let Some(start_idx) = self.stack.iter().position(|n| n == node) {
                    let mut cycle_nodes = self.stack[start_idx..].to_vec();
                    for n in &cycle_nodes {
                        self.cyclic_nodes.insert(n.clone());
                    }
                    cycle_nodes.push(node.clone());
                    let cycle_str = cycle_nodes
                        .iter()
                        .map(NodeKey::label)
                        .collect::<Vec<_>>()
                        .join(" -> ");
                    if self.reported_cycles.insert(cycle_str.clone()) {
                        let (start, length) = self.node_spans.get(node).copied().unwrap_or((0, 0));
                        self.diagnostics.push(FtlDiagnostic {
                            message_text: format!(
                                "Circular Fluent reference detected: {cycle_str}"
                            ),
                            start,
                            length,
                            code: diag_code::CIRCULAR_REFERENCE,
                        });
                    }
                }
                return;
            }
            None => {}
        }

        self.state.insert(node.clone(), VisitState::Visiting);
        self.stack.push(node.clone());
        if let Some(neighbors) = self.adjacency.get(node) {
            for next in neighbors {
                self.visit(next);
            }
        }
        self.stack.pop();
        self.state.insert(node.clone(), VisitState::Visited);
    }
}

pub(super) fn detect_cycles(
    terms: &BTreeMap<String, AnalyzedTerm>,
    messages: &BTreeMap<String, AnalyzedMessage>,
    diagnostics: &mut Vec<FtlDiagnostic>,
) -> HashSet<NodeKey> {
    let mut adjacency: BTreeMap<NodeKey, Vec<NodeKey>> = BTreeMap::new();
    let mut node_spans: HashMap<NodeKey, (u32, u32)> = HashMap::new();

    for (id, term) in terms {
        let key = NodeKey::TermValue(id.clone());
        node_spans.insert(key.clone(), (term.id_utf16_start, term.id_utf16_len));
        let edges = term
            .value_pattern
            .references
            .iter()
            .map(ref_to_node_key)
            .collect();
        adjacency.insert(key, edges);

        for (attr_name, pat) in &term.attribute_patterns {
            let attr_key = NodeKey::TermAttr(id.clone(), attr_name.clone());
            node_spans.insert(attr_key.clone(), (term.id_utf16_start, term.id_utf16_len));
            let attr_edges = pat.references.iter().map(ref_to_node_key).collect();
            adjacency.insert(attr_key, attr_edges);
        }
    }

    for (id, msg) in messages {
        if let Some(pat) = &msg.value_pattern {
            let key = NodeKey::MessageValue(id.clone());
            node_spans.insert(key.clone(), (msg.id_utf16_start, msg.id_utf16_len));
            let edges = pat.references.iter().map(ref_to_node_key).collect();
            adjacency.insert(key, edges);
        }
        for attr in &msg.attributes {
            let attr_key = NodeKey::MessageAttr(id.clone(), attr.name.clone());
            node_spans.insert(attr_key.clone(), (attr.id_utf16_start, attr.id_utf16_len));
            let attr_edges = attr
                .pattern
                .references
                .iter()
                .map(ref_to_node_key)
                .collect();
            adjacency.insert(attr_key, attr_edges);
        }
    }

    let keys: Vec<NodeKey> = adjacency.keys().cloned().collect();
    let mut detector = CycleDetector {
        adjacency: &adjacency,
        node_spans: &node_spans,
        state: HashMap::new(),
        stack: Vec::new(),
        cyclic_nodes: HashSet::new(),
        reported_cycles: HashSet::new(),
        diagnostics,
    };
    for key in &keys {
        detector.visit(key);
    }

    detector.cyclic_nodes
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analyzer::parse::parse_resource_entries;
    use wasm_bindgen_test::wasm_bindgen_test;

    #[wasm_bindgen_test]
    fn allows_non_cyclic_mutual_attribute_references() {
        let mut diagnostics = Vec::new();
        let entries = parse_resource_entries(
            "a = { b.label }\n    .label = A\nb = { a.label }\n    .label = B\n",
            &mut diagnostics,
        );
        let cyclic = detect_cycles(&entries.terms, &entries.messages, &mut diagnostics);

        assert!(diagnostics.is_empty(), "diagnostics: {diagnostics:?}");
        assert!(cyclic.is_empty(), "cyclic: {cyclic:?}");
    }

    #[wasm_bindgen_test]
    fn detects_indirect_value_to_attribute_cycles() {
        let mut diagnostics = Vec::new();
        let entries = parse_resource_entries(
            "a = { b.label }\n    .label = { a }\nb =\n    .label = { a.label }\n",
            &mut diagnostics,
        );
        let cyclic = detect_cycles(&entries.terms, &entries.messages, &mut diagnostics);

        assert_eq!(diagnostics.len(), 1);
        assert_eq!(diagnostics[0].code, diag_code::CIRCULAR_REFERENCE);
        assert!(cyclic.contains(&NodeKey::MessageValue("a".to_string())));
        assert!(cyclic.contains(&NodeKey::MessageAttr("b".to_string(), "label".to_string())));
        assert!(cyclic.contains(&NodeKey::MessageAttr("a".to_string(), "label".to_string())));
    }
}
