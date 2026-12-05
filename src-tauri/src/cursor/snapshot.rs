use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const LEGACY_ROLES: [(&str, &str); 5] = [
    ("Arrow", "arrow"),
    ("Hand", "hand"),
    ("Wait", "wait"),
    ("AppStarting", "appstarting"),
    ("IBeam", "text"),
];
pub(super) const EXTRA_ROLES: [(&str, &str); 12] = [
    ("Help", "help"),
    ("Cross", "cross"),
    ("NWPen", "nwpen"),
    ("No", "no"),
    ("SizeNS", "sizens"),
    ("SizeWE", "sizewe"),
    ("SizeNWSE", "sizenwse"),
    ("SizeNESW", "sizenesw"),
    ("SizeAll", "sizeall"),
    ("UpArrow", "uparrow"),
    ("Pin", "pin"),
    ("Person", "person"),
];

pub(super) fn managed_roles() -> impl Iterator<Item = (&'static str, &'static str)> {
    LEGACY_ROLES.into_iter().chain(EXTRA_ROLES)
}

#[derive(Serialize, Deserialize)]
pub(super) struct RegistryValue {
    pub kind: u32,
    pub bytes: Vec<u8>,
}

pub(super) type CursorSnapshot = BTreeMap<String, Option<RegistryValue>>;

pub(super) fn parse_snapshot(raw: &[u8]) -> Result<CursorSnapshot, String> {
    let snapshot: CursorSnapshot =
        serde_json::from_slice(raw).map_err(|error| format!("parse cursor backup: {error}"))?;
    let has_legacy_roles = LEGACY_ROLES
        .iter()
        .all(|(role, _)| snapshot.contains_key(*role));
    let extra_count = EXTRA_ROLES
        .iter()
        .filter(|(role, _)| snapshot.contains_key(*role))
        .count();
    if !has_legacy_roles || (extra_count != 0 && extra_count != EXTRA_ROLES.len()) {
        return Err("incomplete cursor backup".into());
    }
    Ok(snapshot)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_pre_upgrade_backup_with_missing_and_empty_values() {
        let raw = br#"{"Arrow":{"kind":1,"bytes":[65,0,0,0]},"Hand":null,"Wait":null,"AppStarting":null,"IBeam":{"kind":2,"bytes":[0,0]}}"#;
        let parsed = parse_snapshot(raw).unwrap();
        assert_eq!(parsed.len(), 5);
        assert_eq!(parsed["Arrow"].as_ref().unwrap().bytes, [65, 0, 0, 0]);
        assert_eq!(parsed["IBeam"].as_ref().unwrap().kind, 2);
        assert!(parsed["Hand"].is_none());
        assert!(!parsed.contains_key("Pin"));
    }

    #[test]
    fn accepts_complete_new_backup_but_rejects_partial_extra_roles() {
        let mut complete = CursorSnapshot::new();
        for (role, _) in managed_roles() {
            complete.insert(role.to_owned(), None);
        }
        let encode = |snapshot: &CursorSnapshot| serde_json::to_vec(snapshot).unwrap();
        assert_eq!(parse_snapshot(&encode(&complete)).unwrap().len(), 17);
        complete.remove("Person");
        assert!(parse_snapshot(&encode(&complete)).is_err());
    }
}
