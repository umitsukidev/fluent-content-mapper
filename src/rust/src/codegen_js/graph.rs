use std::collections::{BTreeMap, BTreeSet};

/// Computes strongly connected components in dependencies-first topological order.
///
/// Neighbors not present as keys in `adjacency` are ignored.
pub(super) fn strongly_connected_components<K: Clone + Ord>(
    adjacency: &BTreeMap<K, BTreeSet<K>>,
) -> Vec<Vec<K>> {
    struct Tarjan<'a, K: Clone + Ord> {
        adjacency: &'a BTreeMap<K, BTreeSet<K>>,
        next_index: usize,
        indices: BTreeMap<K, usize>,
        lowlink: BTreeMap<K, usize>,
        stack: Vec<K>,
        on_stack: BTreeSet<K>,
        sccs: Vec<Vec<K>>,
    }

    impl<K: Clone + Ord> Tarjan<'_, K> {
        fn strongconnect(&mut self, v: &K) {
            let v_idx = self.next_index;
            self.next_index += 1;
            self.indices.insert(v.clone(), v_idx);
            self.lowlink.insert(v.clone(), v_idx);
            self.stack.push(v.clone());
            self.on_stack.insert(v.clone());

            if let Some(neighbors) = self.adjacency.get(v) {
                for w in neighbors {
                    if !self.adjacency.contains_key(w) {
                        continue;
                    }
                    if let Some(&w_idx) = self.indices.get(w) {
                        if self.on_stack.contains(w) {
                            let v_low = self.lowlink[v];
                            if w_idx < v_low {
                                self.lowlink.insert(v.clone(), w_idx);
                            }
                        }
                    } else {
                        self.strongconnect(w);
                        let w_low = self.lowlink[w];
                        let v_low = self.lowlink[v];
                        if w_low < v_low {
                            self.lowlink.insert(v.clone(), w_low);
                        }
                    }
                }
            }

            if self.lowlink[v] == v_idx {
                let mut component = Vec::new();
                while let Some(w) = self.stack.pop() {
                    self.on_stack.remove(&w);
                    let done = &w == v;
                    component.push(w);
                    if done {
                        break;
                    }
                }
                component.sort();
                self.sccs.push(component);
            }
        }
    }

    let mut tarjan = Tarjan {
        adjacency,
        next_index: 0,
        indices: BTreeMap::new(),
        lowlink: BTreeMap::new(),
        stack: Vec::new(),
        on_stack: BTreeSet::new(),
        sccs: Vec::new(),
    };

    for key in adjacency.keys() {
        if !tarjan.indices.contains_key(key) {
            tarjan.strongconnect(key);
        }
    }

    tarjan.sccs
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasm_bindgen_test::wasm_bindgen_test;

    fn pos_of(sccs: &[Vec<&str>], node: &str) -> usize {
        sccs.iter()
            .position(|scc| scc.contains(&node))
            .expect("node exists in sccs")
    }

    #[wasm_bindgen_test]
    fn orders_dag_dependencies_first() {
        let adjacency = BTreeMap::from([
            ("app", BTreeSet::from(["mid"])),
            ("leaf", BTreeSet::new()),
            ("mid", BTreeSet::from(["leaf"])),
        ]);
        let sccs = strongly_connected_components(&adjacency);
        assert_eq!(sccs, vec![vec!["leaf"], vec!["mid"], vec!["app"]]);
    }

    #[wasm_bindgen_test]
    fn condenses_two_and_three_node_cycles_with_upstream_and_downstream() {
        let adjacency = BTreeMap::from([
            ("base", BTreeSet::new()),
            ("a", BTreeSet::from(["b", "base"])),
            ("b", BTreeSet::from(["a"])),
            ("x", BTreeSet::from(["y"])),
            ("y", BTreeSet::from(["z"])),
            ("z", BTreeSet::from(["x", "a"])),
            ("top", BTreeSet::from(["z"])),
        ]);
        let sccs = strongly_connected_components(&adjacency);

        assert!(sccs.contains(&vec!["base"]));
        assert!(sccs.contains(&vec!["a", "b"]));
        assert!(sccs.contains(&vec!["x", "y", "z"]));
        assert!(sccs.contains(&vec!["top"]));

        assert!(pos_of(&sccs, "base") < pos_of(&sccs, "a"));
        assert!(pos_of(&sccs, "a") < pos_of(&sccs, "x"));
        assert!(pos_of(&sccs, "x") < pos_of(&sccs, "top"));
    }

    #[wasm_bindgen_test]
    fn handles_self_loops_and_ignores_missing_targets() {
        let adjacency = BTreeMap::from([
            (
                "self_node",
                BTreeSet::from(["self_node", "external_missing"]),
            ),
            ("consumer", BTreeSet::from(["self_node", "another_missing"])),
        ]);
        let sccs = strongly_connected_components(&adjacency);
        assert_eq!(sccs, vec![vec!["self_node"], vec!["consumer"]]);
    }
}
