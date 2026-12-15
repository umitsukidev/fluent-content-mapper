use super::graph::{NodeKey, ReferenceGraph};
use crate::{pattern::merge_var_map, types::VarType};
use std::collections::{BTreeMap, HashSet};

pub(super) fn infer_external_variables(
    graph: &ReferenceGraph<'_>,
    cyclic_nodes: &HashSet<NodeKey>,
) -> BTreeMap<NodeKey, BTreeMap<String, VarType>> {
    let mut resolved = BTreeMap::new();
    for root in graph.keys().filter(|key| is_message(key)) {
        let mut variables = BTreeMap::new();
        let mut visited = HashSet::new();
        let mut pending = vec![root.clone()];
        while let Some(key) = pending.pop() {
            let Some(node) = graph.get(&key) else {
                continue;
            };
            if !visited.insert(key) {
                continue;
            }
            merge_var_map(&mut variables, &node.pattern.direct_vars);
            // Term arguments belong to a separate scope, even when a term references a message.
            pending.extend(
                node.edges()
                    .filter(|next| is_message(next) && !cyclic_nodes.contains(next)),
            );
        }
        resolved.insert(root.clone(), variables);
    }
    resolved
}

fn is_message(key: &NodeKey) -> bool {
    matches!(key, NodeKey::MessageValue(_) | NodeKey::MessageAttr(_, _))
}
