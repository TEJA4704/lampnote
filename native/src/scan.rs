//! How rows and cells are found in the bytes of a file.
//!
//! The rules are the same as in `src/kinds/csv.ts` (the page's copy, used for files of ordinary
//! size). A quote only opens a quoted cell at the start of a cell; inside a quoted cell a quote is
//! written either doubled (`""`, the CSV standard) or after a backslash (`\"`, as PostgreSQL and
//! many exports write it). A line break inside a quoted cell does not end the row.

use memchr::{memchr, memchr2};

/// Where the reader is, between two bytes.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum St {
    /// At the start of a cell (after a separator or a line break).
    FieldStart,
    /// Inside a cell that is not quoted.
    Unquoted,
    /// Inside a quoted cell.
    Quoted,
    /// Inside a quoted cell, right after a backslash (backslash dialect).
    QuotedEsc,
    /// Inside a quoted cell, right after a quote (doubled-quote dialect): a second quote means a
    /// quote character, anything else means the cell's quotes have closed.
    AfterQuote,
}

#[derive(Clone, Copy, Debug)]
pub struct Dialect {
    pub delim: u8,
    /// Quotes inside quoted cells are written `\"` (true) or `""` (false).
    pub backslash: bool,
}

/// Scan `buf` (which starts at byte `base` of the file) from state `st`. Every position where a
/// row starts (right after a line break that ends a row) is pushed into `out`. Returns the state
/// at the end of `buf`.
pub fn scan_table(buf: &[u8], base: u64, mut st: St, d: Dialect, out: &mut Vec<u64>) -> St {
    let n = buf.len();
    let mut i = 0usize;
    while i < n {
        match st {
            St::FieldStart => {
                let b = buf[i];
                if b == b'"' {
                    st = St::Quoted;
                } else if b == b'\n' {
                    out.push(base + i as u64 + 1);
                } else if b != d.delim {
                    st = St::Unquoted;
                }
                i += 1;
            }
            St::Unquoted => match memchr2(d.delim, b'\n', &buf[i..]) {
                Some(k) => {
                    let p = i + k;
                    if buf[p] == b'\n' {
                        out.push(base + p as u64 + 1);
                    }
                    st = St::FieldStart;
                    i = p + 1;
                }
                None => i = n,
            },
            St::Quoted => {
                if d.backslash {
                    match memchr2(b'"', b'\\', &buf[i..]) {
                        Some(k) => {
                            let p = i + k;
                            st = if buf[p] == b'\\' { St::QuotedEsc } else { St::Unquoted };
                            i = p + 1;
                        }
                        None => i = n,
                    }
                } else {
                    match memchr(b'"', &buf[i..]) {
                        Some(k) => {
                            st = St::AfterQuote;
                            i += k + 1;
                        }
                        None => i = n,
                    }
                }
            }
            St::QuotedEsc => {
                st = St::Quoted;
                i += 1;
            }
            St::AfterQuote => {
                if buf[i] == b'"' {
                    st = St::Quoted;
                    i += 1;
                } else {
                    // The quotes closed; this byte belongs to the rest of the cell. Look at it again.
                    st = St::Unquoted;
                }
            }
        }
    }
    st
}

/// The cells of one row: for each, where it starts and ends in the row (quotes included), and
/// whether it is quoted.
pub fn split_row(row: &[u8], d: Dialect) -> Vec<(usize, usize, bool)> {
    let mut out = Vec::new();
    let n = row.len();
    let mut i = 0usize;
    loop {
        let from = i;
        let mut quoted = false;
        if i < n && row[i] == b'"' {
            quoted = true;
            i += 1;
            while i < n {
                let c = row[i];
                if d.backslash && c == b'\\' {
                    i += 2;
                } else if c == b'"' {
                    if !d.backslash && i + 1 < n && row[i + 1] == b'"' {
                        i += 2;
                    } else {
                        i += 1;
                        break;
                    }
                } else {
                    i += 1;
                }
            }
        }
        while i < n && row[i] != d.delim {
            i += 1;
        }
        let to = i.min(n);
        out.push((from, to, quoted));
        if i >= n {
            break;
        }
        i += 1;
        if i == n {
            out.push((n, n, false));
            break;
        }
    }
    out
}

/// The value a cell holds: quotes taken off, escaped quotes turned back into quotes.
pub fn cell_value(raw: &[u8], quoted: bool, d: Dialect) -> Vec<u8> {
    if !quoted || raw.is_empty() {
        return raw.to_vec();
    }
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 1usize;
    let n = raw.len();
    let mut closed = false;
    while i < n {
        let c = raw[i];
        if !closed && d.backslash && c == b'\\' && i + 1 < n {
            out.push(raw[i + 1]);
            i += 2;
        } else if !closed && c == b'"' {
            if !d.backslash && i + 1 < n && raw[i + 1] == b'"' {
                out.push(b'"');
                i += 2;
            } else {
                closed = true;
                i += 1;
            }
        } else {
            out.push(c);
            i += 1;
        }
    }
    out
}

/// The content of a row without its line break (`\n` or `\r\n`).
pub fn trim_eol(row: &[u8]) -> &[u8] {
    let mut end = row.len();
    if end > 0 && row[end - 1] == b'\n' {
        end -= 1;
        if end > 0 && row[end - 1] == b'\r' {
            end -= 1;
        }
    }
    &row[..end]
}

#[cfg(test)]
mod tests {
    use super::*;

    const DQ: Dialect = Dialect { delim: b',', backslash: false };
    const BS: Dialect = Dialect { delim: b',', backslash: true };

    fn rows(text: &str, d: Dialect) -> Vec<u64> {
        let mut out = vec![0];
        scan_table(text.as_bytes(), 0, St::FieldStart, d, &mut out);
        out
    }

    #[test]
    fn line_breaks_in_quotes_do_not_end_rows() {
        assert_eq!(rows("a,b\n\"x\ny\",2\nz,3\n", DQ), vec![0, 4, 12, 16]);
        assert_eq!(rows("a,b\n\"x\\\"\ny\",2\n", BS), vec![0, 4, 14]);
    }

    #[test]
    fn a_quote_mid_cell_is_a_letter() {
        assert_eq!(rows("ab\"c,d\ne,f\n", DQ), vec![0, 7, 11]);
    }

    #[test]
    fn cells_and_values() {
        let r = b"1,\"a \"\"b\"\" c\",,x";
        let cells = split_row(r, DQ);
        assert_eq!(cells.len(), 4);
        assert_eq!(cell_value(&r[cells[1].0..cells[1].1], true, DQ), b"a \"b\" c");
        let r2 = b"\"q\\\"x\",\"\"";
        let c2 = split_row(r2, BS);
        assert_eq!(cell_value(&r2[c2[0].0..c2[0].1], true, BS), b"q\"x");
        assert_eq!(c2.len(), 2);
    }

    #[test]
    fn chunks_give_the_same_rows_as_one_pass() {
        let text = "id,note\n1,\"x\ny\"\n2,\"a,\"\"b\"\"\"\n3,c\n".repeat(50);
        let whole = rows(&text, DQ);
        for cut in [1, 7, 9, 13, 30, 100] {
            let bytes = text.as_bytes();
            let mut out = vec![0];
            let st = scan_table(&bytes[..cut], 0, St::FieldStart, DQ, &mut out);
            scan_table(&bytes[cut..], cut as u64, st, DQ, &mut out);
            assert_eq!(out, whole, "cut at {cut}");
        }
    }
}
