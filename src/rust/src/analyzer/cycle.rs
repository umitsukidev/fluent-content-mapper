use super::graph::{NodeKey, ReferenceGraph};
use crate::types::{FtlDiagnostic, diag_code};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, Eq, PartialEq)]
enum VisitState {
    Visiting,
    Visited,
}

struct CycleDetector<'a> {
    graph: &'a ReferenceGraph<'a>,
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
                        let (start, length) = cycle_nodes
                            .iter()
                            .map(|key| &self.graph[key])
                            .find(|node| node.shared.is_none())
                            .map_or((0, 0), |node| node.span);
                        let context = cycle_nodes
                            .iter()
                            .find_map(|key| self.graph[key].shared)
                            .map(|def| def.context())
                            .unwrap_or_default();
                        let diagnostic = FtlDiagnostic {
                            message_text: format!(
                                "Circular Fluent reference detected{context}: {cycle_str}"
                            ),
                            start,
                            length,
                            code: diag_code::CIRCULAR_REFERENCE,
                        };
                        if !self.diagnostics.contains(&diagnostic) {
                            self.diagnostics.push(diagnostic);
                        }
                    }
                }
                return;
            }
            None => {}
        }

        self.state.insert(node.clone(), VisitState::Visiting);
        self.stack.push(node.clone());
        if let Some(current) = self.graph.get(node) {
            for next in current.edges() {
                self.visit(&next);
            }
        }
        self.stack.pop();
        self.state.insert(node.clone(), VisitState::Visited);
    }
}

pub(super) fn detect_cycles(
    graph: &ReferenceGraph<'_>,
    diagnostics: &mut Vec<FtlDiagnostic>,
) -> HashSet<NodeKey> {
    let mut detector = CycleDetector {
        graph,
        state: HashMap::new(),
        stack: Vec::new(),
        cyclic_nodes: HashSet::new(),
        reported_cycles: HashSet::new(),
        diagnostics,
    };
    for key in graph.keys() {
        detector.visit(key);
    }

    detector.cyclic_nodes
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analyzer::{graph::build_graph, parse::parse_resource_entries};
    use wasm_bindgen_test::wasm_bindgen_test;

    #[wasm_bindgen_test]
    fn allows_non_cyclic_mutual_attribute_references() {
        let mut diagnostics = Vec::new();
        let entries = parse_resource_entries(
            "a = { b.label }\n    .label = A\nb = { a.label }\n    .label = B\n",
            false,
            &mut diagnostics,
        );
        let cyclic = detect_cycles(
            &build_graph(&entries.terms, &entries.messages),
            &mut diagnostics,
        );

        assert!(diagnostics.is_empty(), "diagnostics: {diagnostics:?}");
        assert!(cyclic.is_empty(), "cyclic: {cyclic:?}");
    }

    #[wasm_bindgen_test]
    fn detects_indirect_value_to_attribute_cycles() {
        let mut diagnostics = Vec::new();
        let entries = parse_resource_entries(
            "a = { b.label }\n    .label = { a }\nb =\n    .label = { a.label }\n",
            false,
            &mut diagnostics,
        );
        let cyclic = detect_cycles(
            &build_graph(&entries.terms, &entries.messages),
            &mut diagnostics,
        );

        assert_eq!(diagnostics.len(), 1);
        assert_eq!(diagnostics[0].code, diag_code::CIRCULAR_REFERENCE);
        assert!(cyclic.contains(&NodeKey::MessageValue("a".to_string())));
        assert!(cyclic.contains(&NodeKey::MessageAttr("b".to_string(), "label".to_string())));
        assert!(cyclic.contains(&NodeKey::MessageAttr("a".to_string(), "label".to_string())));
    }
}
