use crate::achievements::{self, Measure};
use chrono::{Duration, Local, NaiveDate};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::PathBuf,
    sync::Mutex,
    time::{Duration as StdDuration, Instant, SystemTime},
};
use tauri::{AppHandle, Manager, State};

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Totals {
    pub seconds: u64,
    pub key_presses: u64,
    pub mouse_clicks: u64,
    pub focus_sessions: u64,
    pub album_ms: [u64; 3],
    pub workshop_saves: u64,
    pub workshop_exports: u64,
    pub pet_interactions: u64,
}

impl Totals {
    fn is_empty(self) -> bool {
        self.seconds == 0
            && self.key_presses == 0
            && self.mouse_clicks == 0
            && self.focus_sessions == 0
            && self.album_ms == [0; 3]
            && self.workshop_saves == 0
            && self.workshop_exports == 0
            && self.pet_interactions == 0
    }

    fn merge_max(&mut self, other: Self) {
        self.seconds = self.seconds.max(other.seconds);
        self.key_presses = self.key_presses.max(other.key_presses);
        self.mouse_clicks = self.mouse_clicks.max(other.mouse_clicks);
        self.focus_sessions = self.focus_sessions.max(other.focus_sessions);
        self.workshop_saves = self.workshop_saves.max(other.workshop_saves);
        self.workshop_exports = self.workshop_exports.max(other.workshop_exports);
        self.pet_interactions = self.pet_interactions.max(other.pet_interactions);
        for (a, b) in self.album_ms.iter_mut().zip(other.album_ms) {
            *a = (*a).max(b);
        }
    }

    fn add(&mut self, other: Self) {
        self.focus_sessions = self.focus_sessions.saturating_add(other.focus_sessions);
        for (total, delta) in self.album_ms.iter_mut().zip(other.album_ms) {
            *total = total.saturating_add(delta);
        }
        self.seconds = self.seconds.saturating_add(other.seconds);
        self.key_presses = self.key_presses.saturating_add(other.key_presses);
        self.mouse_clicks = self.mouse_clicks.saturating_add(other.mouse_clicks);
        self.workshop_saves = self.workshop_saves.saturating_add(other.workshop_saves);
        self.workshop_exports = self.workshop_exports.saturating_add(other.workshop_exports);
        self.pet_interactions = self.pet_interactions.saturating_add(other.pet_interactions);
    }
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
struct History {
    sync_origin: Option<String>,
    pending_base: bool,
    // Historical totals from a different or unknown installation cannot
    // safely be attributed to this device. Keep a local display floor.
    imported_days: BTreeMap<NaiveDate, Totals>,
    enabled: bool,
    days: BTreeMap<NaiveDate, Totals>,
    peer_days: BTreeMap<NaiveDate, Totals>,
    unlocked: BTreeMap<String, NaiveDate>,
    collection: BTreeMap<String, i64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncUsageSnapshot {
    pub pending_base: bool,
    pub daily: BTreeMap<NaiveDate, Totals>,
    pub unlocked: BTreeMap<String, NaiveDate>,
    pub collection: BTreeMap<String, i64>,
}

struct Recorder {
    history: History,
    last_tick: Instant,
    last_wall: SystemTime,
    dirty: bool,
    celebrations: BTreeSet<String>,
}

#[cfg(feature = "passport-lab")]
pub mod lab;
pub struct Usage {
    pub(crate) signed_in: std::sync::atomic::AtomicBool,
    #[cfg(feature = "passport-lab")]
    owner: Mutex<String>,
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
        Measure::WorkshopSaves => totals.workshop_saves,
        Measure::WorkshopExports => totals.workshop_exports,
        Measure::PetInteractions => totals.pet_interactions,
    }
}

fn combined_days(history: &History) -> BTreeMap<NaiveDate, Totals> {
    let mut all_dates: BTreeSet<NaiveDate> = history.days.keys().copied().collect();
    all_dates.extend(history.peer_days.keys().copied());
    all_dates.extend(history.imported_days.keys().copied());
    let mut merged = BTreeMap::new();
    for date in all_dates {
        let mut total = history.days.get(&date).copied().unwrap_or_default();
        if let Some(peer) = history.peer_days.get(&date) {
            total.add(*peer);
        }
        if let Some(imported) = history.imported_days.get(&date) {
            total.merge_max(*imported);
        }
        if !total.is_empty() {
            merged.insert(date, total);
        }
    }
    merged
}

// Only local counter changes enqueue celebrations. Loading, importing and
// merging use reconcile directly and never replay historical unlocks.
fn record_achievements(recorder: &mut Recorder) {
    #[cfg(feature = "passport-lab")]
    if !recorder.history.enabled {
        return;
    }
    let previous = recorder.history.unlocked.clone();
    if reconcile(&mut recorder.history) {
        recorder.dirty = true;
        recorder.celebrations.extend(
            recorder
                .history
                .unlocked
                .keys()
                .filter(|id| !previous.contains_key(*id))
                .cloned(),
        );
    }
}

fn collect(history: &mut History, now: i64) -> bool {
    let catalog = crate::appearance::rewards();
    let before = history.collection.len();
    for (part, goal) in catalog {
        if history.unlocked.contains_key(goal) && !history.collection.contains_key(part) {
            history.collection.insert(part.clone(), now);
        }
    }
    history.collection.len() != before
}

fn reconcile(history: &mut History) -> bool {
    let mut changed = false;
    if !achievements::all_recorded(&history.unlocked) {
        let days = combined_days(history);
        let mut totals = Totals::default();
        let mut active_days = 0;
        let mut expected = None;
        for (date, day) in &days {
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
            changed |= achievements::record(&mut history.unlocked, *date, |measure| {
                metric(measure, active_days, totals)
            });
            if achievements::all_recorded(&history.unlocked) {
                break;
            }
        }
    }
    collect(history, Local::now().timestamp_millis()) || changed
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
        #[cfg(feature = "passport-lab")]
        let owner = lab::owner(&file);
        #[cfg(feature = "passport-lab")]
        let path = lab::path(&file, &owner);
        #[cfg(not(feature = "passport-lab"))]
        let path = &file;
        let mut history: History = fs::read(&path)
            .ok()
            .and_then(|raw| serde_json::from_slice(&raw).ok())
            .unwrap_or_default();
        #[cfg(feature = "passport-lab")]
        if !path.exists() {
            history.enabled = true;
        }
        let previous = history.collection.len();
        complete_outfits(&mut history);
        let dirty = reconcile(&mut history) || history.collection.len() != previous;
        Self {
            file,
            #[cfg(feature = "passport-lab")]
            owner: Mutex::new(owner),
            signed_in: Default::default(),
            recorder: Mutex::new(Recorder {
                history,
                last_tick: Instant::now(),
                last_wall: SystemTime::now(),
                dirty,
                celebrations: BTreeSet::new(),
            }),
        }
    }

    fn write(&self, history: &History) -> Result<(), String> {
        crate::config::write_atomic(
            #[cfg(feature = "passport-lab")]
            &lab::path(&self.file, &self.owner.lock().unwrap()),
            #[cfg(not(feature = "passport-lab"))]
            &self.file,
            &serde_json::to_vec(history).map_err(|err| err.to_string())?,
        )
    }

    fn set_enabled(&self, enabled: bool) -> Result<(), String> {
        let mut recorder = self.recorder.lock().unwrap_or_else(|err| err.into_inner());
        Usage::sample(&mut recorder);
        record_achievements(&mut recorder);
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
        #[cfg(feature = "passport-lab")]
        if self.guest() {
            return;
        }
        let mut recorder = self.recorder.lock().unwrap_or_else(|err| err.into_inner());
        if recorder.history.enabled {
            let mut amount = Totals::default();
            amount.album_ms[index] = elapsed;
            Self::add(&mut recorder, amount);
        }
    }

    pub fn count_workshop_save(&self) {
        let mut recorder = self.recorder.lock().unwrap_or_else(|err| err.into_inner());
        if recorder.history.enabled {
            Self::add(
                &mut recorder,
                Totals {
                    workshop_saves: 1,
                    ..Totals::default()
                },
            );
        }
    }

    pub fn count_workshop_export(&self) {
        let mut recorder = self.recorder.lock().unwrap_or_else(|err| err.into_inner());
        if recorder.history.enabled {
            Self::add(
                &mut recorder,
                Totals {
                    workshop_exports: 1,
                    ..Totals::default()
                },
            );
        }
    }

    pub fn count_pet_interaction(&self) {
        let mut recorder = self.recorder.lock().unwrap_or_else(|err| err.into_inner());
        if recorder.history.enabled {
            Self::add(
                &mut recorder,
                Totals {
                    pet_interactions: 1,
                    ..Totals::default()
                },
            );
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

    pub fn export_sync_snapshot(&self, origin: String) -> Result<SyncUsageSnapshot, String> {
        let mut recorder = self.recorder.lock().map_err(|e| e.to_string())?;
        Self::sample(&mut recorder);
        record_achievements(&mut recorder);
        if recorder.history.sync_origin.as_ref() != Some(&origin) {
            if recorder.history.sync_origin.is_some() {
                recorder.history.imported_days = combined_days(&recorder.history);
                recorder.history.peer_days.clear();
                recorder.history.days.clear();
            }
            recorder.history.sync_origin = Some(origin);
            self.write(&recorder.history)?;
        }
        Ok(SyncUsageSnapshot {
            pending_base: recorder.history.pending_base,
            daily: if recorder.history.pending_base {
                BTreeMap::new()
            } else {
                recorder.history.days.clone()
            },
            unlocked: recorder.history.unlocked.clone(),
            collection: recorder.history.collection.clone(),
        })
    }

    pub fn apply_sync_merge(
        &self,
        own_days: BTreeMap<NaiveDate, Totals>,
        peer_days: BTreeMap<NaiveDate, Totals>,
        remote_unlocked: BTreeMap<String, NaiveDate>,
        remote_collection: BTreeMap<String, i64>,
    ) -> Result<(), String> {
        let mut recorder = self.recorder.lock().map_err(|e| e.to_string())?;
        record_achievements(&mut recorder);
        // After local clear, these counters are deltas since the clear. Fetch
        // the existing cloud baseline before publishing a cumulative MAX.
        let pending = std::mem::take(&mut recorder.history.pending_base);
        for (date, totals) in own_days {
            let local = recorder.history.days.entry(date).or_default();
            if pending {
                local.add(totals);
            } else {
                local.merge_max(totals);
            }
        }
        recorder.history.peer_days = peer_days;
        for (id, date) in remote_unlocked {
            recorder
                .history
                .unlocked
                .entry(id)
                .and_modify(|existing| {
                    if date < *existing {
                        *existing = date;
                    }
                })
                .or_insert(date);
        }
        for (id, claimed_at) in remote_collection {
            recorder
                .history
                .collection
                .entry(id)
                .and_modify(|existing| {
                    if claimed_at < *existing {
                        *existing = claimed_at;
                    }
                })
                .or_insert(claimed_at);
        }
        complete_outfits(&mut recorder.history);
        reconcile(&mut recorder.history);
        recorder.dirty = true;
        self.write(&recorder.history)?;
        recorder.dirty = false;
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

    fn clear_local(&self) -> Result<(), String> {
        let mut recorder = self.recorder.lock().map_err(|e| e.to_string())?;
        let history = History {
            sync_origin: recorder.history.sync_origin.clone(),
            pending_base: recorder.history.sync_origin.is_some(),
            collection: recorder.history.collection.clone(),
            enabled: recorder.history.enabled,
            ..History::default()
        };
        self.write(&history)?;
        recorder.celebrations.clear();
        recorder.history = history;
        recorder.last_tick = Instant::now();
        recorder.last_wall = SystemTime::now();
        recorder.dirty = false;
        Ok(())
    }

    // A partition swap must not use restore_backup, which deliberately unions collections.
    pub(crate) fn switch_partition(&self, bytes: &[u8], merge: bool) -> Result<(), String> {
        let mut target: History = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
        let mut r = self.recorder.lock().map_err(|e| e.to_string())?;
        target.enabled = r.history.enabled;
        if merge {
            for (d, v) in &r.history.days {
                target.days.entry(*d).or_default().merge_max(*v);
            }
            for (id, d) in &r.history.unlocked {
                target
                    .unlocked
                    .entry(id.clone())
                    .and_modify(|v| *v = (*v).min(*d))
                    .or_insert(*d);
            }
            for (id, d) in &r.history.collection {
                target
                    .collection
                    .entry(id.clone())
                    .and_modify(|v| *v = (*v).min(*d))
                    .or_insert(*d);
            }
        }
        complete_outfits(&mut target);
        reconcile(&mut target);
        self.write(&target)?;
        r.history = target;
        r.celebrations.clear();
        r.last_tick = Instant::now();
        r.last_wall = SystemTime::now();
        r.dirty = false;
        Ok(())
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
        // A ZIP may be a clone of another installation. Show its historical
        // totals offline, but never publish those counters under a new id.
        if history.pending_base
            || history.sync_origin.is_none()
            || history.sync_origin != recorder.history.sync_origin
        {
            history.pending_base = false;
            history.imported_days = combined_days(&history);
            history.peer_days = history.imported_days.clone();
            history.days.clear();
            history.sync_origin = recorder.history.sync_origin.clone();
        }
        complete_outfits(&mut history);
        for (id, time) in &recorder.history.collection {
            let entry = history.collection.entry(id.clone()).or_insert(*time);
            *entry = (*entry).min(*time);
        }
        reconcile(&mut history);
        self.write(&history)?;
        if let Err(mut error) = commit() {
            if let Err(rollback) = self.write(&recorder.history) {
                error.push_str(&format!("; usage rollback failed: {rollback}"));
            }
            return Err(error);
        }
        recorder.celebrations.clear();
        recorder.history = history;
        recorder.last_tick = Instant::now();
        recorder.last_wall = SystemTime::now();
        recorder.dirty = false;
        Ok(())
    }

    fn summary(&self) -> UsageSummary {
        let mut recorder = self.recorder.lock().unwrap_or_else(|err| err.into_inner());
        record_achievements(&mut recorder);
        let merged = combined_days(&recorder.history);
        let today = Local::now().date_naive();
        let week_start = today - Duration::days(6);
        let mut last_seven_days = Totals::default();
        let mut all_time = Totals::default();
        let mut active_days = 0;
        let mut expected = None;
        for (date, totals) in &merged {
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
            today: merged.get(&today).copied().unwrap_or_default(),
            last_seven_days,
            all_time,
            daily: (0..7)
                .map(|offset| {
                    let date = week_start + Duration::days(offset);
                    DailyUsage {
                        date,
                        totals: merged.get(&date).copied().unwrap_or_default(),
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
    #[cfg(feature = "passport-lab")]
    if usage.guest() {
        return Err("Passport required".into());
    }
    usage.finish_focus()
}

#[tauri::command]
pub fn record_pet_interaction(
    window: tauri::WebviewWindow,
    usage: State<'_, Usage>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Pet window only".into());
    }
    usage.count_pet_interaction();
    Ok(())
}

#[tauri::command]
pub fn record_workshop_event(usage: State<'_, Usage>, kind: String) -> Result<(), String> {
    match kind.as_str() {
        "save" => usage.count_workshop_save(),
        "export" => usage.count_workshop_export(),
        _ => return Err("Unknown workshop event".into()),
    }
    usage.flush()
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
    usage.clear_local()?;
    Ok(usage.summary())
}

impl Usage {
    pub fn member(&self) -> bool {
        #[cfg(feature = "passport-lab")]
        return !self.guest();
        #[cfg(not(feature = "passport-lab"))]
        self.signed_in.load(std::sync::atomic::Ordering::Acquire)
    }

    pub fn visible(&self, settings: &crate::config::AppSettings) -> crate::config::AppSettings {
        let mut view = settings.clone();
        let recorder = self.recorder.lock().ok();
        crate::appearance::project(&mut view, self.member(), |id| recorder.as_ref().is_some_and(|r| r.history.collection.contains_key(id)));
        view
    }
}

#[tauri::command]
pub fn reward_state(usage: State<'_, Usage>) -> Result<(Vec<String>, Vec<String>, bool), String> {
    let mut recorder = usage.recorder.lock().map_err(|e| e.to_string())?;
    record_achievements(&mut recorder);
    Ok((
        recorder.history.unlocked.keys().cloned().collect(),
        recorder.history.collection.keys().cloned().collect(),
        usage.member(),
    ))
}

#[tauri::command]
pub fn take_celebrations(
    window: tauri::WebviewWindow,
    usage: State<'_, Usage>,
) -> Result<BTreeSet<String>, String> {
    if window.label() != "main" {
        return Err("main window only".into());
    }
    let mut recorder = usage.recorder.lock().map_err(|e| e.to_string())?;
    if recorder.celebrations.is_empty()
        || crate::guards::game_detect::detect_fullscreen_frontmost().is_some()
    {
        return Ok(BTreeSet::new());
    }
    if recorder.dirty {
        usage.write(&recorder.history)?;
        recorder.dirty = false;
    }
    Ok(std::mem::take(&mut recorder.celebrations))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isolated_partition_does_not_reimport_previous_account() {
        let file = std::env::temp_dir().join(format!("isolated-{}.json", std::process::id()));
        let usage = Usage::new(file.clone());
        usage.set_enabled(true).unwrap();
        usage.finish_focus().unwrap();
        let original = usage.backup_bytes().unwrap();
        usage.switch_partition(b"{}", false).unwrap();
        let fresh = Usage::new(file.clone());
        assert!(fresh.summary().collection.is_empty());
        assert!(fresh.summary().enabled);
        assert!(fresh
            .export_sync_snapshot("B".into())
            .unwrap()
            .daily
            .is_empty());
        fresh.switch_partition(&original, false).unwrap();
        assert_eq!(fresh.summary().collection.len(), 2);
        assert!(fresh.recorder.lock().unwrap().celebrations.is_empty());
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn partial_upgrade_and_sync_are_silent_and_idempotent() {
        let file = std::env::temp_dir().join(format!("auto-reward-{}.json", std::process::id()));
        fs::write(&file,br#"{"unlocked":{"keyboard-1000":"2026-01-02"},"collection":{"pingu-shell":7,"legacy":8}}"#).unwrap();
        let usage = Usage::new(file.clone());
        usage.flush().unwrap();
        let saved = Usage::new(file.clone()).summary().collection;
        assert_eq!(saved.len(), 4);
        assert_eq!(saved["pingu-shell"], 7);
        for _ in 0..2 {
            usage
                .apply_sync_merge(
                    Default::default(),
                    Default::default(),
                    BTreeMap::from([("album-weekend".into(), Local::now().date_naive())]),
                    Default::default(),
                )
                .unwrap();
            assert_eq!(usage.summary().collection.len(), 8);
            assert_eq!(
                usage.summary().collection["pingu-hood"],
                saved["pingu-hood"]
            );
            assert!(usage.recorder.lock().unwrap().celebrations.is_empty());
        }
        usage.set_enabled(true).unwrap();
        usage.finish_focus().unwrap();
        usage.finish_focus().unwrap();
        assert_eq!(usage.recorder.lock().unwrap().celebrations.len(), 2);
        assert_eq!(usage.summary().collection.len(), 10);
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn winter_outfit_is_one_reward() {
        let mut history = History::default();
        history
            .unlocked
            .insert("album-letter-to-myself".into(), Local::now().date_naive());
        assert!(collect(&mut history, 42));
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
        assert!(!collect(&mut history, 1));
        assert!(history.collection.is_empty());
        history
            .unlocked
            .insert("first-day".into(), Local::now().date_naive());
        assert!(collect(&mut history, 2));
        assert!(!collect(&mut history, 3));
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
        assert!(usage
            .restore_backup(incoming, || Err("failed".into()))
            .is_err());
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
        assert_eq!(summary.achievements.len(), 14);
        assert_eq!(summary.all_time.focus_sessions, 10);
        let history: History = serde_json::from_slice(&saved.backup_bytes().unwrap()).unwrap();
        assert!(history.unlocked.contains_key("focus-ten"));
        assert!(history.unlocked.contains_key("album-letter-to-myself"));
        assert!(!history.unlocked.contains_key("album-weekend"));
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn sync_merge_sums_peer_days_and_keeps_earliest_timestamps() {
        let file = std::env::temp_dir().join(format!("sync-merge-{}.json", std::process::id()));
        let _ = fs::remove_file(&file);
        let usage = Usage::new(file.clone());
        let today = Local::now().date_naive();
        let earlier = today - Duration::days(3);
        {
            let mut rec = usage.recorder.lock().unwrap();
            rec.history.enabled = true;
            rec.history.days.insert(
                today,
                Totals {
                    seconds: 120,
                    key_presses: 600,
                    mouse_clicks: 50,
                    ..Totals::default()
                },
            );
            rec.history.unlocked.insert("first-day".into(), today);
            rec.history.collection.insert("sauna-yangmeori".into(), 500);
        }
        let mut peer_days = BTreeMap::new();
        peer_days.insert(
            today,
            Totals {
                seconds: 300,
                key_presses: 500,
                mouse_clicks: 25,
                ..Totals::default()
            },
        );
        let mut remote_unlocked = BTreeMap::new();
        remote_unlocked.insert("first-day".into(), earlier);
        let mut remote_collection = BTreeMap::new();
        remote_collection.insert("sauna-yangmeori".into(), 200);
        remote_collection.insert("winter-collar".into(), 300);

        usage
            .apply_sync_merge(
                BTreeMap::new(),
                peer_days,
                remote_unlocked,
                remote_collection,
            )
            .unwrap();

        let summary = usage.summary();
        assert_eq!(summary.today.seconds, 420);
        assert_eq!(summary.today.key_presses, 1100);
        assert_eq!(summary.today.mouse_clicks, 75);
        assert_eq!(summary.collection["sauna-yangmeori"], 200);
        assert_eq!(summary.collection["winter-glasses"], 300);
        let history = usage.recorder.lock().unwrap().history.clone();
        assert!(history.unlocked.contains_key("keyboard-1000"));
        assert_eq!(history.unlocked["first-day"], earlier);
        // Local device snapshot must not include peer_days
        let snapshot = usage.export_sync_snapshot("a".into()).unwrap();
        assert_eq!(snapshot.daily[&today].key_presses, 600);
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn clear_offline_restart_restores_each_device_once() {
        let date = Local::now().date_naive();
        let counts = |key_presses| {
            BTreeMap::from([(
                date,
                Totals {
                    key_presses,
                    ..Default::default()
                },
            )])
        };
        for (id, own, peer) in [("mac", 600, 500), ("win", 500, 600)] {
            let file = std::env::temp_dir().join(format!("clear-{id}-{}", std::process::id()));
            let usage = Usage::new(file.clone());
            usage.export_sync_snapshot(id.into()).unwrap();
            usage
                .apply_sync_merge(
                    counts(own),
                    counts(peer),
                    Default::default(),
                    Default::default(),
                )
                .unwrap();
            usage.clear_local().unwrap();
            let mut history = usage.recorder.lock().unwrap().history.clone();
            history.days = counts(3);
            usage.write(&history).unwrap();
            let reopened = Usage::new(file.clone());
            assert!(reopened
                .export_sync_snapshot(id.into())
                .unwrap()
                .daily
                .is_empty());
            for _ in 0..2 {
                reopened
                    .apply_sync_merge(
                        counts(own),
                        counts(peer),
                        Default::default(),
                        Default::default(),
                    )
                    .unwrap();
                assert_eq!(reopened.summary().today.key_presses, 1103);
                assert_eq!(
                    reopened.export_sync_snapshot(id.into()).unwrap().daily,
                    counts(own + 3)
                );
                assert!(!reopened.summary().enabled);
            }
            fs::remove_file(file).unwrap();
        }
    }

    #[test]
    fn restored_zip_does_not_duplicate_another_installation() {
        let file = std::env::temp_dir().join(format!("zip-sync-{}", std::process::id()));
        let usage = Usage::new(file.clone());
        let date = Local::now().date_naive();
        let own = BTreeMap::from([(
            date,
            Totals {
                key_presses: 25,
                ..Default::default()
            },
        )]);
        for _ in 0..2 {
            usage
                .apply_sync_merge(
                    own.clone(),
                    Default::default(),
                    Default::default(),
                    BTreeMap::from([("hat".into(), 1)]),
                )
                .unwrap();
        }
        assert_eq!(usage.summary().today.key_presses, 25);
        usage.export_sync_snapshot("first".into()).unwrap();
        let zip = usage.backup_bytes().unwrap();
        usage.restore_backup(&zip, || Ok(())).unwrap();
        assert_eq!(
            usage.export_sync_snapshot("first".into()).unwrap().daily,
            own
        );
        assert!(usage
            .export_sync_snapshot("second".into())
            .unwrap()
            .daily
            .is_empty());
        usage.restore_backup(&zip, || Ok(())).unwrap();
        assert!(usage
            .export_sync_snapshot("second".into())
            .unwrap()
            .daily
            .is_empty());
        assert_eq!(usage.summary().today.key_presses, 25);
        assert_eq!(usage.summary().collection["hat"], 1);
        usage
            .apply_sync_merge(
                Default::default(),
                own.clone(),
                Default::default(),
                Default::default(),
            )
            .unwrap();
        assert_eq!(usage.summary().today.key_presses, 25);
        usage.clear_local().unwrap();
        assert_eq!(usage.summary().today.key_presses, 0);
        assert_eq!(usage.summary().collection["hat"], 1);
        usage.recorder.lock().unwrap().history.days.insert(
            date,
            Totals {
                key_presses: 3,
                ..Default::default()
            },
        );
        let first = usage.export_sync_snapshot("second".into()).unwrap();
        assert!(first.pending_base && first.daily.is_empty());
        for _ in 0..2 {
            usage
                .apply_sync_merge(
                    own.clone(),
                    Default::default(),
                    Default::default(),
                    Default::default(),
                )
                .unwrap();
            let next = usage.export_sync_snapshot("second".into()).unwrap();
            assert!(!next.pending_base);
            assert_eq!(next.daily[&date].key_presses, 28);
        }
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
        assert!(!collect(&mut history, 4));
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
