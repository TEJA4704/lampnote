// Throwaway comparison: the work a "large file" core has to do, in Rust.
// usage: bigbench <csv> <log>
use std::fs;
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let t = Instant::now();
    let csv = fs::read(&args[1]).unwrap();
    println!("rust  read csv ({} MB): {} ms", csv.len() / 1048576, t.elapsed().as_millis());

    // 1. where each row starts (a line break inside quotes does not end a row)
    let t = Instant::now();
    let mut starts: Vec<u64> = vec![0];
    let mut quoted = false;
    for (i, &b) in csv.iter().enumerate() {
        if b == b'"' {
            quoted = !quoted;
        } else if b == b'\n' && !quoted && i + 1 < csv.len() {
            starts.push(i as u64 + 1);
        }
    }
    println!("rust  index rows: {} rows in {} ms", starts.len(), t.elapsed().as_millis());

    // 2. rows that contain a word
    let t = Instant::now();
    let needle = b"name 99999";
    let mut hits = 0;
    for w in 0..starts.len() {
        let from = starts[w] as usize;
        let to = if w + 1 < starts.len() { starts[w + 1] as usize } else { csv.len() };
        if csv[from..to].windows(needle.len()).any(|x| x == needle) {
            hits += 1;
        }
    }
    println!("rust  filter rows by a word: {} hits in {} ms", hits, t.elapsed().as_millis());

    // 3. add up the third column
    let t = Instant::now();
    let mut sum: u64 = 0;
    for w in 1..starts.len() {
        let from = starts[w] as usize;
        let to = if w + 1 < starts.len() { starts[w + 1] as usize } else { csv.len() };
        let mut col = 0;
        let mut n: u64 = 0;
        for &b in &csv[from..to] {
            if b == b',' {
                col += 1;
                if col == 3 {
                    break;
                }
            } else if col == 2 && b.is_ascii_digit() {
                n = n * 10 + (b - b'0') as u64;
            }
        }
        sum += n;
    }
    println!("rust  sum of a column: {} in {} ms", sum, t.elapsed().as_millis());

    // 4. sort the rows by that column (the order only; the file is not touched)
    let t = Instant::now();
    let mut keys: Vec<(u64, u32)> = (1..starts.len())
        .map(|w| {
            let from = starts[w] as usize;
            let to = if w + 1 < starts.len() { starts[w + 1] as usize } else { csv.len() };
            let mut col = 0;
            let mut n: u64 = 0;
            for &b in &csv[from..to] {
                if b == b',' {
                    col += 1;
                    if col == 3 {
                        break;
                    }
                } else if col == 2 && b.is_ascii_digit() {
                    n = n * 10 + (b - b'0') as u64;
                }
            }
            (n, w as u32)
        })
        .collect();
    keys.sort_unstable();
    println!("rust  sort by a column: {} ms (first row {})", t.elapsed().as_millis(), keys[0].1);

    // 5. a large log: where each line starts, and the lines that say ERROR
    let t = Instant::now();
    let log = fs::read(&args[2]).unwrap();
    let read_ms = t.elapsed().as_millis();
    let t = Instant::now();
    let mut lines: Vec<u64> = vec![0];
    for (i, &b) in log.iter().enumerate() {
        if b == b'\n' {
            lines.push(i as u64 + 1);
        }
    }
    let index_ms = t.elapsed().as_millis();
    let t = Instant::now();
    let mut errors = 0;
    for w in 0..lines.len() - 1 {
        let line = &log[lines[w] as usize..lines[w + 1] as usize];
        if line.windows(5).any(|x| x == b"ERROR") {
            errors += 1;
        }
    }
    println!("rust  log ({} MB): read {} ms, index {} lines in {} ms, find {} error lines in {} ms", log.len() / 1048576, read_ms, lines.len() - 1, index_ms, errors, t.elapsed().as_millis());
}
