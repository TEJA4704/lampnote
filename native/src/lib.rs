//! Lampnote's large-file core.
//!
//! Very large text files (a 12 GB CSV, a log of millions of lines) are never loaded. This core
//! finds where every row starts, once, using every processor core, and keeps only that list.
//! Rows are then read from the disk as they come on screen. Filtering, sorting and statistics
//! read the file in parallel. Edits are kept by the page and written by copying the file through
//! with only the edited rows changed, into a temporary file that then takes the file's place, so
//! the file on disk is never half written.
//!
//! The file is never mapped into memory and is opened only while it is being read, so other
//! programs can still write, replace or delete it while Lampnote shows it.

mod scan;
mod seven;

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, RwLock};
use std::time::UNIX_EPOCH;

use memchr::memmem;
use napi::bindgen_prelude::*;
use napi_derive::napi;
use rayon::prelude::*;
use scan::{Dialect, St, cell_value, scan_table, split_row, trim_eol};

/// Bytes read at a time when indexing, filtering and sorting.
const CHUNK: u64 = 16 * 1024 * 1024;
/// A row is read at most this far for showing it; longer rows are cut and marked.
const ROW_SHOW_CAP: usize = 4 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    /// Rows of cells (CSV, TSV and relatives).
    Table,
    /// Lines (logs, plain text, JSON lines).
    Lines,
}

#[derive(Default)]
struct Job {
    name: String,
    running: bool,
    progress: f64,
    error: Option<String>,
    /// For a finished statistics job.
    stats: Option<Stats>,
    /// For a finished save.
    saved: Option<(f64, f64)>,
}

struct Large {
    path: PathBuf,
    kind: Kind,
    dialect: Dialect,
    header: bool,
    /// Length of the byte-order mark at the start (0 or 3).
    bom: u64,
    /// The bytes are not UTF-8: each byte is one character (Latin-1), so nothing is lost.
    latin1: bool,
    /// The line break most rows end with.
    eol: Vec<u8>,
    size: AtomicU64,
    mtime: Mutex<f64>,
    starts: RwLock<Vec<u64>>,
    indexed: AtomicU64,
    done: AtomicBool,
    error: Mutex<Option<String>>,
    /// The scanner's state at the end of what has been indexed (to go on when a file grows).
    end_state: Mutex<St>,
    cancel: AtomicBool,
    job: Mutex<Job>,
    job_cancel: Arc<AtomicBool>,
    view: RwLock<Option<Arc<Vec<u32>>>>,
    /// Bumped whenever the rows are counted again.
    generation: AtomicU32,
    /// The last bytes of the file as indexed: a file that only grew still has them where they were.
    tail: Mutex<Vec<u8>>,
}

static HANDLES: LazyLock<Mutex<HashMap<u32, Arc<Large>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static NEXT: AtomicU32 = AtomicU32::new(1);

fn err(msg: impl Into<String>) -> Error {
    Error::from_reason(msg.into())
}

fn io_err(e: io::Error) -> Error {
    let code = match e.kind() {
        io::ErrorKind::PermissionDenied => "EPERM",
        io::ErrorKind::NotFound => "ENOENT",
        _ => match e.raw_os_error() {
            Some(32) | Some(33) => "EBUSY",
            _ => "EIO",
        },
    };
    err(format!("{code}: {e}"))
}

fn handle(id: u32) -> Result<Arc<Large>> {
    HANDLES.lock().unwrap().get(&id).cloned().ok_or_else(|| err("This large file is no longer open."))
}

fn mtime_ms(path: &Path) -> f64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// Read up to `buf.len()` bytes at `at`; fewer only at the end of the file.
fn read_at(f: &File, buf: &mut [u8], at: u64) -> io::Result<usize> {
    let mut done = 0;
    while done < buf.len() {
        #[cfg(windows)]
        let n = std::os::windows::fs::FileExt::seek_read(f, &mut buf[done..], at + done as u64)?;
        #[cfg(unix)]
        let n = std::os::unix::fs::FileExt::read_at(f, &mut buf[done..], at + done as u64)?;
        if n == 0 {
            break;
        }
        done += n;
    }
    Ok(done)
}

fn read_range(f: &File, from: u64, to: u64) -> io::Result<Vec<u8>> {
    let mut buf = vec![0u8; (to.saturating_sub(from)) as usize];
    let n = read_at(f, &mut buf, from)?;
    buf.truncate(n);
    Ok(buf)
}

fn decode(bytes: &[u8], latin1: bool) -> (String, bool) {
    if latin1 {
        return (bytes.iter().map(|&b| b as char).collect(), false);
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => (s.to_owned(), false),
        Err(e) => {
            // A row cut in the middle of a character is not damaged: only the cut is.
            if e.error_len().is_none() && e.valid_up_to() + 4 > bytes.len() {
                (String::from_utf8_lossy(&bytes[..e.valid_up_to()]).into_owned(), false)
            } else {
                (String::from_utf8_lossy(bytes).into_owned(), true)
            }
        }
    }
}

fn encode(text: &str, latin1: bool) -> Result<Vec<u8>> {
    if !latin1 {
        return Ok(text.as_bytes().to_vec());
    }
    text.chars()
        .map(|c| if (c as u32) <= 0xff { Ok(c as u8) } else { Err(err("This file uses an old one-byte encoding that cannot store some of these characters.")) })
        .collect()
}

fn truncate_chars(s: String, max: usize) -> (String, bool) {
    if max == 0 || s.len() <= max {
        return (s, false);
    }
    match s.char_indices().nth(max) {
        Some((i, _)) => (s[..i].to_owned(), true),
        None => (s, false),
    }
}

// ---------------------------------------------------------------- opening and indexing

#[napi(object)]
pub struct OpenOptions {
    /// "table" or "lines".
    pub kind: String,
    /// For tables: the separator, one character.
    pub delimiter: Option<String>,
    /// For tables: "\"" when quotes are doubled, "\\" when they follow a backslash.
    pub escape: Option<String>,
    pub header: Option<bool>,
}

/// Start showing a very large file. Returns at once; rows become readable while it is indexed.
#[napi]
pub fn large_open(path: String, opts: OpenOptions) -> Result<u32> {
    let p = PathBuf::from(&path);
    let meta = fs::metadata(&p).map_err(io_err)?;
    let f = File::open(&p).map_err(io_err)?;
    let mut head = vec![0u8; (meta.len().min(4 * 1024 * 1024)) as usize];
    let n = read_at(&f, &mut head, 0).map_err(io_err)?;
    head.truncate(n);
    if head.starts_with(&[0xff, 0xfe]) || head.starts_with(&[0xfe, 0xff]) {
        return Err(err("Very large UTF-16 files cannot be opened yet."));
    }
    let bom = if head.starts_with(&[0xef, 0xbb, 0xbf]) { 3 } else { 0 };
    // Not UTF-8: each byte is shown as one character, so saving puts back exactly what was there.
    let sample = &head[bom as usize..];
    let latin1 = match std::str::from_utf8(sample) {
        Ok(_) => false,
        Err(e) => e.error_len().is_some(),
    };
    let crlf = memmem::find_iter(sample, b"\r\n").take(1000).count();
    let lf = memchr::memchr_iter(b'\n', sample).take(1000).count();
    let eol = if crlf > 0 && crlf * 2 >= lf { b"\r\n".to_vec() } else { b"\n".to_vec() };
    let kind = if opts.kind == "table" { Kind::Table } else { Kind::Lines };
    let delim = opts.delimiter.as_deref().and_then(|s| s.bytes().next()).unwrap_or(b',');
    let large = Arc::new(Large {
        path: p,
        kind,
        dialect: Dialect { delim, backslash: opts.escape.as_deref() == Some("\\") },
        header: opts.header.unwrap_or(kind == Kind::Table),
        bom,
        latin1,
        eol,
        size: AtomicU64::new(meta.len()),
        mtime: Mutex::new(mtime_ms(Path::new(&path))),
        starts: RwLock::new(Vec::new()),
        indexed: AtomicU64::new(0),
        done: AtomicBool::new(false),
        error: Mutex::new(None),
        end_state: Mutex::new(St::FieldStart),
        cancel: AtomicBool::new(false),
        job: Mutex::new(Job::default()),
        job_cancel: Arc::new(AtomicBool::new(false)),
        view: RwLock::new(None),
        generation: AtomicU32::new(1),
        tail: Mutex::new(Vec::new()),
    });
    drop(f);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    HANDLES.lock().unwrap().insert(id, large.clone());
    std::thread::spawn(move || {
        let size = large.size.load(Ordering::Relaxed);
        if let Err(e) = index_from(&large, 0, size, St::FieldStart) {
            *large.error.lock().unwrap() = Some(e.to_string());
        }
        large.done.store(true, Ordering::Release);
    });
    Ok(id)
}

/// Index rows from byte `from` (0, or where a grown file's old end was) to `to`.
///
/// Tables cannot simply be cut into pieces: whether a line break ends a row depends on whether a
/// quote is open, and that depends on everything before it. So each piece is read once and
/// scanned twice at the same time, once supposing no quote is open where it starts and once
/// supposing one is. When the pieces are joined in order, the end of each piece says which of
/// the two scans of the next piece was right. In the rare case neither was (the piece starts
/// right after a backslash or a quote), that piece is scanned again from memory.
fn index_from(l: &Large, from: u64, to: u64, start_state: St) -> io::Result<()> {
    let f = File::open(&l.path)?;
    let threads = rayon::current_num_threads().max(2) as u64;
    let wave = CHUNK * threads * 2;
    let mut state = start_state;
    if from == 0 {
        l.starts.write().unwrap().push(0);
    }
    let mut at = if from == 0 { l.bom } else { from };
    while at < to {
        if l.cancel.load(Ordering::Relaxed) {
            return Ok(());
        }
        let wave_end = (at + wave).min(to);
        let pieces: Vec<(u64, u64)> = {
            let mut v = Vec::new();
            let mut s = at;
            while s < wave_end {
                let e = (s + CHUNK).min(wave_end);
                v.push((s, e));
                s = e;
            }
            v
        };
        let kind = l.kind;
        let d = l.dialect;
        // Read and scan the pieces of this wave on all cores.
        let scanned: Vec<io::Result<(Vec<u8>, Vec<u64>, St, Vec<u64>, St)>> = pieces
            .par_iter()
            .map(|&(s, e)| {
                let buf = read_range(&f, s, e)?;
                if kind == Kind::Lines {
                    let rows: Vec<u64> = memchr::memchr_iter(b'\n', &buf).map(|p| s + p as u64 + 1).collect();
                    return Ok((Vec::new(), rows, St::Unquoted, Vec::new(), St::Unquoted));
                }
                let mut out_rows = Vec::new();
                let end_out = scan_table(&buf, s, St::Unquoted, d, &mut out_rows);
                let mut in_rows = Vec::new();
                let end_in = scan_table(&buf, s, St::Quoted, d, &mut in_rows);
                Ok((buf, out_rows, end_out, in_rows, end_in))
            })
            .collect();
        // Join them in order.
        let mut fresh: Vec<u64> = Vec::new();
        for (k, r) in scanned.into_iter().enumerate() {
            let (buf, out_rows, end_out, in_rows, end_in) = r?;
            if kind == Kind::Lines {
                fresh.extend(out_rows);
                continue;
            }
            let first = buf.first().copied();
            let (rows, end) = match state {
                St::Unquoted => (out_rows, end_out),
                St::FieldStart if first != Some(b'"') => (out_rows, end_out),
                St::Quoted => (in_rows, end_in),
                exact => {
                    let mut again = Vec::new();
                    let end = scan_table(&buf, pieces[k].0, exact, d, &mut again);
                    (again, end)
                }
            };
            fresh.extend(rows);
            state = end;
        }
        {
            let mut starts = l.starts.write().unwrap();
            starts.extend(fresh);
            // A line break at the very end of the file does not start another row.
            while starts.len() > 1 && *starts.last().unwrap() >= to && to == l.size.load(Ordering::Relaxed) {
                starts.pop();
            }
        }
        l.indexed.store(wave_end, Ordering::Release);
        at = wave_end;
    }
    *l.end_state.lock().unwrap() = state;
    let tail_from = to.saturating_sub(4096);
    *l.tail.lock().unwrap() = read_range(&f, tail_from, to)?;
    Ok(())
}

#[napi(object)]
pub struct LargeInfo {
    pub size: f64,
    pub mtime: f64,
    pub rows: f64,
    pub indexed: f64,
    pub done: bool,
    pub error: Option<String>,
    pub latin1: bool,
    pub bom: bool,
    pub crlf: bool,
    pub header: bool,
    pub generation: u32,
    /// Rows in the filtered or sorted view, when there is one.
    pub view_rows: Option<f64>,
}

/// Rows whose end is known. While the file is still being read, the last row found so far may
/// go on past what has been read: it is not counted (nor shown) until the next one is found.
fn known_rows(l: &Large, starts: &[u64]) -> usize {
    if l.done.load(Ordering::Acquire) { starts.len() } else { starts.len().saturating_sub(1) }
}

#[napi]
pub fn large_info(id: u32) -> Result<LargeInfo> {
    let l = handle(id)?;
    // "done" first: once it is true, every row start is in place.
    let done = l.done.load(Ordering::Acquire);
    let n = l.starts.read().unwrap().len();
    let rows = if done { n } else { n.saturating_sub(1) } as f64;
    let view_rows = l.view.read().unwrap().as_ref().map(|v| v.len() as f64);
    Ok(LargeInfo {
        size: l.size.load(Ordering::Relaxed) as f64,
        mtime: *l.mtime.lock().unwrap(),
        rows,
        indexed: l.indexed.load(Ordering::Acquire) as f64,
        done,
        error: l.error.lock().unwrap().clone(),
        latin1: l.latin1,
        bom: l.bom > 0,
        crlf: l.eol == b"\r\n",
        header: l.header,
        generation: l.generation.load(Ordering::Relaxed),
        view_rows,
    })
}

// ---------------------------------------------------------------- reading rows

#[napi(object)]
pub struct LargeRow {
    /// The row's number in the file (0 is the first row, the header when there is one).
    pub row: f64,
    /// Lines: the line. Tables: not set.
    pub text: Option<String>,
    /// Tables: the cells' values, each cut to the length asked for.
    pub cells: Option<Vec<String>>,
    /// Tables: which cells were cut.
    pub cut: Option<Vec<bool>>,
    /// The row was longer than can be shown and was cut.
    pub row_cut: bool,
    /// The row's bytes are not valid text: it is shown, but cannot be edited.
    pub damaged: bool,
    /// Its full length in bytes, line break excluded.
    pub bytes: f64,
}

/// Where row `r` starts and ends (line break included) in the file.
fn row_span(starts: &[u64], size: u64, r: usize) -> (u64, u64) {
    let from = starts[r];
    let to = if r + 1 < starts.len() { starts[r + 1] } else { size };
    (from, to)
}

fn read_row(l: &Large, f: &File, starts: &[u64], r: usize, cap: usize) -> io::Result<(Vec<u8>, bool, u64)> {
    let size = l.size.load(Ordering::Relaxed);
    let (mut from, to) = row_span(starts, size, r);
    if r == 0 {
        from = from.max(l.bom);
    }
    let full = to.saturating_sub(from);
    let want = full.min(cap as u64);
    let mut bytes = read_range(f, from, from + want)?;
    let cut = want < full;
    if !cut {
        let content = trim_eol(&bytes).len();
        bytes.truncate(content);
    }
    let length = if cut { full } else { bytes.len() as u64 };
    Ok((bytes, cut, length))
}

fn make_row(l: &Large, r: usize, bytes: &[u8], row_cut: bool, length: u64, max_cell: usize) -> LargeRow {
    if l.kind == Kind::Lines {
        let (text, damaged) = decode(bytes, l.latin1);
        let (text, _) = truncate_chars(text, max_cell);
        return LargeRow { row: r as f64, text: Some(text), cells: None, cut: None, row_cut, damaged, bytes: length as f64 };
    }
    let mut cells = Vec::new();
    let mut cut = Vec::new();
    let mut damaged = false;
    for (a, b, q) in split_row(bytes, l.dialect) {
        let (v, bad) = decode(&cell_value(&bytes[a..b], q, l.dialect), l.latin1);
        damaged |= bad;
        let (v, c) = truncate_chars(v, max_cell);
        cells.push(v);
        cut.push(c);
    }
    LargeRow { row: r as f64, text: None, cells: Some(cells), cut: Some(cut), row_cut, damaged, bytes: length as f64 }
}

/// Rows `from` to `from + count` of the file (or of the filtered or sorted view, `in_view`).
#[napi]
pub fn large_rows(id: u32, from: f64, count: u32, max_cell: u32, in_view: bool) -> Result<Vec<LargeRow>> {
    let l = handle(id)?;
    let starts = l.starts.read().unwrap();
    let view = if in_view { l.view.read().unwrap().clone() } else { None };
    let total = view.as_ref().map(|v| v.len()).unwrap_or_else(|| known_rows(&l, &starts));
    let first = from.max(0.0) as usize;
    let last = (first + count as usize).min(total);
    if first >= last {
        return Ok(Vec::new());
    }
    let f = File::open(&l.path).map_err(io_err)?;
    let mut out = Vec::with_capacity(last - first);
    for i in first..last {
        let r = view.as_ref().map(|v| v[i] as usize).unwrap_or(i);
        if r >= starts.len() {
            break;
        }
        let (bytes, cut, length) = read_row(&l, &f, &starts, r, ROW_SHOW_CAP).map_err(io_err)?;
        out.push(make_row(&l, r, &bytes, cut, length, max_cell as usize));
    }
    Ok(out)
}

/// One whole row as it is written in the file, without its line break (for editing it).
#[napi]
pub fn large_row_raw(id: u32, row: f64) -> Result<String> {
    let l = handle(id)?;
    let starts = l.starts.read().unwrap();
    let r = row as usize;
    if r >= known_rows(&l, &starts) {
        return Err(err("That row is not there (or not read yet)."));
    }
    let f = File::open(&l.path).map_err(io_err)?;
    let (bytes, cut, _) = read_row(&l, &f, &starts, r, 64 * 1024 * 1024).map_err(io_err)?;
    if cut {
        return Err(err("This row is longer than 64 MB and cannot be edited here."));
    }
    let (text, damaged) = decode(&bytes, l.latin1);
    if damaged {
        return Err(err("This row holds bytes that are not text, so it is not edited here (it would be damaged)."));
    }
    Ok(text)
}

/// The whole value of one cell (cells are shown cut to a length; this is the full text).
#[napi]
pub fn large_cell(id: u32, row: f64, col: u32) -> Result<String> {
    let l = handle(id)?;
    let starts = l.starts.read().unwrap();
    let r = row as usize;
    if r >= known_rows(&l, &starts) {
        return Err(err("That row is not there (or not read yet)."));
    }
    let f = File::open(&l.path).map_err(io_err)?;
    let (bytes, _, _) = read_row(&l, &f, &starts, r, 256 * 1024 * 1024).map_err(io_err)?;
    if l.kind == Kind::Lines {
        return Ok(decode(&bytes, l.latin1).0);
    }
    let cells = split_row(&bytes, l.dialect);
    let (a, b, q) = cells.get(col as usize).copied().ok_or_else(|| err("That cell is not there."))?;
    Ok(decode(&cell_value(&bytes[a..b], q, l.dialect), l.latin1).0)
}

// ---------------------------------------------------------------- jobs: filter, sort, statistics, save

#[napi(object)]
pub struct JobInfo {
    pub name: String,
    pub running: bool,
    pub progress: f64,
    pub error: Option<String>,
    pub view_rows: Option<f64>,
    pub stats: Option<Stats>,
    pub saved_mtime: Option<f64>,
    pub saved_size: Option<f64>,
}

#[napi]
pub fn large_job(id: u32) -> Result<JobInfo> {
    let l = handle(id)?;
    let j = l.job.lock().unwrap();
    let view_rows = l.view.read().unwrap().as_ref().map(|v| v.len() as f64);
    Ok(JobInfo {
        name: j.name.clone(),
        running: j.running,
        progress: j.progress,
        error: j.error.clone(),
        view_rows,
        stats: j.stats.clone(),
        saved_mtime: j.saved.map(|s| s.0),
        saved_size: j.saved.map(|s| s.1),
    })
}

#[napi]
pub fn large_cancel_job(id: u32) -> Result<()> {
    handle(id)?.job_cancel.store(true, Ordering::Relaxed);
    Ok(())
}

fn start_job(l: &Arc<Large>, name: &str, work: impl FnOnce(&Arc<Large>) -> Result<()> + Send + 'static) -> Result<()> {
    {
        let mut j = l.job.lock().unwrap();
        if j.running {
            return Err(err("Lampnote is still busy with this file. Wait a moment, or stop what it is doing."));
        }
        if !l.done.load(Ordering::Acquire) {
            return Err(err("The file is still being read. This works once it has been read to the end."));
        }
        *j = Job { name: name.to_owned(), running: true, ..Default::default() };
    }
    l.job_cancel.store(false, Ordering::Relaxed);
    let l2 = l.clone();
    std::thread::spawn(move || {
        let result = work(&l2);
        let mut j = l2.job.lock().unwrap();
        j.running = false;
        j.progress = 1.0;
        if let Err(e) = result {
            j.error = Some(e.reason.clone());
        }
    });
    Ok(())
}

fn set_progress(l: &Large, p: f64) {
    l.job.lock().unwrap().progress = p;
}

/// A gap this wide between two rows to visit is not read: the rows on each side go in different
/// pieces. (A filter's or a sort's rows can be few and far apart in a file of many gigabytes.)
const GAP: u64 = 256 * 1024;

/// Rows grouped into pieces of about CHUNK bytes, so a piece can be read at once.
fn row_groups(starts: &[u64], size: u64, rows: &[u32]) -> Vec<(usize, usize)> {
    // `rows` is the list of row numbers to visit, in file order; groups are ranges of it.
    let mut out = Vec::new();
    let mut i = 0;
    while i < rows.len() {
        let first = rows[i] as usize;
        let (_, mut prev_end) = row_span(starts, size, first);
        let mut j = i + 1;
        while j < rows.len() {
            let (start, end) = row_span(starts, size, rows[j] as usize);
            if end - starts[first] > CHUNK || start.saturating_sub(prev_end) > GAP {
                break;
            }
            prev_end = end;
            j += 1;
        }
        out.push((i, j));
        i = j;
    }
    out
}

/// The rows to work on: the current view's rows, in file order, or every row (header left out).
fn rows_to_visit(l: &Large, starts: &[u64]) -> Vec<u32> {
    if let Some(v) = l.view.read().unwrap().as_ref() {
        let mut v: Vec<u32> = v.as_ref().clone();
        v.par_sort_unstable();
        return v;
    }
    let skip = if l.header && l.kind == Kind::Table { 1 } else { 0 };
    (skip as u32..known_rows(l, starts) as u32).collect()
}

/// Apply `visit` to every row in `rows`, reading the file in parallel pieces. `visit` gets the
/// row number and its content (line break excluded) and returns something to keep.
fn for_rows<T: Send>(l: &Large, starts: &[u64], rows: &[u32], visit: impl Fn(u32, &[u8]) -> Option<T> + Sync) -> Result<Vec<T>> {
    let size = l.size.load(Ordering::Relaxed);
    let groups = row_groups(starts, size, rows);
    let total = groups.len().max(1) as f64;
    let done = AtomicU64::new(0);
    let f = File::open(&l.path).map_err(io_err)?;
    let parts: Vec<Result<Vec<T>>> = groups
        .par_iter()
        .map(|&(i, j)| {
            if l.job_cancel.load(Ordering::Relaxed) {
                return Err(err("Stopped."));
            }
            let first = rows[i] as usize;
            let last = rows[j - 1] as usize;
            let (from, _) = row_span(starts, size, first);
            let (_, to) = row_span(starts, size, last);
            let buf = read_range(&f, from, to).map_err(io_err)?;
            let mut out = Vec::new();
            for &r in &rows[i..j] {
                let (a, b) = row_span(starts, size, r as usize);
                let mut a = (a - from) as usize;
                if r == 0 {
                    a = a.max((l.bom - from.min(l.bom)) as usize);
                }
                let b = ((b - from) as usize).min(buf.len());
                if let Some(t) = visit(r, trim_eol(&buf[a.min(b)..b])) {
                    out.push(t);
                }
            }
            let n = done.fetch_add(1, Ordering::Relaxed) + 1;
            if n % 4 == 0 {
                set_progress(l, n as f64 / total);
            }
            Ok(out)
        })
        .collect();
    let mut all = Vec::new();
    for p in parts {
        all.extend(p?);
    }
    Ok(all)
}

fn ascii_lower(b: &[u8]) -> Vec<u8> {
    b.to_ascii_lowercase()
}

/// Show only rows holding `query` (anywhere, or in column `column`). Case is ignored for the
/// letters A to Z unless `case_sensitive`. The result becomes the view.
#[napi]
pub fn large_filter(id: u32, query: String, column: i32, case_sensitive: bool) -> Result<()> {
    let l = handle(id)?;
    // A new filter starts from all rows.
    *l.view.write().unwrap() = None;
    start_job(&l, "filter", move |l| {
        let starts = l.starts.read().unwrap();
        let rows = rows_to_visit(l, &starts);
        let needle = encode(&query, l.latin1)?;
        let needle = if case_sensitive { needle } else { ascii_lower(&needle) };
        let finder = memmem::Finder::new(&needle);
        let d = l.dialect;
        let kind = l.kind;
        let found = for_rows(l, &starts, &rows, |r, bytes| {
            let hay = if case_sensitive { std::borrow::Cow::Borrowed(bytes) } else { std::borrow::Cow::Owned(ascii_lower(bytes)) };
            finder.find(&hay)?;
            if column < 0 || kind == Kind::Lines {
                return Some(r);
            }
            let cells = split_row(&hay, d);
            let (a, b, q) = *cells.get(column as usize)?;
            let v = cell_value(&hay[a..b], q, d);
            finder.find(&v).map(|_| r)
        })?;
        *l.view.write().unwrap() = Some(Arc::new(found));
        Ok(())
    })
}

enum Key {
    Num(f64),
    Text(Vec<u8>),
}

fn number_of(v: &[u8]) -> Option<f64> {
    let s = std::str::from_utf8(v).ok()?.trim();
    if s.is_empty() {
        return None;
    }
    let cleaned: String = s.chars().filter(|c| *c != ',' && *c != '_').collect();
    cleaned.trim_end_matches('%').parse::<f64>().ok()
}

/// Order the view (or all rows) by column `column`: as numbers or as text, rising or falling.
/// Only the view changes; the file keeps its order.
#[napi]
pub fn large_sort(id: u32, column: u32, numeric: bool, descending: bool) -> Result<()> {
    let l = handle(id)?;
    start_job(&l, "sort", move |l| {
        let starts = l.starts.read().unwrap();
        let rows = rows_to_visit(l, &starts);
        let d = l.dialect;
        let kind = l.kind;
        let mut keyed = for_rows(l, &starts, &rows, |r, bytes| {
            let value: Vec<u8> = if kind == Kind::Lines {
                bytes.to_vec()
            } else {
                let cells = split_row(bytes, d);
                match cells.get(column as usize) {
                    Some(&(a, b, q)) => cell_value(&bytes[a..b], q, d),
                    None => Vec::new(),
                }
            };
            let key = if numeric {
                Key::Num(number_of(&value).unwrap_or(f64::NAN))
            } else {
                let mut t = ascii_lower(&value);
                t.truncate(64);
                Key::Text(t)
            };
            Some((key, r))
        })?;
        set_progress(l, 0.95);
        keyed.par_sort_by(|(a, ra), (b, rb)| {
            let o = match (a, b) {
                // Empty and non-numbers go last, whichever way the order runs.
                (Key::Num(x), Key::Num(y)) => match (x.is_nan(), y.is_nan()) {
                    (true, true) => std::cmp::Ordering::Equal,
                    (true, false) => return std::cmp::Ordering::Greater,
                    (false, true) => return std::cmp::Ordering::Less,
                    _ => x.partial_cmp(y).unwrap(),
                },
                (Key::Text(x), Key::Text(y)) => match (x.is_empty(), y.is_empty()) {
                    (true, false) => return std::cmp::Ordering::Greater,
                    (false, true) => return std::cmp::Ordering::Less,
                    _ => x.cmp(y),
                },
                _ => std::cmp::Ordering::Equal,
            };
            let o = if descending { o.reverse() } else { o };
            o.then(ra.cmp(rb))
        });
        *l.view.write().unwrap() = Some(Arc::new(keyed.into_iter().map(|(_, r)| r).collect()));
        Ok(())
    })
}

#[napi]
pub fn large_clear_view(id: u32) -> Result<()> {
    *handle(id)?.view.write().unwrap() = None;
    Ok(())
}

#[napi(object)]
#[derive(Clone)]
pub struct Stats {
    pub column: u32,
    pub rows: f64,
    pub empty: f64,
    pub numbers: f64,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub sum: Option<f64>,
    pub shortest: f64,
    pub longest: f64,
}

/// Count, empties, numbers, smallest, largest and sum of one column, over the view or all rows.
#[napi]
pub fn large_stats(id: u32, column: u32) -> Result<()> {
    let l = handle(id)?;
    start_job(&l, "stats", move |l| {
        let starts = l.starts.read().unwrap();
        let rows = rows_to_visit(l, &starts);
        let d = l.dialect;
        let values = for_rows(l, &starts, &rows, |_, bytes| {
            let cells = split_row(bytes, d);
            let v = match cells.get(column as usize) {
                Some(&(a, b, q)) => cell_value(&bytes[a..b], q, d),
                None => Vec::new(),
            };
            let len = std::str::from_utf8(&v).map(|s| s.chars().count()).unwrap_or(v.len());
            Some((number_of(&v), v.iter().all(|c| c.is_ascii_whitespace()), len))
        })?;
        let mut s = Stats { column, rows: values.len() as f64, empty: 0.0, numbers: 0.0, min: None, max: None, sum: None, shortest: f64::MAX, longest: 0.0 };
        for (n, empty, len) in values {
            if empty {
                s.empty += 1.0;
                continue;
            }
            s.shortest = s.shortest.min(len as f64);
            s.longest = s.longest.max(len as f64);
            if let Some(x) = n {
                s.numbers += 1.0;
                s.min = Some(s.min.map_or(x, |m| m.min(x)));
                s.max = Some(s.max.map_or(x, |m| m.max(x)));
                s.sum = Some(s.sum.unwrap_or(0.0) + x);
            }
        }
        if s.shortest == f64::MAX {
            s.shortest = 0.0;
        }
        l.job.lock().unwrap().stats = Some(s);
        Ok(())
    })
}

#[napi(object)]
pub struct Edit {
    /// The row in the file as it is on disk now.
    pub row: f64,
    /// "replace", "delete" or "insert" (a new row after `row`; -1 puts it before the first row).
    pub op: String,
    /// The row's new text, as it is to be written, without a line break.
    pub text: Option<String>,
}

/// Write the edits into the file: a copy of the file is written beside it with only the edited
/// rows changed, then takes its place. `if_mtime`: refuse when another program has written the
/// file since (the page then says so instead of overwriting their change).
#[napi]
pub fn large_save(id: u32, edits: Vec<Edit>, if_mtime: f64) -> Result<()> {
    let l = handle(id)?;
    start_job(&l, "save", move |l| {
        let mut list: Vec<(u64, u8, Vec<u8>, usize)> = Vec::with_capacity(edits.len());
        for (k, e) in edits.iter().enumerate() {
            let op = match e.op.as_str() {
                "replace" => 0u8,
                "delete" => 1,
                "insert" => 2,
                _ => return Err(err("Unknown kind of edit.")),
            };
            let text = encode(e.text.as_deref().unwrap_or(""), l.latin1)?;
            // Rows before the first one are numbered as "after row -1": shifted by one to keep them first.
            let row = if e.row < 0.0 { 0 } else { e.row as u64 + 1 };
            list.push((row, op, text, k));
        }
        // In file order; for one row: its own change first, then the rows inserted after it, in the order given.
        list.sort_by(|a, b| a.0.cmp(&b.0).then((a.1 == 2).cmp(&(b.1 == 2))).then(a.3.cmp(&b.3)));
        let old_starts = l.starts.read().unwrap().clone();
        let size = l.size.load(Ordering::Relaxed);
        let path = l.path.clone();
        let dir = path.parent().ok_or_else(|| err("ENOENT: no folder"))?.to_path_buf();
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let tmp = dir.join(format!(".{name}.{:08x}.lampnote-tmp", std::process::id() ^ (size as u32)));
        let result = (|| -> Result<(f64, f64, Vec<u64>)> {
            if fs::metadata(&path).map(|m| m.permissions().readonly()).unwrap_or(false) {
                return Err(err("EPERM: the file is read-only"));
            }
            let src = File::open(&path).map_err(io_err)?;
            let mut out = BufWriter::with_capacity(8 * 1024 * 1024, File::create(&tmp).map_err(io_err)?);
            let mut new_starts: Vec<u64> = Vec::with_capacity(old_starts.len() + 16);
            let mut written: u64 = 0;
            let mut cursor: u64 = 0; // next byte of the old file not yet copied
            let copy_to = |out: &mut BufWriter<File>, to: u64, cursor: &mut u64, written: &mut u64| -> Result<()> {
                let mut buf = vec![0u8; (CHUNK as usize).min((to - *cursor) as usize + 1)];
                while *cursor < to {
                    if l.job_cancel.load(Ordering::Relaxed) {
                        return Err(err("Stopped."));
                    }
                    let want = ((to - *cursor) as usize).min(buf.len());
                    let n = read_at(&src, &mut buf[..want], *cursor).map_err(io_err)?;
                    if n == 0 {
                        break;
                    }
                    out.write_all(&buf[..n]).map_err(io_err)?;
                    *cursor += n as u64;
                    *written += n as u64;
                    set_progress(l, (*cursor as f64 / size.max(1) as f64) * 0.95);
                }
                Ok(())
            };
            // Unchanged rows keep their bytes and get their new start; edited rows are written anew.
            let bom = l.bom;
            let shift_rows = |new_starts: &mut Vec<u64>, from_row: usize, to_row: usize, delta: i64| {
                for r in from_row..to_row {
                    // The first row's start counts the byte-order mark; once it is not first any more, its text starts after it.
                    let old = if r == 0 && !new_starts.is_empty() { old_starts[r].max(bom) } else { old_starts[r] };
                    new_starts.push((old as i64 + delta) as u64);
                }
            };
            let mut next_row = 0usize; // first old row whose start is not yet in new_starts
            let mut delta: i64 = 0;
            let mut i = 0;
            while i < list.len() {
                let key = list[i].0; // 0 = before the first row, r + 1 = at row r
                // Rows up to the edited one, unchanged.
                let row = if key == 0 { None } else { Some((key - 1) as usize) };
                if let Some(r) = row {
                    if r >= old_starts.len() {
                        return Err(err("An edit points at a row that is not in the file any more."));
                    }
                    shift_rows(&mut new_starts, next_row, r, delta);
                    next_row = r;
                }
                let mut ops: Vec<&(u64, u8, Vec<u8>, usize)> = Vec::new();
                while i < list.len() && list[i].0 == key {
                    ops.push(&list[i]);
                    i += 1;
                }
                let own = ops.iter().find(|o| o.1 != 2);
                let inserts: Vec<_> = ops.iter().filter(|o| o.1 == 2).collect();
                let mut ends_with_eol = true;
                if let Some(r) = row {
                    let (from, to) = row_span(&old_starts, size, r);
                    copy_to(&mut out, from.max(if r == 0 { l.bom } else { 0 }), &mut cursor, &mut written)?;
                    let old_row = read_range(&src, from, to).map_err(io_err)?;
                    let content = trim_eol(&old_row).len();
                    let term = &old_row[content..];
                    ends_with_eol = !term.is_empty();
                    match own.map(|o| o.1) {
                        Some(0) => {
                            new_starts.push(if r == 0 { 0 } else { written });
                            out.write_all(&own.unwrap().2).map_err(io_err)?;
                            out.write_all(term).map_err(io_err)?;
                            let new_len = own.unwrap().2.len() + term.len() + if r == 0 { l.bom as usize } else { 0 };
                            written += (own.unwrap().2.len() + term.len()) as u64;
                            delta += new_len as i64 - (to - from) as i64;
                        }
                        Some(1) => {
                            delta -= (to - from) as i64;
                            if r == 0 && l.bom > 0 {
                                delta += l.bom as i64;
                            }
                        }
                        _ => {
                            let old = if r == 0 && !new_starts.is_empty() { old_starts[r].max(l.bom) } else { old_starts[r] };
                            new_starts.push((old as i64 + delta) as u64);
                            out.write_all(&old_row[if r == 0 { l.bom as usize } else { 0 }..]).map_err(io_err)?;
                            written += (old_row.len() - if r == 0 { l.bom as usize } else { 0 }) as u64;
                        }
                    }
                    cursor = to;
                    next_row = r + 1;
                } else if l.bom > 0 && cursor == 0 {
                    out.write_all(&[0xef, 0xbb, 0xbf]).map_err(io_err)?;
                    written += 3;
                    cursor = 3;
                }
                for ins in inserts {
                    if !ends_with_eol {
                        out.write_all(&l.eol).map_err(io_err)?;
                        written += l.eol.len() as u64;
                    }
                    new_starts.push(if written == l.bom && new_starts.is_empty() { 0 } else { written });
                    out.write_all(&ins.2).map_err(io_err)?;
                    out.write_all(&l.eol).map_err(io_err)?;
                    written += (ins.2.len() + l.eol.len()) as u64;
                    delta += (ins.2.len() + l.eol.len()) as i64;
                    ends_with_eol = true;
                }
            }
            shift_rows(&mut new_starts, next_row, old_starts.len(), delta);
            copy_to(&mut out, size, &mut cursor, &mut written)?;
            let file = out.into_inner().map_err(|e| io_err(e.into_error()))?;
            // A file that ended without a line break still ends without one. A row added after
            // its last row, or its last row removed, leaves a line break at the very end
            // otherwise: one byte nobody asked for, and adding a row and removing it again would
            // not give the file back as it was. (Not when the last row is an empty one: its line
            // break is all there is of it.)
            let had_final_break = size == 0 || read_range(&src, size - 1, size).map(|b| b == b"\n").unwrap_or(true);
            if !had_final_break && written >= 2 {
                let back = File::open(&tmp).map_err(io_err)?;
                let end = read_range(&back, written.saturating_sub(4), written).map_err(io_err)?;
                drop(back);
                let cut: u64 = if end.ends_with(b"\r\n") { 2 } else if end.ends_with(b"\n") { 1 } else { 0 };
                let before = &end[..end.len() - cut as usize];
                if cut > 0 && !before.is_empty() && !before.ends_with(b"\n") {
                    file.set_len(written - cut).map_err(io_err)?;
                    written -= cut;
                }
            }
            file.sync_all().map_err(io_err)?;
            drop(file);
            drop(src);
            // Last check, just before the swap: nobody else has written the file meanwhile.
            if if_mtime > 0.0 && (mtime_ms(&path) - if_mtime).abs() > 1.0 {
                return Err(err("ECHANGED: the file changed on disk"));
            }
            fs::rename(&tmp, &path).map_err(io_err)?;
            Ok((mtime_ms(&path), written as f64, new_starts))
        })();
        match result {
            Ok((mtime, new_size, new_starts)) => {
                *l.starts.write().unwrap() = new_starts;
                l.size.store(new_size as u64, Ordering::Relaxed);
                l.indexed.store(new_size as u64, Ordering::Release);
                *l.mtime.lock().unwrap() = mtime;
                *l.view.write().unwrap() = None;
                l.generation.fetch_add(1, Ordering::Relaxed);
                l.job.lock().unwrap().saved = Some((mtime, new_size));
                if let Ok(f) = File::open(&l.path) {
                    let n = new_size as u64;
                    if let Ok(tail) = read_range(&f, n.saturating_sub(4096), n) {
                        *l.tail.lock().unwrap() = tail;
                    }
                }
                Ok(())
            }
            Err(e) => {
                let _ = fs::remove_file(&tmp);
                Err(e)
            }
        }
    })
}

/// Has the file changed on disk? "same", "grown" (more was written at its end: the new rows are
/// being added now), "changed" (it was rewritten: the page must open it again) or "gone".
#[napi]
pub fn large_refresh(id: u32) -> Result<String> {
    let l = handle(id)?;
    let meta = match fs::metadata(&l.path) {
        Ok(m) => m,
        Err(_) => return Ok("gone".into()),
    };
    let mtime = mtime_ms(&l.path);
    let old_size = l.size.load(Ordering::Relaxed);
    if meta.len() == old_size && (mtime - *l.mtime.lock().unwrap()).abs() <= 1.0 {
        return Ok("same".into());
    }
    if meta.len() > old_size && l.done.load(Ordering::Acquire) && !l.job.lock().unwrap().running {
        // Grown: was it only added to? Its last known bytes must still be the same.
        let known = l.tail.lock().unwrap().clone();
        let f = File::open(&l.path).map_err(io_err)?;
        let now = read_range(&f, old_size - known.len() as u64, old_size).map_err(io_err)?;
        drop(f);
        let state = *l.end_state.lock().unwrap();
        // Only grew: the old end is unchanged, and it ended between two rows.
        let between_rows = known.last() == Some(&b'\n') && (l.kind == Kind::Lines || state == St::FieldStart);
        if now == known && between_rows {
            let new_size = meta.len();
            l.size.store(new_size, Ordering::Relaxed);
            *l.mtime.lock().unwrap() = mtime;
            l.done.store(false, Ordering::Release);
            let l2 = l.clone();
            std::thread::spawn(move || {
                {
                    let mut starts = l2.starts.write().unwrap();
                    // The old end was a line break: the next row starts there.
                    if starts.last().copied() != Some(old_size) {
                        starts.push(old_size);
                    }
                }
                if let Err(e) = index_from(&l2, old_size, new_size, state) {
                    *l2.error.lock().unwrap() = Some(e.to_string());
                }
                l2.done.store(true, Ordering::Release);
            });
            return Ok("grown".into());
        }
    }
    Ok("changed".into())
}

#[napi]
pub fn large_close(id: u32) -> Result<()> {
    if let Some(l) = HANDLES.lock().unwrap().remove(&id) {
        l.cancel.store(true, Ordering::Relaxed);
        l.job_cancel.store(true, Ordering::Relaxed);
    }
    Ok(())
}

/// The first bytes of a file, decoded, for working out its kind and how its table is written.
#[napi]
pub fn large_head(path: String, bytes: u32) -> Result<String> {
    let f = File::open(&path).map_err(io_err)?;
    let mut buf = vec![0u8; bytes as usize];
    let n = read_at(&f, &mut buf, 0).map_err(io_err)?;
    buf.truncate(n);
    let start = if buf.starts_with(&[0xef, 0xbb, 0xbf]) { 3 } else { 0 };
    let (s, _) = decode(&buf[start..], std::str::from_utf8(&buf[start..]).map(|_| false).unwrap_or_else(|e| e.error_len().is_some()));
    Ok(s)
}

/// Which version of the large-file core this is (for the About box and the checks).
#[napi]
pub fn large_version() -> String {
    format!("{} (rayon threads: {})", env!("CARGO_PKG_VERSION"), rayon::current_num_threads())
}

#[allow(dead_code)]
fn _unused(_: &mut dyn Write) {}
