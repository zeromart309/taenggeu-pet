use super::read_manifest;
use std::fs::{self, Metadata, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

pub(super) fn is_regular_entry(metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return false;
        }
    }
    metadata.is_dir() || metadata.is_file()
}

pub(super) fn checked_directory(path: &Path) -> Result<PathBuf, String> {
    let metadata = fs::symlink_metadata(path)
        .map_err(|e| format!("Inspect workshop directory {}: {e}", path.display()))?;
    if !metadata.is_dir() || !is_regular_entry(&metadata) {
        return Err(format!("Expected a real directory: {}", path.display()));
    }
    fs::canonicalize(path)
        .map_err(|e| format!("Resolve workshop directory {}: {e}", path.display()))
}

pub fn validate_skin_directory(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() || path.to_str().is_none() {
        return Err("Skin directory must be an absolute Unicode path".into());
    }
    let path = checked_directory(path)?;
    if path.to_str().is_none() {
        return Err("Resolved skin directory must be a Unicode path".into());
    }
    fs::read_dir(&path).map_err(|e| format!("Read skin directory: {e}"))?;
    TemporaryDirectory::create(&path)?.remove()?;
    Ok(path)
}

// A default store may not exist before the first import. Resolve its nearest existing
// ancestor to detect overlaps through aliases without creating the default directory.
fn resolve_store(path: &Path) -> Result<PathBuf, String> {
    match fs::symlink_metadata(path) {
        Ok(_) => checked_directory(path),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let parent = path.parent().ok_or("Workshop directory has no parent")?;
            let name = path.file_name().ok_or("Workshop directory has no name")?;
            Ok(resolve_store(parent)?.join(name))
        }
        Err(e) => Err(format!(
            "Inspect workshop directory {}: {e}",
            path.display()
        )),
    }
}

fn same_directory(left: &Path, right: &Path) -> bool {
    if left == right {
        return true;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if let (Ok(left), Ok(right)) = (fs::metadata(left), fs::metadata(right)) {
            return left.dev() == right.dev() && left.ino() == right.ino();
        }
    }
    #[cfg(windows)]
    {
        return left
            .to_string_lossy()
            .eq_ignore_ascii_case(&right.to_string_lossy());
    }
    #[cfg(not(windows))]
    false
}

pub fn validate_directory_switch(source: &Path, destination: &Path) -> Result<(), String> {
    let source = resolve_store(source)?;
    let destination = resolve_store(destination)?;
    validate_resolved_switch(&source, &destination)
}

fn validate_resolved_switch(source: &Path, destination: &Path) -> Result<(), String> {
    if !same_directory(source, destination)
        && (source
            .ancestors()
            .any(|path| same_directory(path, destination))
            || destination
                .ancestors()
                .any(|path| same_directory(path, source)))
    {
        return Err("Workshop directories must not contain one another".into());
    }
    Ok(())
}

pub fn copy_installed_packs<T>(
    source: &Path,
    destination: &Path,
    commit: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let source = resolve_store(source)?;
    let destination = checked_directory(destination)?;
    validate_resolved_switch(&source, &destination)?;
    if same_directory(&source, &destination) {
        return commit();
    }
    let entries = match fs::read_dir(&source) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return commit(),
        Err(e) => return Err(format!("Read source workshop directory: {e}")),
    };

    let mut created = Vec::new();
    let result = (|| {
        for entry in entries {
            let entry = entry.map_err(|e| format!("Read workshop directory entry: {e}"))?;
            let source_pack = entry.path();
            if read_manifest(&source_pack).is_none() {
                continue;
            }
            let target = destination.join(entry.file_name());
            copy_tree(&source_pack, &target, &mut created)
                .map_err(|e| format!("Copy workshop pack {}: {e}", target.display()))?;
        }
        commit()
    })();

    match result {
        Ok(value) => Ok(value),
        Err(mut error) => {
            // Remove only entries this transaction created, in reverse creation order.
            for (path, is_directory) in created.into_iter().rev() {
                let removed = if is_directory {
                    fs::remove_dir(&path)
                } else {
                    fs::remove_file(&path)
                };
                if let Err(rollback) = removed {
                    if rollback.kind() != io::ErrorKind::NotFound {
                        error.push_str(&format!("; roll back {}: {rollback}", path.display()));
                    }
                }
            }
            Err(error)
        }
    }
}

fn copy_tree(
    source: &Path,
    destination: &Path,
    created: &mut Vec<(PathBuf, bool)>,
) -> io::Result<()> {
    let metadata = fs::symlink_metadata(source)?;
    if !is_regular_entry(&metadata) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "pack contains a link or special file",
        ));
    }
    if metadata.is_dir() {
        // create_dir fails for every existing entry, including empty dirs and dangling links.
        fs::create_dir(destination)?;
        created.push((destination.to_path_buf(), true));
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            copy_tree(&entry.path(), &destination.join(entry.file_name()), created)?;
        }
    } else {
        let mut input = fs::File::open(source)?;
        let mut output = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(destination)?;
        created.push((destination.to_path_buf(), false));
        io::copy(&mut input, &mut output)?;
    }
    Ok(())
}

pub(super) struct TemporaryDirectory(Option<PathBuf>);

impl TemporaryDirectory {
    pub(super) fn create(parent: &Path) -> Result<Self, String> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        loop {
            let number = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = parent.join(format!(".taenggeu-{}-{number}", std::process::id()));
            match fs::create_dir(&path) {
                Ok(()) => return Ok(Self(Some(path))),
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(format!("Create temporary workshop directory: {e}")),
            }
        }
    }

    pub(super) fn path(&self) -> &Path {
        self.0.as_deref().expect("temporary directory is active")
    }

    pub(super) fn keep(mut self) -> PathBuf {
        self.0.take().expect("temporary directory is active")
    }

    fn remove(self) -> Result<(), String> {
        fs::remove_dir(self.keep()).map_err(|e| format!("Remove temporary workshop directory: {e}"))
    }
}

impl Drop for TemporaryDirectory {
    fn drop(&mut self) {
        if let Some(path) = &self.0 {
            let _ = fs::remove_dir_all(path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workshop::read_relative_asset;

    fn pack(root: &Path, name: &str) -> PathBuf {
        let pack = root.join(name);
        fs::create_dir_all(pack.join("assets")).unwrap();
        fs::write(
            pack.join("manifest.json"),
            format!(r#"{{"schemaVersion":"1.0.0","packId":"{name}","name":"Example","version":"1.0.0"}}"#),
        )
        .unwrap();
        fs::write(pack.join("assets/model.glb"), b"example").unwrap();
        pack
    }

    #[test]
    fn copies_installed_packs_and_leaves_source_and_unrelated_entries() {
        let temp = TemporaryDirectory::create(&std::env::temp_dir()).unwrap();
        let source = temp.path().join("source");
        let destination = temp.path().join("destination");
        let installed = pack(&source, "sample.pack");
        fs::create_dir(source.join("unrelated")).unwrap();
        fs::create_dir(&destination).unwrap();
        fs::write(destination.join("notes"), b"keep").unwrap();

        assert_eq!(
            copy_installed_packs(&source, &destination, || Ok(4)).unwrap(),
            4
        );
        assert_eq!(
            fs::read(destination.join("sample.pack/assets/model.glb")).unwrap(),
            b"example"
        );
        assert!(installed.is_dir());
        assert!(!destination.join("unrelated").exists());
        assert_eq!(fs::read(destination.join("notes")).unwrap(), b"keep");
    }

    #[test]
    fn rolls_back_on_persistence_error_and_never_replaces_collisions() {
        let temp = TemporaryDirectory::create(&std::env::temp_dir()).unwrap();
        let source = temp.path().join("source");
        let destination = temp.path().join("destination");
        let installed = pack(&source, "sample.pack");
        fs::create_dir(&destination).unwrap();
        assert_eq!(
            copy_installed_packs(&source, &destination, || Err::<(), _>(
                "persist failed".into()
            ))
            .unwrap_err(),
            "persist failed"
        );
        assert!(installed.exists());
        assert_eq!(fs::read_dir(&destination).unwrap().count(), 0);

        let collision = destination.join("sample.pack");
        fs::create_dir(&collision).unwrap();
        assert!(
            copy_installed_packs::<()>(&source, &destination, || panic!("must not save")).is_err()
        );
        assert!(collision.is_dir());
        assert!(!collision.join("manifest.json").exists());
    }

    #[test]
    fn validates_folders_and_rejects_overlaps_even_for_an_uncreated_store() {
        let temp = TemporaryDirectory::create(&std::env::temp_dir()).unwrap();
        let source = temp.path().join("source");
        let destination = temp.path().join("destination");
        fs::create_dir(&destination).unwrap();
        let checked = validate_skin_directory(&destination).unwrap();
        assert_eq!(checked, fs::canonicalize(&destination).unwrap());
        assert_eq!(fs::read_dir(&destination).unwrap().count(), 0);
        assert!(validate_skin_directory(Path::new("relative")).is_err());
        assert!(validate_skin_directory(&source).is_err());
        assert!(validate_directory_switch(&destination.join("missing"), &destination).is_err());
        assert!(validate_directory_switch(&source, &destination).is_ok());
        assert!(copy_installed_packs(&source, &destination, || Ok(())).is_ok());
        assert!(copy_installed_packs(&destination, &destination, || Ok(())).is_ok());
        let regular_file = temp.path().join("file");
        fs::write(&regular_file, b"file").unwrap();
        assert!(validate_skin_directory(&regular_file).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn blocks_links_in_pack_assets_and_rolls_back_linked_pack_content() {
        use std::os::unix::fs::symlink;
        let temp = TemporaryDirectory::create(&std::env::temp_dir()).unwrap();
        let source = temp.path().join("source");
        let destination = temp.path().join("destination");
        let installed = pack(&source, "sample.pack");
        fs::create_dir(&destination).unwrap();
        symlink(&source, temp.path().join("alias")).unwrap();
        assert!(validate_skin_directory(&temp.path().join("alias")).is_err());
        symlink(&destination, installed.join("assets/linked")).unwrap();
        assert!(read_relative_asset(&installed, Path::new("assets/linked/private")).is_err());
        assert!(read_relative_asset(&installed, Path::new("../private")).is_err());
        assert!(read_relative_asset(&installed, Path::new("assets/model.glb:secret")).is_err());
        assert_eq!(
            read_relative_asset(&installed, Path::new("assets/model.glb")).unwrap(),
            b"example"
        );
        assert!(
            copy_installed_packs::<()>(&source, &destination, || panic!("must not save")).is_err()
        );
        assert_eq!(fs::read_dir(&destination).unwrap().count(), 0);
        assert!(installed.join("assets/linked").is_symlink());
    }
}
