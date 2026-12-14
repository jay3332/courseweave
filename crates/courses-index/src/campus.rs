//! The indoor campus documents: `campus/indoor` (CMU Maps' walking graph through buildings and its named rooms) and
//! `campus/floor/<floor>` (one floor's plan). `scripts/build_campus_indoor.py` builds them ahead of time into
//! `<data>/campus/`, so here they are only read, checked to be JSON and filed as they are. The floor plans are CMU's
//! own, so the documents are for signed-in CMU users only and `data/campus/` is not committed
//! (docs/src/features/campus.md has the formats).

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde::de::IgnoredAny;
use tracing::warn;

/// A document's name and its JSON.
pub type Document = (String, Vec<u8>);

/// The documents under `<data>/campus`, by name, or `None` without `indoor.json`.
pub fn documents(data: &Path) -> Result<Option<Vec<Document>>> {
    let dir = data.join("campus");
    let indoor = dir.join("indoor.json");
    if !indoor.exists() {
        return Ok(None);
    }
    let mut out = vec![("campus/indoor".to_owned(), read(&indoor)?)];

    let floors = dir.join("floor");
    if floors.is_dir() {
        let mut paths: Vec<PathBuf> = std::fs::read_dir(&floors)
            .with_context(|| format!("listing {}", floors.display()))?
            .map(|entry| Ok(entry?.path()))
            .collect::<Result<Vec<_>>>()?
            .into_iter()
            .filter(|path| path.is_file() && path.extension().is_some_and(|e| e == "json"))
            .collect();
        // In name order, so the same files always give the same catalog.
        paths.sort();
        for path in paths {
            let Some(floor) = path
                .file_stem()
                .and_then(|s| s.to_str())
                .filter(|s| is_floor(s))
            else {
                warn!(file = %path.display(), "not a floor's name (letters, digits and dashes); skipped");
                continue;
            };
            out.push((format!("campus/floor/{floor}"), read(&path)?));
        }
    }
    Ok(Some(out))
}

/// A floor's file name without its extension, such as `GHC-4` or `CUC-LL`.
fn is_floor(stem: &str) -> bool {
    !stem.is_empty() && stem.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// A file's JSON without the whitespace around it. The value isn't looked into, only checked to be JSON.
fn read(path: &Path) -> Result<Vec<u8>> {
    let bytes = std::fs::read(path).with_context(|| format!("reading {}", path.display()))?;
    let json = bytes.trim_ascii();
    serde_json::from_slice::<IgnoredAny>(json)
        .with_context(|| format!("{} is not valid JSON", path.display()))?;
    Ok(json.to_vec())
}
