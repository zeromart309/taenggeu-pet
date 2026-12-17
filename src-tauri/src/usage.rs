use crate::achievements::{self, Measure};
use chrono::{Duration, Local, NaiveDate};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::PathBuf,
    sync::Mutex,
    time::{Duration as StdDuration, Instant, SystemTime},
};
use tauri::{AppHandle, Manager, State};

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct Totals {
    seconds: u64,
    key_presses: u64,
    mouse_clicks: u64,
    focus_sessions: u64,
    album_ms: [u64; 3],
}

impl Totals {
    fn is_empty(self) -> bool {
        self.seconds == 0
            && self.key_presses == 0
            && self.mouse_clicks == 0
            && self.focus_sessions == 0
            && self.album_ms == [0; 3]
    }

    fn add(&mut self, other: Self) {
        self.focus_sessions = self.focus_sessions.saturating_add(other.focus_sessions);
        for (total, delta) in self.album_ms.iter_mut().zip(other.album_ms) {
            *total = total.saturating_add(delta);
        }
        self.seconds = self.seconds.saturating_add(other.seconds);
        self.key_presses = self.key_presses.saturating_add(other.key_presses);
        self.mouse_clicks = self.mouse_clicks.saturating_add(other.mouse_clicks);
    }
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
struct History {
    enabled: bool,
    days: BTreeMap<NaiveDate, Totals>,
    unlocked: BTreeMap<String, NaiveDate>,
    collection: BTreeMap<String, i64>,
}

struct Recorder {
    history: History,
    last_tick: Instant,
    last_wall: SystemTime,
    dirty: bool,
}

pub struct Usage {
    file: PathBuf,
    recorder: Mutex<Recorder>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageSummary {
    enabled: bool,
    input_available: bool,
    today: Totals,
    last_seven_days: Totals,
    all_time: Totals,
    daily: Vec<DailyUsage>,
    collection: BTreeMap<String, i64>,
    achievements: Vec<achievements::Progress>,
}

#[derive(Serialize)]
struct DailyUsage {
    date: NaiveDate,
    #[serde(flatten)]
    totals: Totals,
}

fn metric(measure: Measure, active_days: u64, totals: Totals) -> u64 {
    match measure {
        Measure::ActiveDays => active_days,
        Measure::Seconds => totals.seconds,
        Measure::KeyPresses => totals.key_presses,
        Measure::MouseClicks => totals.mouse_clicks,
        Measure::Focus => totals.focus_sessions,
        Measure::Album(i) => totals.album_ms[i],
    }
}

fn record_achievements(recorder: &mut Recorder) {
    let history = &mut recorder.history;
    if achievements::all_recorded(&history.unlocked) {
        return;
    }
    let mut totals = Totals::default();
    let mut active_days = 0;
    let mut expected = None;
    for (date, day) in &history.days {
        if day.is_empty() {
            continue;
        }
        active_days = if expected == Some(*date) {
            active_days + 1
        } else {
            1
        };
        expected = date.succ_opt();
        totals.add(*day);
        recorder.dirty |= achievements::record(&mut history.unlocked, *date, |measure| {
            metric(measure, active_days, totals)
        });
        if achievements::all_recorded(&history.unlocked) {
            break;
        }
    }
}

// Preserve the original claim date when a reward gains matching accessories.
fn complete_outfits(history: &mut History) {
    for (owner, accessory) in [
        ("winter-collar", "winter-glasses"),
        ("winter-collar", "winter-desk"),
        ("sauna-yangmeori", "sauna-desk"),
        ("patchwork-egg", "patchwork-desk"),
        ("weekend-scarf", "weekend-glasses"),
        ("weekend-scarf", "weekend-shell"),
        ("weekend-scarf", "weekend-desk"),
    ] {
        if let Some(&time) = history.collection.get(owner) {
            history.collection.entry(accessory.into()).or_insert(time);
        }
    }
}

impl Usage {
    pub fn new(file: PathBuf) -> Self {
        let mut history = fs::read(&file)
            .ok()
            .and_then(|raw| serde_json::from_slice(&raw).ok())
            .unwrap_or_default();
        complete_outfits(&mut history);
        Self {
            file,
            recorder: Mutex::new(Recorder {
                history,
                last_tick: Instant::now(),
                last_wall: SystemTime::now(),
                dirty: false,
            }),
        }
    }

    fn write(&self, history: &History) -> Result<(), String> {
        crate::config::write_atomic(
            &self.file,
            &serde_json::to_vec(history).map_err(|err| err.to_string())?,
        )
    }

    fn set_enabled(&self, enabled: bool) -> Result<(), String> {
        let mut recorder = self.recorder.lock().unwrap_or_else(|err| err.into_inner());
        Usage::sample(&mut recorder);
        let mut history = recorder.history.clone();
        history.enabled = enabled;
        self.write(&history)?;
        recorder.history = history;
        recorder.last_tick = Instant::now();
        recorder.last_wall = SystemTime::now();
        recorder.dirty = false;
        Ok(())
    }

    fn sample(recorder: &mut Recorder) {
        let tick = Instant::now();
        let wall = SystemTime::now();
        let elapsed = tick.duration_since(recorder.last_tick).as_secs();
        let wall_elapsed = wall.duration_since(recorder.last_wall);
        if elapsed < 1 && wall_elapsed.as_ref().is_ok_and(|delta| delta.as_secs() < 3) {
            return;
        }
        recorder.last_tick = tick;
        recorder.last_wall = wall;
        // Discard discontinuities caused by sleep, suspension, or clock changes.
        if recorder.history.enabled
            && (1..=2).contains(&elapsed)
            && wall_elapsed.is_ok_and(|delta| delta.as_secs() <= 2)
        {
            Self::add(
                recorder,
                Totals {
                    seconds: elapsed,
                    ..Totals::default()
                },
            );
        }
    }

    fn add(recorder: &mut Recorder, amount: Totals) {
        let date = Local::now().date_naive();
        recorder.history.days.entry(date).or_default().add(amount);
        recorder.dirty = true;
    }

    pub fn count_album(&self, index: usize, elapsed: u64) {
        let mut recorder = self.recorder.lock().unwrap_or_else(|err| err.into_inner());
        if recorder.history.enabled {
            let mut amount = Totals::default();
            amount.album_ms[index] = elapsed;
            Self::add(&mut recorder, amount);
        }
    }

    fn finish_focus(&self) -> Result<(), String> {
        {
            let mut recorder = self.recorder.lock().map_err(|e| e.to_string())?;
            if !recorder.history.enabled {
                return Ok(());
            }
            Self::add(
                &mut recorder,
                Totals {
                    focus_sessions: 1,
                    ..Totals::default()
                },
            );
        }
        self.flush()
    }

    pub fn count_input(&self, keyboard: bool) {
        let mut recorder = self.recorder.lock().unwrap_or_else(|err| err.into_inner());
        if recorder.history.enabled {
            Self::add(
                &mut recorder,
                Totals {
                    key_presses: u64::from(keyboard),
                    mouse_clicks: u64::from(!keyboard),
                    ..Totals::default()
                },
            );
        }
    }

    pub fn flush(&self) -> Result<(), String> {
        let mut recorder = self.recorder.lock().unwrap_or_else(|err| err.into_inner());
        Self::sample(&mut recorder);
        if recorder.dirty {
            record_achievements(&mut recorder);
            self.write(&recorder.history)?;
            recorder.dirty = false;
        }
        Ok(())
    }

    pub fn start(app: AppHandle) {
        std::thread::spawn(move || {
            let mut ticks = 0;
            loop {
                std::thread::sleep(StdDuration::from_secs(1));
                let usage = app.state::<Self>();
                ticks += 1;
                if ticks == 10 {
                    ticks = 0;
                    if let Err(error) = usage.flush() {
                        eprintln!("Unable to save usage totals: {error}");
                    }
                } else {
                    let mut recorder = usage.recorder.lock().unwrap_or_else(|err| err.into_inner());
                    Self::sample(&mut recorder);
                }
            }
        });
    }

    pub fn backup_bytes(&self) -> Result<Vec<u8>, String> {
        let mut recorder = self.recorder.lock().map_err(|e| e.to_string())?;
        record_achievements(&mut recorder);
        serde_json::to_vec(&recorder.history).map_err(|e| e.to_string())
    }

    pub fn validate_backup(bytes: &[u8]) -> Result<(), String> {
        serde_json::from_slice::<History>(bytes)
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    pub fn restore_backup(
        &self,
        bytes: &[u8],
        commit: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let mut history: History = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
        let mut recorder = self.recorder.lock().map_err(|e| e.to_string())?;
        history.enabled = recorder.history.enabled;
        complete_outfits(&mut history);
        for (id, time) in &recorder.history.collection {
            let entry = history.collection.entry(id.clone()).or_insert(*time);
            *entry = (*entry).min(*time);
        }
        self.write(&history)?;
        if let Err(mut error) = commit() {
            if let Err(rollback) = self.write(&recorder.history) {
                error.push_str(&format!("; usage rollback failed: {rollback}"));
            }
            return Err(error);
        }
        recorder.history = history;
        recorder.last_tick = Instant::now();
        recorder.last_wall = SystemTime::now();
        recorder.dirty = false;
        Ok(())
    }

    fn summary(&self) -> UsageSummary {
        let mut recorder = self.recorder.lock().unwrap_or_else(|err| err.into_inner());
        record_achievements(&mut recorder);
        let today = Local::now().date_naive();
        let week_start = today - Duration::days(6);
        let mut last_seven_days = Totals::default();
        let mut all_time = Totals::default();
        let mut active_days = 0;
        let mut expected = None;
        for (date, totals) in &recorder.history.days {
            all_time.add(*totals);
            if !totals.is_empty() {
                active_days = if expected == Some(*date) {
                    active_days + 1
                } else {
                    1
                };
                expected = date.succ_opt();
            }
            if (week_start..=today).contains(date) {
                last_seven_days.add(*totals);
            }
        }
        if expected.is_none_or(|next| next < today) {
            active_days = 0;
        }
        UsageSummary {
            enabled: recorder.history.enabled,
            input_available: crate::input::input_hook::statistics_input_available(),
            today: recorder
                .history
                .days
                .get(&today)
                .copied()
                .unwrap_or_default(),
            last_seven_days,
            all_time,
            daily: (0..7)
                .map(|offset| {
                    let date = week_start + Duration::days(offset);
                    DailyUsage {
                        date,
                        totals: recorder
                            .history
                            .days
                            .get(&date)
                            .copied()
                            .unwrap_or_default(),
                    }
                })
                .collect(),
            collection: recorder.history.collection.clone(),
            achievements: achievements::progress(&recorder.history.unlocked, |measure| {
                metric(measure, active_days, all_time)
            }),
        }
    }
}

#[tauri::command]
pub fn complete_focus(window: tauri::WebviewWindow, usage: State<'_, Usage>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Pet window only".into());
    }
    usage.finish_focus()
}

#[tauri::command]
pub fn get_usage(
    window: tauri::WebviewWindow,
    usage: State<'_, Usage>,
) -> Result<UsageSummary, String> {
    crate::ensure_settings_window(&window)?;
    Ok(usage.summary())
}

// The pet can check consent and opt in, but never read history or clear it.
#[tauri::command]
pub fn welcome_usage(
    window: tauri::WebviewWindow,
    usage: State<'_, Usage>,
    enable: bool,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("Pet window only".into());
    }
    if enable {
        usage.set_enabled(true)?;
    }
    let recorder = usage.recorder.lock().unwrap_or_else(|err| err.into_inner());
    Ok(recorder.history.enabled)
}

#[tauri::command]
pub fn set_usage_enabled(
    window: tauri::WebviewWindow,
    usage: State<'_, Usage>,
    enabled: bool,
) -> Result<UsageSummary, String> {
    crate::ensure_settings_window(&window)?;
    usage.set_enabled(enabled)?;
    Ok(usage.summary())
}

#[tauri::command]
pub fn clear_usage(
    window: tauri::WebviewWindow,
    usage: State<'_, Usage>,
) -> Result<UsageSummary, String> {
    crate::ensure_settings_window(&window)?;
    {
        let mut recorder = usage.recorder.lock().unwrap_or_else(|err| err.into_inner());
        let history = History {
            collection: recorder.history.collection.clone(),
            enabled: recorder.history.enabled,
            ..History::default()
        };
        usage.write(&history)?;
        recorder.history = history;
        recorder.last_tick = Instant::now();
        recorder.last_wall = SystemTime::now();
        recorder.dirty = false;
    }
    Ok(usage.summary())
}

fn claim(history: &mut History, now: i64) -> Result<(), String> {
    let catalog: BTreeMap<String, String> =
        serde_json::from_str(include_str!("../../src/workshop/rewards.json"))
            .map_err(|e| e.to_string())?;
    for (id, goal) in catalog {
        if history.unlocked.contains_key(&goal) {
            history.collection.entry(id).or_insert(now);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn reward_state(usage: State<'_, Usage>) -> Result<(Vec<String>, Vec<String>), String> {
    let mut recorder = usage.recorder.lock().map_err(|e| e.to_string())?;
    record_achievements(&mut recorder);
    Ok((
        recorder.history.unlocked.keys().cloned().collect(),
        recorder.history.collection.keys().cloned().collect(),
    ))
}

#[tauri::command]
pub fn update_collection(
    window: tauri::WebviewWindow,
    usage: State<'_, Usage>,
    clear: bool,
) -> Result<UsageSummary, String> {
    crate::ensure_settings_window(&window)?;
    {
        let mut recorder = usage.recorder.lock().map_err(|e| e.to_string())?;
        record_achievements(&mut recorder);
        let mut history = recorder.history.clone();
        if clear {
            history.collection.clear();
        } else {
            claim(&mut history, Local::now().timestamp_millis())?;
        }
        usage.write(&history)?;
        recorder.history = history;
        recorder.dirty = false;
    }
    Ok(usage.summary())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn winter_outfit_is_one_reward() {
        let mut history = History::default();
        history
            .unlocked
            .insert("album-letter-to-myself".into(), Local::now().date_naive());
        claim(&mut history, 42).unwrap();
        assert_eq!(history.collection["winter-collar"], 42);
        assert_eq!(history.collection.remove("winter-desk"), Some(42));
        assert_eq!(history.collection.remove("winter-glasses"), Some(42));
        complete_outfits(&mut history);
        assert_eq!(history.collection["winter-glasses"], 42);
        assert_eq!(history.collection["winter-desk"], 42);
    }

    #[test]
    fn claims_survive_legacy_restore() {
        let mut history: History = serde_json::from_str("{}").unwrap();
        claim(&mut history, 1).unwrap();
        assert!(history.collection.is_empty());
        history
            .unlocked
            .insert("first-day".into(), Local::now().date_naive());
        claim(&mut history, 2).unwrap();
        claim(&mut history, 3).unwrap();
        assert_eq!(history.collection["sauna-yangmeori"], 2);
        let file = std::env::temp_dir().join(format!("reward-test-{}.json", std::process::id()));
        let usage = Usage::new(file.clone());
        usage
            .restore_backup(&serde_json::to_vec(&history).unwrap(), || Ok(()))
            .unwrap();
        usage.restore_backup(b"{}", || Ok(())).unwrap();
        assert_eq!(usage.summary().collection["sauna-yangmeori"], 2);
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn importing_usage_preserves_local_consent_and_rolls_back_on_failure() {
        let file = std::env::temp_dir().join(format!("tg-consent-{}.json", std::process::id()));
        let usage = Usage::new(file.clone());
        let incoming = br#"{"enabled":true,"days":{},"collection":{"example":42}}"#;
        assert!(usage.restore_backup(incoming, || Err("failed".into())).is_err());
        assert!(usage.summary().collection.is_empty());
        usage.restore_backup(incoming, || Ok(())).unwrap();
        let restored = usage.summary();
        assert!(!restored.enabled);
        assert_eq!(restored.collection["example"], 42);
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn opt_in_focus_and_album_thresholds_survive_backup() {
        let file = std::env::temp_dir().join(format!("album-focus-{}.json", std::process::id()));
        let _ = fs::remove_file(&file);
        let usage = Usage::new(file.clone());
        usage.finish_focus().unwrap();
        usage.count_album(0, 2000);
        assert!(usage.summary().today.is_empty());
        usage.recorder.lock().unwrap().history.enabled = true;
        usage.finish_focus().unwrap();
        usage.count_album(0, 8000);
        usage.count_album(1, 9000);
        usage.count_album(0, 6999);
        let backup = usage.backup_bytes().unwrap();
        let before: History = serde_json::from_slice(&backup).unwrap();
        assert!(before.unlocked.contains_key("focus-first"));
        assert!(!before.unlocked.contains_key("album-letter-to-myself"));
        usage.restore_backup(&backup, || Ok(())).unwrap();
        for _ in 1..9 {
            usage.finish_focus().unwrap();
        }
        assert!(!usage
            .recorder
            .lock()
            .unwrap()
            .history
            .unlocked
            .contains_key("focus-ten"));
        usage.count_album(0, 1);
        usage.finish_focus().unwrap();
        let saved = Usage::new(file.clone());
        let summary = saved.summary();
        assert_eq!(summary.achievements.len(), 11);
        assert_eq!(summary.all_time.focus_sessions, 10);
        let history: History = serde_json::from_slice(&saved.backup_bytes().unwrap()).unwrap();
        assert!(history.unlocked.contains_key("focus-ten"));
        assert!(history.unlocked.contains_key("album-letter-to-myself"));
        assert!(!history.unlocked.contains_key("album-weekend"));
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn old_claims_stay_without_revealing_albums() {
        let mut history: History = serde_json::from_str(
            r#"{"collection":{"winter-collar":1,"weekend-scarf":2,"patchwork-egg":3}}"#,
        )
        .unwrap();
        complete_outfits(&mut history);
        assert_eq!(history.collection["winter-desk"], 1);
        assert_eq!(history.collection["weekend-desk"], 2);
        assert_eq!(history.collection["patchwork-desk"], 3);
        assert!(history.unlocked.is_empty());
        let mut history = History::default();
        for id in ["together-hour", "together-ten-hours", "active-seven-days"] {
            history
                .unlocked
                .insert(id.into(), Local::now().date_naive());
        }
        claim(&mut history, 4).unwrap();
        assert!(history.collection.is_empty());
    }

    #[test]
    fn consent_requires_successful_write_and_survives_reload() {
        let dir = std::env::temp_dir().join(format!("tg-optin-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let blocked = Usage::new(dir.clone());
        assert!(blocked.set_enabled(true).is_err());
        assert!(!blocked.summary().enabled);
        let file = dir.join("usage.json");
        let usage = Usage::new(file.clone());
        usage.count_input(true);
        usage.set_enabled(true).unwrap();
        assert_eq!(usage.summary().all_time.key_presses, 0);
        usage.count_input(true);
        usage.set_enabled(false).unwrap();
        let saved = Usage::new(file).summary();
        assert!(!saved.enabled);
        assert_eq!(saved.all_time.key_presses, 1);
        fs::remove_dir_all(dir).unwrap();
    }

    fn enabled_history() -> History {
        History {
            enabled: true,
            ..History::default()
        }
    }

    #[test]
    fn counts_opt_in_only_and_round_trips_daily_totals() {
        let path =
            std::env::temp_dir().join(format!("taenggeu-usage-test-{}.json", std::process::id()));
        let _ = fs::remove_file(&path);
        let usage = Usage::new(path.clone());
        usage.count_input(true);
        assert_eq!(usage.summary().today.key_presses, 0);
        usage.recorder.lock().unwrap().history = enabled_history();
        usage.count_input(true);
        usage.count_input(false);
        usage.flush().unwrap();
        let restored = Usage::new(path.clone()).summary();
        assert!(restored.enabled);
        assert_eq!(restored.today.key_presses, 1);
        assert_eq!(restored.today.mouse_clicks, 1);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn limits_week_totals_and_discards_suspend_time() {
        let usage = Usage::new(PathBuf::new());
        let today = Local::now().date_naive();
        {
            let mut recorder = usage.recorder.lock().unwrap();
            recorder.history = enabled_history();
            recorder.history.days.insert(
                today - Duration::days(7),
                Totals {
                    seconds: 20,
                    ..Totals::default()
                },
            );
            recorder.history.days.insert(
                today - Duration::days(6),
                Totals {
                    seconds: 8,
                    ..Totals::default()
                },
            );
            recorder.last_tick -= StdDuration::from_secs(3600);
            recorder.last_wall -= StdDuration::from_secs(3600);
            Usage::sample(&mut recorder);
        }
        let summary = usage.summary();
        assert_eq!(summary.today.seconds, 0);
        assert_eq!(summary.last_seven_days.seconds, 8);
        assert_eq!(summary.all_time.seconds, 28);
    }
}
