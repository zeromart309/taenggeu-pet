use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{Local, Utc};
use reqwest::blocking::Client;
use serde_json::{json, Value};
use std::time::Duration;
use tauri::{Emitter, Manager};

const DAY: i64 = 86400;
const INTERVAL: i64 = 21600;

// The durable local usage/settings files are the source of truth. Queue only
// fingerprints and dates here, never a second copy of counters or credentials.
#[derive(Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub(super) struct Queue {
    day: i64,
    requests: u8,
    next: i64,
    retry: i64,
    failures: u8,
    ack: BTreeMap<NaiveDate, String>,
    pending: Vec<NaiveDate>,
    metadata: String,
    dirty: bool,
}

fn fingerprint(value: impl Serialize) -> String {
    digest_hex(&serde_json::to_string(&value).unwrap_or_default())
}

impl Queue {
    pub(super) fn clear_account(&mut self) {
        *self = Self {
            day: self.day,
            requests: self.requests,
            ..Default::default()
        };
    }
    fn ready(&self, now: i64, startup: bool) -> bool {
        let day = now.div_euclid(DAY);
        (day > self.day || (day == self.day && self.requests < 4))
            && now >= self.retry
            && (startup || now >= self.next)
    }
    fn reserve(&mut self, now: i64) -> bool {
        if !self.ready(now, true) {
            return false;
        }
        let day = now.div_euclid(DAY);
        if day > self.day {
            self.day = day;
            self.requests = 0;
        }
        self.requests += 1;
        true
    }
    fn completed(&mut self, now: i64, startup: bool) {
        // Frequent restarts must not keep postponing an existing upload.
        if !startup || self.next == 0 {
            self.next = now + INTERVAL;
        }
        self.failures = 0;
        self.retry = 0;
    }
    fn fail(&mut self, now: i64, after: Option<i64>) {
        let delay = after.unwrap_or_else(|| (60_i64 << self.failures.min(9)).min(INTERVAL));
        self.retry = now.saturating_add(delay.max(1));
        self.failures = self.failures.saturating_add(1);
    }
    fn scan(&mut self, payload: &SyncRequestPayload) -> String {
        self.pending = payload
            .usage
            .daily
            .iter()
            .filter_map(|(date, value)| {
                (self.ack.get(date) != Some(&fingerprint(value))).then_some(*date)
            })
            .collect();
        let metadata = fingerprint((
            &payload.usage.unlocked,
            &payload.usage.collection,
            &payload.cloud_profile,
        ));
        self.dirty =
            payload.usage.pending_base || !self.pending.is_empty() || self.metadata != metadata;
        metadata
    }
    fn acknowledge(&mut self, daily: &BTreeMap<NaiveDate, Totals>, accepted: Vec<NaiveDate>) {
        for date in accepted {
            if let Some(value) = daily.get(&date) {
                self.ack.insert(date, fingerprint(value));
                self.pending.retain(|d| *d != date);
            }
        }
    }
    fn batch(&self, today: NaiveDate) -> Vec<NaiveDate> {
        let mut dates = self.pending.clone();
        dates.sort_by_key(|date| *date != today);
        dates.truncate(20);
        dates
    }
}

fn update(store: &SyncStore, token: &str, f: impl FnOnce(&mut Queue)) -> Result<(), String> {
    let mut guard = store.state.lock().map_err(|_| "sync lock")?;
    if guard.passport.as_ref().map(|p| p.refresh_token.as_str()) != Some(token) {
        return Err("Session changed".into());
    }
    let mut next = guard.clone();
    f(&mut next.queue);
    if guard.queue != next.queue {
        write_sync_file(&store.file, &next)?;
        *guard = next;
    }
    Ok(())
}

fn expiry(token: &str) -> Option<i64> {
    let bytes = URL_SAFE_NO_PAD.decode(token.split('.').nth(1)?).ok()?;
    serde_json::from_slice::<Value>(&bytes).ok()?["exp"].as_i64()
}

fn post(
    client: &Client,
    store: &SyncStore,
    session: &PassportSession,
    automatic: bool,
    path: &str,
    body: Value,
) -> Result<Value, String> {
    let now = Utc::now().timestamp();
    let mut reserved = false;
    let state = store.snapshot()?;
    if automatic && !state.automatic {
        return Err("Paused".into());
    }
    update(store, &session.refresh_token, |q| {
        reserved = !automatic || q.reserve(now)
    })?;
    if !reserved {
        return Err("Daily budget".into());
    }
    let result = client
        .post(format!("{}{path}", state.api_base))
        .bearer_auth(&session.access_token)
        .json(&body)
        .send();
    let after = result
        .as_ref()
        .ok()
        .and_then(|r| r.headers().get("Retry-After"))
        .and_then(|h| h.to_str().ok()?.parse().ok());
    let status = result.as_ref().map(|r| r.status().as_u16()).unwrap_or(0);
    let value = result
        .ok()
        .filter(|r| r.status().is_success())
        .and_then(|r| r.json::<Value>().ok());
    if let Some(data) = value {
        return Ok(data);
    }
    if automatic {
        update(store, &session.refresh_token, |q| {
            q.fail(Utc::now().timestamp(), after)
        })?;
    }
    Err(format!("HTTP {status}"))
}

fn execute(app: &AppHandle, automatic: bool, startup: bool) -> Result<SyncStateFile, String> {
    let store = app.state::<SyncStore>();
    let _lock = store.running.try_lock().map_err(|_| "Busy")?;
    let state = store.snapshot()?;
    let mut session = state.passport.ok_or("Signed out")?;
    if automatic && !state.automatic {
        return Err("Paused".into());
    }
    let now = Utc::now().timestamp();
    let payload = prepare_sync_payload(&app, app.state(), app.state(), app.state())?;
    let mut metadata = String::new();
    update(&store, &session.refresh_token, |q| {
        metadata = q.scan(&payload)
    })?;
    let queue = store.snapshot()?.queue;
    if automatic && (!queue.ready(now, startup) || (!startup && !queue.dirty)) {
        return Err("Idle".into());
    }
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|_| "Network")?;
    let needs_refresh = expiry(&session.access_token).unwrap_or_default() <= now + 60;
    if needs_refresh {
        let data = post(
            &client,
            &store,
            &session,
            automatic,
            "/api/passport/refresh",
            json!({
                "userId":session.user_id,"deviceId":state.device_id,"refreshToken":session.refresh_token
            }),
        )?;
        let mut guard = store.state.lock().map_err(|_| "sync lock")?;
        if guard.passport.as_ref().map(|p| &p.refresh_token) != Some(&session.refresh_token) {
            return Err("Session changed".into());
        }
        session.access_token = data["accessToken"].as_str().ok_or("Missing access")?.into();
        session.refresh_token = data["refreshToken"]
            .as_str()
            .ok_or("Missing refresh")?
            .into();
        let mut next = guard.clone();
        next.passport = Some(session.clone());
        store.persist(&next)?;
        *guard = next;
    }
    let pull = startup || payload.usage.pending_base;
    let today = Local::now().date_naive();
    let mut daily = BTreeMap::new();
    if !pull {
        for date in queue.batch(today) {
            if let Some(value) = payload.usage.daily.get(&date) {
                daily.insert(date, *value);
            }
        }
    }
    let body = if pull {
        json!({"automatic":automatic})
    } else {
        json!({
            "automatic":automatic,"localToday":today,"daily":daily,
            "unlocked":payload.usage.unlocked,"collection":payload.usage.collection,
            "cloudProfile":payload.cloud_profile
        })
    };
    let result = post(&client, &store, &session, automatic, "/api/sync", body);
    // Early expiry (e.g. JWT signing key rotation or clock skew). Invalidate
    // this token locally so the next attempt goes through refresh first.
    if !needs_refresh && matches!(&result,Err(e) if e=="HTTP 401") {
        let mut guard = store.state.lock().map_err(|_| "sync lock")?;
        if guard.passport.as_ref().map(|p| &p.refresh_token) == Some(&session.refresh_token) {
            let mut next = guard.clone();
            if let Some(p) = &mut next.passport {
                p.access_token.clear();
            }
            store.persist(&next)?;
            *guard = next;
        }
    }
    let data = result?;
    let response: SyncResponsePayload =
        serde_json::from_value(data).map_err(|_| "Invalid response")?;
    let accepted = response.accepted_days.clone();
    apply_sync_response(
        app.clone(),
        &session.refresh_token,
        app.state(),
        app.state(),
        app.state(),
        response,
    )?;
    update(&store, &session.refresh_token, |q| {
        q.acknowledge(&daily, accepted);
        if !pull {
            q.metadata = metadata;
            q.dirty = !q.pending.is_empty();
        }
        if automatic {
            q.completed(now, startup);
        }
    })?;
    let _ = app.emit_to("settings", "cloud-changed", ());
    store.snapshot()
}

#[tauri::command]
pub async fn run_sync(app: AppHandle, window: WebviewWindow) -> Result<SyncStateFile, String> {
    ensure_trusted_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let pending = prepare_sync_payload(&app, app.state(), app.state(), app.state())?
            .usage
            .pending_base;
        let result = execute(&app, false, false)?;
        let merged =
            prepare_sync_payload(&app, app.state(), app.state(), app.state())?.cloud_profile;
        let changed = result.baseline.as_ref().is_some_and(|p| {
            p.looks != merged.looks
                || p.extra != merged.extra
                || p.desk_profiles != merged.desk_profiles
                || serde_json::json!(p.settings) != serde_json::json!(merged.settings)
        });
        if pending || changed {
            execute(&app, false, false)
        } else {
            Ok(result)
        }
    })
    .await
    .map_err(|_| "Sync worker")?
}

pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let mut startup = true;
        loop {
            let store = app.state::<SyncStore>();
            match store.snapshot() {
                Ok(before) if before.automatic && before.passport.is_some() => {
                    if execute(&app, true, startup).is_ok() {
                        startup = false;
                    } else if store
                        .snapshot()
                        .is_ok_and(|after| after.queue != before.queue)
                    {
                        // A failed request or a deferred upload can change the status
                        // shown in an already open settings window.
                        let _ = app.emit_to("settings", "cloud-changed", ());
                    }
                }
                _ => startup = false,
            }
            std::thread::sleep(Duration::from_secs(60));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn utc_budget_survives_restart_logout_and_clock_reversal() {
        let mut q = Queue::default();
        for i in 0..4 {
            assert!(q.reserve(DAY + i * INTERVAL));
            q = serde_json::from_str(&serde_json::to_string(&q).unwrap()).unwrap();
        }
        q.clear_account();
        assert!(!q.reserve(DAY * 2 - 1));
        assert!(!q.reserve(DAY - 1));
        assert!(q.reserve(DAY * 2));
        q.completed(DAY * 2, false);
        q.completed(DAY * 2 + 60, true);
        assert_eq!(q.next, DAY * 2 + INTERVAL);
        assert!(!q.ready(q.next - 1, false));
        assert!(q.ready(q.next, false));
    }

    #[test]
    fn offline_backoff_and_retry_after() {
        let mut q = Queue::default();
        for delay in [
            60, 120, 240, 480, 960, 1920, 3840, 7680, 15360, 21600, 21600,
        ] {
            q.fail(DAY, None);
            assert_eq!(q.retry, DAY + delay);
        }
        q.fail(DAY, Some(3601));
        assert!(!q.ready(DAY + 3600, true));
        assert!(q.ready(DAY + 3601, true));
    }

    #[test]
    fn durable_twenty_day_batch_prioritizes_today() {
        let mut q = Queue::default();
        let today = NaiveDate::from_ymd_opt(2026, 12, 22).unwrap();
        q.pending = (0..45)
            .rev()
            .map(|i| today - chrono::Duration::days(i))
            .collect();
        let batch = q.batch(today);
        assert_eq!(batch.len(), 20);
        assert_eq!(batch[0], today);
        q.fail(DAY, None);
        let mut restored: Queue =
            serde_json::from_str(&serde_json::to_string(&q).unwrap()).unwrap();
        assert_eq!(restored.batch(today), batch);
        let sent = batch.iter().map(|d| (*d, Totals::default())).collect();
        restored.acknowledge(&sent, vec![today]);
        assert_eq!(restored.pending.len(), 44);
        restored.acknowledge(&sent, batch);
        assert_eq!(restored.pending.len(), 25);
        assert_eq!(restored.batch(today).len(), 20);
    }
}
