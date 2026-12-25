// Device-independent settings that are not held by AppSettings. System keys
// carry intent only. No cloud value is ever passed to a system setter here.
use super::*;
use serde_json::{json, Value};
use tauri::Manager;

pub(super) fn system(key: &str) -> bool {
    matches!(
        key,
        "autostart"
            | "cursorEnabled"
            | "clickThrough"
            | "musicHeadphones"
            | "audioBeat"
    )
}

pub(super) fn allowed(key: &str, value: &Value) -> bool {
    match key {
        _ if system(key) => value.is_boolean(),
        "albumNotice" | "waterEnabled" | "stretchEnabled" | "eyesEnabled" => value.is_boolean(),
        "customMinutes" | "waterMinutes" | "stretchMinutes" | "eyesMinutes" => {
            value.as_u64().is_some_and(|n| (1..=240).contains(&n))
        }
        "renderMode" | "renderActive" | "renderIdle" | "renderSleep" | "renderDpr" | "renderAa"
        | "renderShadows" | "renderParticles" | "renderMouse" | "renderBattery"
        | "renderRemote" => value.as_str().is_some_and(|s| {
            s.len() <= 12 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '.')
        }),
        "windowAnchor" => value.as_array().is_some_and(|a| {
            a.len() == 2 && a.iter().all(|v| v.as_u64().is_some_and(|n| n <= 10000))
        }),
        _ => false,
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Preferences {
    #[serde(deserialize_with = "current_preferences")]
    pub values: BTreeMap<String, Value>,
    #[serde(deserialize_with = "current_preferences")]
    pub modified: BTreeMap<String, i64>,
    pub initialized: bool,
    // Preserve source intent across fitting and pixel rounding. Local only.
    pub fitted: Option<(i32, i32, f64)>,
    pub requested_scale: Option<f64>,
}

impl Preferences {
    pub fn update(&mut self, values: BTreeMap<String, Value>, seed: bool) -> Result<(), String> {
        if seed && self.initialized {
            return Ok(());
        }
        for (k, v) in values {
            if !allowed(&k, &v) || k == "windowAnchor" {
                return Err("Invalid preference".into());
            }
            if self.values.get(&k) == Some(&v) || (seed && self.values.contains_key(&k)) {
                continue;
            }
            if !seed {
                self.modified
                    .insert(k.clone(), chrono::Utc::now().timestamp_millis());
            }
            self.values.insert(k, v);
        }
        self.initialized |= seed;
        Ok(())
    }
    pub fn apply(&mut self, changes: &BTreeMap<String, Value>) {
        for (k, v) in changes {
            if allowed(k, v) {
                self.values.insert(k.clone(), v.clone());
                self.modified.remove(k);
            } else if v.is_null() {
                self.values.remove(k);
            }
        }
    }
}

// Physical work area of the destination screen. Never send a display name,
// desktop coordinates or source screen dimensions.
#[derive(Clone, Copy)]
pub(super) struct Screen {
    x: i32,
    y: i32,
    w: f64,
    h: f64,
    dpi: f64,
}
pub(super) fn screen(app: &AppHandle) -> Option<Screen> {
    let win = app.get_webview_window("main")?;
    let mon = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten())?;
    let area = mon.work_area();
    let (p, size) = if area.size.width > 0 && area.size.height > 0 {
        (area.position, area.size)
    } else {
        (*mon.position(), *mon.size())
    };
    Some(Screen {
        x: p.x,
        y: p.y,
        w: size.width.into(),
        h: size.height.into(),
        dpi: mon.scale_factor(),
    })
}
impl Screen {
    fn travel(self, s: &AppSettings) -> (f64, f64) {
        let (w, h) = crate::platform::window_dimensions(&s.keyboard_layout, s.scale);
        (
            (self.w - (w * self.dpi).round()).max(0.),
            (self.h - (h * self.dpi).round()).max(0.),
        )
    }
    pub fn capture(
        self,
        s: &AppSettings,
        prefs: &Preferences,
        values: &mut BTreeMap<String, Value>,
    ) {
        if let Some((x, y, scale)) = prefs.fitted {
            if scale == s.scale {
                if let Some(request) = prefs.requested_scale {
                    values.insert("scale".into(), json!(request));
                }
                if s.x == Some(x) && s.y == Some(y) && prefs.values.contains_key("windowAnchor") {
                    return;
                }
            }
        }
        if let (Some(x), Some(y)) = (s.x, s.y) {
            let (dx, dy) = self.travel(s);
            let ratio = |offset: f64, travel: f64| {
                ((offset / travel.max(1.)).clamp(0., 1.) * 10000.).round() as u32
            };
            values.insert(
                "windowAnchor".into(),
                json!([
                    ratio(x as f64 - self.x as f64, dx),
                    ratio(y as f64 - self.y as f64, dy)
                ]),
            );
        }
    }
    pub fn fit(self, s: &mut AppSettings, prefs: &mut Preferences, anchor: Option<&Value>) {
        let (w, h) = crate::platform::window_dimensions(&s.keyboard_layout, 1.);
        let limit = (self.w / self.dpi / w).min(self.h / self.dpi / h);
        let requested = s.scale;
        s.scale = crate::config::clamp_scale(requested.min((limit * 100.).floor() / 100.));
        let (dx, dy) = self.travel(s);
        let axis = |start: i32, travel: f64, local: Option<i32>, index: usize| {
            let d = anchor
                .and_then(|a| a[index].as_u64())
                .map(|n| n as f64 * travel / 10000.)
                .unwrap_or_else(|| local.map_or(travel, |v| v as f64 - start as f64));
            start.saturating_add(d.clamp(0., travel).round() as i32)
        };
        let x = axis(self.x, dx, s.x, 0);
        let y = axis(self.y, dy, s.y, 1);
        s.x = Some(x);
        s.y = Some(y);
        prefs.fitted = Some((x, y, s.scale));
        prefs.requested_scale = Some(requested);
        if let Some(a) = anchor {
            prefs.values.insert("windowAnchor".into(), a.clone());
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fit_scaled_screen_preserves_intent_and_negative_origins() {
        let source = Screen {
            x: -2000,
            y: 40,
            w: 2000.,
            h: 1200.,
            dpi: 1.,
        };
        let mut s = AppSettings {
            scale: 1.5,
            x: Some(-630),
            y: Some(580),
            ..Default::default()
        };
        s.keyboard_layout = "65".into();
        let mut prefs = Preferences::default();
        let mut fields = BTreeMap::new();
        source.capture(&s, &prefs, &mut fields);
        assert_eq!(fields["windowAnchor"], json!([10000, 10000]));
        let dest = Screen {
            x: -1024,
            y: -40,
            w: 1024.,
            h: 800.,
            dpi: 2.,
        };
        dest.fit(&mut s, &mut prefs, fields.get("windowAnchor"));
        assert_eq!(s.scale, 0.9);
        assert_eq!((s.x, s.y), (Some(-756), Some(-32)));
        dest.capture(&s, &prefs, &mut fields);
        assert_eq!(fields["scale"], 1.5);
        s.x = Some(-2000);
        dest.capture(&s, &prefs, &mut fields);
        assert_eq!(fields["windowAnchor"][0], 0);
    }
    #[test]
    fn preference_whitelist_is_not_an_authorization_channel() {
        for k in [
            "globalInputEnabled",
            "privacyPasswordGuard",
            "telemetryEnabled",
            "usageEnabled",
            "refreshToken",
            "displayId",
            "apps",
            "skinDirectory",
            "x",
            "y",
        ] {
            assert!(!allowed(k, &json!(true)))
        }
        let mut p = Preferences::default();
        p.update(BTreeMap::from([("autostart".into(), json!(true))]), true)
            .unwrap();
        p.update(BTreeMap::from([("autostart".into(), json!(false))]), true)
            .unwrap();
        assert_eq!(p.values["autostart"], true);
        assert!(!allowed("windowAnchor", &json!([10001, 5])));
    }
}
