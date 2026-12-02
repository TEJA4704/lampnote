//! Comics packed with 7-Zip (.cb7): the pictures in the archive, for the page's comic view.
//!
//! The archive is decoded once when it is opened (7-Zip packs most comics "solid": one picture
//! can only be reached by decoding all before it, so reading them one by one would decode the
//! start again for every page) and its pictures are kept in memory until it is closed. Only
//! reading: nothing is ever written, and nothing is unpacked to disk.

use std::collections::HashMap;
use std::io::Read;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{LazyLock, Mutex};

use napi::bindgen_prelude::*;
use napi_derive::napi;
use sevenz_rust2::{ArchiveReader, Password};

/// A comic larger than this when unpacked is not a comic (or is a trap: a "zip bomb").
const MAX_UNPACKED: u64 = 2 * 1024 * 1024 * 1024;
const PICTURE: [&str; 9] = [".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp", ".svg", ".jxl", ".avif"];

static OPEN: LazyLock<Mutex<HashMap<u32, HashMap<String, Vec<u8>>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static NEXT: AtomicU32 = AtomicU32::new(1);

fn err(m: impl std::fmt::Display) -> Error {
    Error::from_reason(m.to_string())
}

#[napi(object)]
pub struct SevenEntry {
    pub name: String,
    pub size: f64,
}

#[napi(object)]
pub struct SevenOpened {
    pub id: u32,
    pub entries: Vec<SevenEntry>,
}

/// Open a .cb7: decode its pictures (only pictures, and no more than 2 GB of them).
#[napi]
pub fn seven_open(path: String) -> Result<SevenOpened> {
    let mut reader = ArchiveReader::open(&path, Password::empty()).map_err(|e| err(format!("This 7-Zip file could not be read: {e}")))?;
    let total: u64 = reader.archive().files.iter().filter(|f| !f.is_directory()).map(|f| f.size()).sum();
    if total > MAX_UNPACKED {
        return Err(err("This archive would be larger than 2 GB unpacked, which no comic is. Lampnote does not open it."));
    }
    let mut files: HashMap<String, Vec<u8>> = HashMap::new();
    let mut used: u64 = 0;
    reader
        .for_each_entries(|entry, data| {
            let name = entry.name().replace('\\', "/");
            let lower = name.to_lowercase();
            if entry.is_directory() || !PICTURE.iter().any(|e| lower.ends_with(e)) {
                // Read past it (the reader needs the bytes consumed in a solid block).
                std::io::copy(data, &mut std::io::sink())?;
                return Ok(true);
            }
            let mut buf = Vec::with_capacity(entry.size().min(256 * 1024 * 1024) as usize);
            data.take(MAX_UNPACKED - used).read_to_end(&mut buf)?;
            used += buf.len() as u64;
            files.insert(name.trim_start_matches(['/', '.']).to_string(), buf);
            Ok(used < MAX_UNPACKED)
        })
        .map_err(|e| err(format!("This 7-Zip file could not be read: {e}")))?;
    let entries = files.iter().map(|(n, b)| SevenEntry { name: n.clone(), size: b.len() as f64 }).collect();
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    OPEN.lock().unwrap().insert(id, files);
    Ok(SevenOpened { id, entries })
}

/// One picture of an opened .cb7.
#[napi]
pub fn seven_read(id: u32, name: String) -> Result<Buffer> {
    let open = OPEN.lock().unwrap();
    let files = open.get(&id).ok_or_else(|| err("This comic is not open."))?;
    let data = files.get(&name).ok_or_else(|| err("No such picture in this comic."))?;
    Ok(Buffer::from(data.clone()))
}

#[napi]
pub fn seven_close(id: u32) {
    OPEN.lock().unwrap().remove(&id);
}
