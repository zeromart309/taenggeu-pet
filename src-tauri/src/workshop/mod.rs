use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use tauri::AppHandle;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

const MAX_ARCHIVE_BYTES: usize = 15 * 1024 * 1024;
const MAX_ENTRY_BYTES: u64 = 10 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkshopPartRef {
    pub part_id: String,
    pub slot: String,
    pub entry: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkshopPackManifest {
    pub schema_version: String,
    pub pack_id: String,
    pub name: String,
    #[serde(default)]
    pub author: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub parts: Vec<WorkshopPartRef>,
    #[serde(default)]
    pub presets: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledWorkshopPack {
    pub manifest: WorkshopPackManifest,
    pub root_dir: String,
}

pub fn packs_root(app: &AppHandle) -> PathBuf {
    crate::config::config_dir(app).join("workshop_packs")
}

fn sanitize_pack_id(raw: &str) -> Option<String> {
    let clean: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        .collect();
    if clean.len() < 3 || clean.starts_with('.') {
        None
    } else {
        Some(clean)
    }
}

fn is_safe_zip_rel(path: &Path) -> bool {
    if path.is_absolute() {
        return false;
    }
    !path.components().any(|c| {
        matches!(
            c,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    })
}

pub fn list_installed_packs(app: &AppHandle) -> Vec<InstalledWorkshopPack> {
    let root = packs_root(app);
    let Ok(entries) = fs::read_dir(&root) else {
        return Vec::new();
    };
    let mut packs = Vec::new();
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let manifest_path = dir.join("manifest.json");
        let Ok(raw) = fs::read_to_string(&manifest_path) else {
            continue;
        };
        if let Ok(manifest) = serde_json::from_str::<WorkshopPackManifest>(&raw) {
            packs.push(InstalledWorkshopPack {
                manifest,
                root_dir: dir.to_string_lossy().into_owned(),
            });
        }
    }
    packs
}

pub fn import_taengpack_bytes(
    app: &AppHandle,
    zip_bytes: &[u8],
) -> Result<InstalledWorkshopPack, String> {
    if zip_bytes.len() > MAX_ARCHIVE_BYTES {
        return Err("Archive exceeds 15 MB workshop pack limit".to_string());
    }
    let reader = Cursor::new(zip_bytes);
    let mut archive = ZipArchive::new(reader).map_err(|e| format!("Invalid .taengpack zip: {e}"))?;

    let mut manifest_raw: Option<String> = None;
    let mut total_unpacked: u64 = 0;

    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| format!("Zip entry read: {e}"))?;
        let Some(rel) = file.enclosed_name().map(|p| p.to_path_buf()) else {
            return Err(format!("Blocked unsafe path in archive: {}", file.name()));
        };
        if !is_safe_zip_rel(&rel) {
            return Err(format!("Blocked unsafe relative path: {}", rel.display()));
        }
        if file.size() > MAX_ENTRY_BYTES {
            return Err(format!("Entry too large: {}", rel.display()));
        }
        total_unpacked = total_unpacked.saturating_add(file.size());
        if total_unpacked > (MAX_ARCHIVE_BYTES as u64) * 2 {
            return Err("Uncompressed pack size exceeds safe budget".to_string());
        }
        if rel == Path::new("manifest.json") {
            let mut buf = String::new();
            file.read_to_string(&mut buf)
                .map_err(|e| format!("Invalid manifest.json UTF-8: {e}"))?;
            manifest_raw = Some(buf);
        }
    }

    let manifest_str = manifest_raw.ok_or_else(|| "Missing manifest.json at archive root".to_string())?;
    let manifest: WorkshopPackManifest =
        serde_json::from_str(&manifest_str).map_err(|e| format!("Invalid manifest.json: {e}"))?;
    if manifest.schema_version != "1.0.0" {
        return Err(format!("Unsupported schemaVersion: {}", manifest.schema_version));
    }
    let folder_id = sanitize_pack_id(&manifest.pack_id)
        .ok_or_else(|| "Invalid packId in manifest.json".to_string())?;

    let target_dir = packs_root(app).join(&folder_id);
    if target_dir.exists() {
        fs::remove_dir_all(&target_dir).map_err(|e| format!("Replace existing pack: {e}"))?;
    }
    fs::create_dir_all(&target_dir).map_err(|e| format!("Create pack dir: {e}"))?;

    let mut archive = ZipArchive::new(Cursor::new(zip_bytes)).map_err(|e| e.to_string())?;
    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(rel) = file.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let dest = target_dir.join(&rel);
        if file.is_dir() {
            fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
        } else {
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out = fs::File::create(&dest).map_err(|e| e.to_string())?;
            std::io::copy(&mut file, &mut out).map_err(|e| e.to_string())?;
        }
    }

    Ok(InstalledWorkshopPack {
        manifest,
        root_dir: target_dir.to_string_lossy().into_owned(),
    })
}

pub fn export_preset_taengpack(preset_json: &str, pack_id: &str, name: &str) -> Result<Vec<u8>, String> {
    let clean_id = sanitize_pack_id(pack_id).ok_or_else(|| "Invalid packId".to_string())?;
    let manifest = WorkshopPackManifest {
        schema_version: "1.0.0".to_string(),
        pack_id: clean_id,
        name: name.to_string(),
        author: "Taenggeu Workshop User".to_string(),
        version: "1.0.0".to_string(),
        description: "Exported from TaenggeuPet Workshop".to_string(),
        parts: Vec::new(),
        presets: vec!["presets/outfit.json".to_string()],
    };
    let manifest_str = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;

    let mut cursor = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut cursor);
        let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("manifest.json", opts).map_err(|e| e.to_string())?;
        zip.write_all(manifest_str.as_bytes()).map_err(|e| e.to_string())?;
        zip.start_file("presets/outfit.json", opts).map_err(|e| e.to_string())?;
        zip.write_all(preset_json.as_bytes()).map_err(|e| e.to_string())?;
        zip.finish().map_err(|e| e.to_string())?;
    }
    Ok(cursor.into_inner())
}
