// Only built-in components are portable. Installed packs and imported skins stay local.
use super::*;
use serde_json::{json, Value};
use std::path::Path;
use tauri::{Emitter, Manager};

fn part(id: &str) -> bool {
    static ITEMS: std::sync::OnceLock<BTreeMap<String, String>> = std::sync::OnceLock::new();
    matches!(
        id,
        "fresh-ivory"
            | "baked-caramel"
            | "yellow-jagged-shell"
            | "baked-caramel-shell"
            | "official-omega"
            | "polka-dot-cap"
            | "round-sunglasses"
            | "cream-65"
            | "walnut-65"
            | "dark-geek"
    ) || ITEMS
        .get_or_init(|| {
            serde_json::from_str(include_str!("../../../src/workshop/rewards.json")).unwrap()
        })
        .contains_key(id)
}
pub(super) fn builtin(v: &Value) -> bool {
    let id = v["activePreset"]
        .as_str()
        .or_else(|| v["presetId"].as_str())
        .unwrap_or("");
    (matches!(
        id,
        "classic-fresh-taenggeu" | "baked-egg-official" | "custom" | "mixed"
    ) || part(id)
        || id.starts_with("custom-"))
        && v["slots"].as_object().is_some_and(|s| {
            s.values()
                .all(|v| v.is_null() || v.as_str().is_some_and(part))
        })
        && v["tints"]
            .as_object()
            .is_some_and(|t| t.keys().all(|k| part(k)))
}

pub(super) fn library(path: &Path) -> Result<Vec<Value>, String> {
    match fs::read(path.with_file_name("workshop-presets.json")) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e.to_string()),
    }
}
pub(super) fn save(app: &AppHandle, path: &Path, values: &[Value]) -> Result<(), String> {
    write_atomic(
        &path.with_file_name("workshop-presets.json"),
        &serde_json::to_vec(values).map_err(|e| e.to_string())?,
    )?;
    let _ = app.emit_to("workshop", "preset-library-changed", ());
    Ok(())
}
pub(super) fn lock(app: &AppHandle) -> State<'_, crate::workshop::user_data::WorkshopData> {
    app.state()
}
// Two devices may have already renamed opposite sides of the same conflict.
pub(super) fn same_recipe(mut a: Value, mut b: Value, id: &str) -> bool {
    let Some(left) = a["name"].as_str() else {
        return false;
    };
    let Some(right) = b["name"].as_str() else {
        return false;
    };
    let renamed = |name: &str, base: &str| {
        name.strip_prefix(&base.chars().take(34).collect::<String>())
            .and_then(|s| s.strip_prefix(" ("))
            .and_then(|s| s.strip_suffix(')'))
            .is_some_and(|n| n.parse::<u32>().is_ok())
    };
    if left != right && !renamed(left, right) && !renamed(right, left) {
        return false;
    }
    for item in [&mut a, &mut b] {
        if let Some(map) = item.as_object_mut() {
            map.remove(id);
            map.remove("name");
        }
    }
    a == b
}
pub(super) fn combine(mut local: Vec<Value>, remote: &[Value]) -> Vec<Value> {
    for item in remote.iter().filter(|s| builtin(s)) {
        if local
            .iter()
            .any(|v| same_recipe(v.clone(), item.clone(), "presetId"))
        {
            continue;
        }
        let mut v = item.clone();
        let Some(name) = item["name"].as_str() else {
            continue;
        };
        let mut n = 1;
        loop {
            let collision = local
                .iter()
                .find(|x| x["presetId"] == v["presetId"] || x["name"] == v["name"]);
            match collision {
                None => {
                    local.push(v);
                    break;
                }
                Some(x) if x == &v => break,
                Some(_) => {
                    n += 1;
                    v["name"] = json!(format!(
                        "{} ({n})",
                        name.chars().take(34).collect::<String>()
                    ));
                    v["presetId"] = json!(format!(
                        "custom-{}-{n}",
                        &digest_hex(&item.to_string())[..12]
                    ));
                }
            }
        }
    }
    local
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_builtin_mixes_and_stable_duplicate_names() {
        let mut a = json!({"presetId":"custom-1","name":"Cake","slots":{"keyboard":"walnut-65"},"tints":{}});
        let original = a.clone();
        a["slots"]["keyboard"] = json!("pingu-desk");
        let merged = combine(vec![original.clone()], &[a.clone()]);
        assert_eq!(merged.len(), 2);
        let other = combine(vec![a.clone()], &merged);
        assert_eq!(other.len(), 2);
        assert_eq!(combine(merged.clone(), &other), merged);
        assert_eq!(merged[1]["name"], "Cake (2)");
        assert_eq!(combine(merged.clone(), &[a.clone()]), merged);
        a["slots"]["keyboard"] = json!("user-private");
        assert!(!builtin(&a));
        a["presetId"] = json!("skin-1");
        a["slots"]["keyboard"] = json!("cream-65");
        assert!(!builtin(&a));
    }
}
