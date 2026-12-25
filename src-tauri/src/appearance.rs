// A guest sees the starter outfit without overwriting a signed-out owner's saved look.
use crate::config::AppSettings;
use std::{collections::BTreeMap, sync::OnceLock};

pub fn rewards() -> &'static BTreeMap<String, String> {
    static CATALOG: OnceLock<BTreeMap<String, String>> = OnceLock::new();
    CATALOG.get_or_init(|| {
        serde_json::from_str(include_str!("../../src/workshop/rewards.json"))
            .expect("bundled reward catalog")
    })
}

pub fn project(s: &mut AppSettings, member: bool, owns: impl Fn(&str) -> bool) {
    let locked = |id: &String| rewards().contains_key(id) && !owns(id);
    let d = AppSettings::default();
    if !member
        || [&s.slots.body_finish, &s.slots.shell, &s.slots.face]
            .into_iter()
            .flatten()
            .any(locked)
    {
        s.active_preset = d.active_preset;
        s.body_variant = d.body_variant;
        s.slots.body_finish = d.slots.body_finish;
        s.slots.shell = d.slots.shell;
        s.slots.face = d.slots.face;
        s.tints.clear();
    }
    for slot in [&mut s.slots.headwear, &mut s.slots.eyewear] {
        if !member || slot.as_ref().is_some_and(locked) {
            *slot = None;
        }
    }
    if !member || s.slots.keyboard.as_ref().is_some_and(locked) {
        s.slots.keyboard = d.slots.keyboard;
    }
    if !member || s.mouse_theme.as_ref().is_some_and(locked) {
        s.mouse_theme = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn logout_and_cold_guest_do_not_destroy_member_outfit() {
        let mut saved = AppSettings::default();
        saved.active_preset = "baked-egg-official".into();
        saved.slots.body_finish = Some("baked-caramel".into());
        saved.slots.shell = Some("baked-caramel-shell".into());
        saved.slots.headwear = Some("polka-dot-cap".into());
        saved.slots.eyewear = Some("winter-glasses".into());
        saved.slots.keyboard = Some("walnut-65".into());
        saved.mouse_theme = Some("pingu-desk".into());
        let mut guest = saved.clone();
        project(&mut guest, false, |_| true);
        assert_eq!(guest, AppSettings::default());
        let mut member = saved.clone();
        project(&mut member, true, |_| false);
        assert_eq!(member.slots.headwear, saved.slots.headwear);
        assert_eq!(member.active_preset, saved.active_preset);
        assert!(member.slots.eyewear.is_none() && member.mouse_theme.is_none());
        let mut restored = saved.clone();
        project(&mut restored, true, |_| true);
        assert_eq!(restored, saved);
    }
}
