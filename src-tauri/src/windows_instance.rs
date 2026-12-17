// Serialize the check and downgrade. Only a verified UAC child can join the
// shared lifetime lock while its parent is still serving the desktop.
use std::{
    fs::{self, File, OpenOptions},
    io,
    path::Path,
};

fn acquire(root: &Path, handoff: bool) -> io::Result<File> {
    fs::create_dir_all(root)?;
    let open = |name: &str| {
        OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(root.join(name))
    };
    let gate = open("startup.lock")?;
    gate.try_lock()?;
    let lifetime = open("instance.lock")?;
    if !handoff {
        lifetime.try_lock()?;
        lifetime.unlock()?;
    }
    lifetime.try_lock_shared()?;
    Ok(lifetime)
}

#[cfg(windows)]
pub(crate) fn claim(root: &Path, handoff: bool) -> Result<(), String> {
    static INSTANCE: std::sync::OnceLock<File> = std::sync::OnceLock::new();
    for attempt in 0..=20 {
        match acquire(root, handoff) {
            Ok(file) => return INSTANCE.set(file).map_err(|_| "Already initialized".into()),
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                // Allow a restart launched just before the old process exits.
                if attempt == 20 {
                    std::process::exit(0);
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    unreachable!()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_handoff_can_overlap_and_keeps_lock_after_parent_exits() {
        let root = std::env::temp_dir().join(format!("tg-instance-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let parent = acquire(&root, false).unwrap();
        assert_eq!(
            acquire(&root, false).unwrap_err().kind(),
            io::ErrorKind::WouldBlock
        );
        let child = acquire(&root, true).unwrap();
        drop(parent);
        assert!(acquire(&root, false).is_err());
        drop(child);
        drop(acquire(&root, false).unwrap());
        fs::remove_dir_all(root).unwrap();
    }
}
