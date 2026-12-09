/// Precomputed lookup table mapping UTF-8 byte offsets in `source` to UTF-16 code unit offsets.
pub struct Utf16Index {
    table: Vec<u32>,
}

impl Utf16Index {
    pub fn new(source: &str) -> Self {
        let mut table = vec![0u32; source.len() + 1];
        let mut utf16_pos = 0u32;
        for (byte_idx, ch) in source.char_indices() {
            let ch_len = ch.len_utf8();
            let ch_utf16 = ch.len_utf16() as u32;
            for slot in &mut table[byte_idx..byte_idx + ch_len] {
                *slot = utf16_pos;
            }
            utf16_pos += ch_utf16;
        }
        table[source.len()] = utf16_pos;
        Self { table }
    }

    pub fn offset(&self, byte_pos: usize) -> u32 {
        let clamped = byte_pos.min(self.table.len() - 1);
        self.table[clamped]
    }

    pub fn span(&self, byte_start: usize, byte_end: usize) -> (u32, u32) {
        let start = self.offset(byte_start);
        let end = self.offset(byte_end);
        (start, end.saturating_sub(start))
    }
}

/// Compute the `(byte_start, byte_end)` of `subslice` inside `source`, if it is a subslice.
pub fn byte_span_of(source: &str, subslice: &str) -> Option<(usize, usize)> {
    let base = source.as_ptr() as usize;
    let ptr = subslice.as_ptr() as usize;
    if ptr >= base && ptr <= base + source.len() {
        let start = ptr - base;
        let end = (start + subslice.len()).min(source.len());
        Some((start, end))
    } else {
        None
    }
}

pub fn utf16_len(text: &str) -> u32 {
    text.encode_utf16().count() as u32
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasm_bindgen_test::wasm_bindgen_test;

    #[wasm_bindgen_test]
    fn utf16_offsets_handle_multibyte_and_surrogate_pairs() {
        // 'あ' is 3 bytes UTF-8, 1 unit UTF-16; '😀' is 4 bytes UTF-8, 2 units UTF-16.
        let s = "あ😀x";
        let index = Utf16Index::new(s);
        assert_eq!(index.offset(0), 0);
        assert_eq!(index.offset(3), 1);
        assert_eq!(index.offset(7), 3);
        assert_eq!(index.offset(8), 4);
    }
}
