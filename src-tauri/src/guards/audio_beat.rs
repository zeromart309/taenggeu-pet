//! Only derived measurements leave this worker. No timers run between songs.
use std::{
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};

#[derive(Clone, Copy, serde::Serialize)]
struct Pulse {
    bpm: f32,
    energy: f32,
    beat: bool,
}

struct Analyzer {
    alpha: f32,
    low: f32,
    sum: f32,
    frames: usize,
    block: usize,
    history: [f32; 60],
    tick: usize,
    last: Option<usize>,
    previous: f32,
    pulse: Pulse,
}
impl Analyzer {
    fn new(rate: u32) -> Self {
        Self {
            alpha: 1.0 - (-std::f32::consts::TAU * 180.0 / rate.max(1) as f32).exp(),
            low: 0.,
            sum: 0.,
            frames: 0,
            block: (rate / 100).max(1) as usize,
            history: [0.; 60],
            tick: 0,
            last: None,
            previous: 0.,
            pulse: Pulse {
                bpm: 100.,
                energy: 0.,
                beat: false,
            },
        }
    }
    // 10 ms bins keep timing independent of HAL and WASAPI packet boundaries.
    fn feed(&mut self, samples: &[f32]) {
        for &v in samples {
            let v = if v.is_finite() { v.clamp(-1., 1.) } else { 0. };
            self.low += self.alpha * (v - self.low);
            self.sum += self.low * self.low;
            self.frames += 1;
            if self.frames != self.block {
                continue;
            }
            let rms = (self.sum / self.frames as f32).sqrt();
            self.frames = 0;
            self.sum = 0.;
            let mean = self.history.iter().sum::<f32>() / 60.;
            self.history[self.tick % 60] = rms;
            let elapsed = self.last.map(|t| self.tick - t);
            if rms > (mean * 1.65).max(0.004)
                && rms > self.previous * 1.35
                && elapsed.is_none_or(|n| n >= 35)
            {
                if let Some(n @ 35..=95) = elapsed {
                    let target = (6000. / n as f32).clamp(65., 165.);
                    self.pulse.bpm += 0.35 * (target - self.pulse.bpm);
                }
                self.last = Some(self.tick);
                self.pulse.beat = true;
            }
            self.pulse.energy = (rms * 4.).min(1.).max(self.pulse.energy * 0.93);
            self.previous = rms;
            self.tick += 1;
        }
    }
    fn take(&mut self) -> Pulse {
        let p = self.pulse;
        self.pulse.beat = false;
        p
    }
}

type Status = &'static str;
type Shared = Arc<Mutex<Status>>;
enum Event {
    Playing(bool),
    QuietPreview(bool),
    Disabled,
    Stop,
}

pub struct Monitor {
    tx: mpsc::Sender<Event>,
    status: Shared,
    worker: Mutex<Option<thread::JoinHandle<()>>>,
}
#[tauri::command]
pub fn audio_beat_status(state: tauri::State<'_, Monitor>) -> String {
    state.status.lock().unwrap().to_string()
}
impl Monitor {
    pub fn update(&self, playing: bool) {
        let _ = self.tx.send(Event::Playing(playing));
    }
    pub fn preview(&self, quiet: bool) {
        let _ = self.tx.send(Event::QuietPreview(quiet));
    }
    pub fn disable(&self) {
        let _ = self.tx.send(Event::Disabled);
    }
    pub fn stop(&self) {
        let _ = self.tx.send(Event::Stop);
        if let Some(worker) = self.worker.lock().unwrap().take() {
            let _ = worker.join();
        }
    }
    pub fn start(app: AppHandle) -> Self {
        let (tx, rx) = mpsc::channel();
        let status = Arc::new(Mutex::new("idle"));
        let shared = status.clone();
        let worker = thread::Builder::new()
            .name("audio-beat".into())
            .spawn(move || {
                let report = |value: Status| {
                    let mut old = shared.lock().unwrap();
                    if *old != value {
                        *old = value;
                        drop(old);
                        let _ = app.emit_to("settings", "taeng-beat-status", value);
                    }
                };
                let mut blocked = false;
                let mut stream = None;
                let mut last_signal = Instant::now();
                let mut sent = Instant::now();
                let mut playing = false;
                let mut quiet_preview = false;
                loop {
                    let event = if stream.is_some() {
                        rx.recv_timeout(Duration::from_millis(20))
                    } else {
                        rx.recv().map_err(|_| mpsc::RecvTimeoutError::Disconnected)
                    };
                    match event {
                        Ok(Event::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
                        Ok(Event::Playing(v)) => playing = v,
                        Ok(Event::QuietPreview(v)) => quiet_preview = v,
                        Ok(Event::Disabled) => {
                            stream = None;
                            blocked = false;
                            report("idle");
                            continue;
                        }
                        Err(mpsc::RecvTimeoutError::Timeout) => {}
                    }
                    let state = tauri::Manager::state::<crate::AppState>(&app);
                    let enabled = state.settings.lock().is_ok_and(|s| s.audio_beat);
                    if quiet_preview || !playing || !enabled || crate::reminders_muted(state) {
                        stream = None;
                        if !enabled || cfg!(windows) {
                            blocked = false;
                        }
                        if !blocked {
                            report("idle");
                        }
                        continue;
                    }
                    if blocked {
                        continue;
                    }
                    if stream.is_none() {
                        match platform::Stream::open() {
                            Ok(s) => {
                                last_signal = Instant::now();
                                stream = Some((Analyzer::new(s.rate()), s));
                            }
                            Err(reason) => {
                                report(reason);
                                blocked = true;
                                continue;
                            }
                        }
                    }
                    let Some((analyzer, source)) = stream.as_mut() else {
                        continue;
                    };
                    let previous_tick = analyzer.tick;
                    if source.read(analyzer).is_err() {
                        stream = None;
                        report("unavailable");
                        blocked = cfg!(target_os = "macos");
                        continue;
                    }
                    // A disconnected or silent endpoint may return no packets at all.
                    if analyzer.tick != previous_tick && analyzer.pulse.energy > 0.001 {
                        last_signal = Instant::now();
                        report("active");
                        if analyzer.pulse.beat || sent.elapsed() >= Duration::from_millis(55) {
                            let _ = app.emit_to("main", "taeng-audio-beat", analyzer.take());
                            sent = Instant::now();
                        }
                    } else if last_signal.elapsed() > Duration::from_secs(4) {
                        // macOS can deliver zero-filled buffers after a refusal.
                        report("silent");
                    }
                }
            })
            .ok();
        if worker.is_none() {
            *status.lock().unwrap() = "unavailable";
        }
        Self {
            tx,
            status,
            worker: Mutex::new(worker),
        }
    }
}

#[cfg(target_os = "windows")]
#[path = "wasapi.rs"]
mod platform;

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use std::ffi::c_void;
    extern "C" {
        fn beat_open(rate: *mut u32, error: *mut i32) -> *mut c_void;
        fn beat_read(t: *mut c_void, out: *mut f32, limit: u32) -> u32;
        fn beat_close(t: *mut c_void);
    }
    pub struct Stream(*mut c_void, u32);
    impl Stream {
        pub fn open() -> Result<Self, Status> {
            let (mut rate, mut error) = (0, 0);
            let ptr = unsafe { beat_open(&mut rate, &mut error) };
            if ptr.is_null() {
                Err(match error {
                    1 => "unsupported",
                    2 => "permission_denied",
                    _ => "unavailable",
                })
            } else {
                Ok(Self(ptr, rate))
            }
        }
        pub fn rate(&self) -> u32 {
            self.1
        }
        pub fn read(&self, a: &mut Analyzer) -> Result<(), ()> {
            let mut samples = [0.; 8192];
            let n = unsafe { beat_read(self.0, samples.as_mut_ptr(), samples.len() as u32) };
            a.feed(&samples[..n as usize]);
            Ok(())
        }
    }
    impl Drop for Stream {
        fn drop(&mut self) {
            unsafe { beat_close(self.0) }
        }
    }
}
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
mod platform {
    use super::*;
    pub struct Stream;
    impl Stream {
        pub fn open() -> Result<Self, Status> {
            Err("unsupported")
        }
        pub fn rate(&self) -> u32 {
            0
        }
        pub fn read(&self, _: &mut Analyzer) -> Result<(), ()> {
            Err(())
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn silence_and_invalid_samples() {
        let mut a = Analyzer::new(44100);
        a.feed(&[]);
        a.feed(&[f32::NAN, f32::INFINITY, f32::NEG_INFINITY]);
        a.feed(&[0.; 44100]);
        assert!(!a.pulse.beat);
        assert_eq!(a.pulse.energy, 0.);
        assert_eq!(a.pulse.bpm, 100.);
    }
    #[test]
    fn kick_train_converges_across_packets() {
        for rate in [44100, 48000] {
            let mut a = Analyzer::new(rate);
            let kick: Vec<_> = (0..rate / 2)
                .map(|n| {
                    if n < rate / 16 {
                        (std::f32::consts::TAU * 70. * n as f32 / rate as f32).sin() * 2.
                    } else {
                        0.
                    }
                })
                .collect();
            for _ in 0..14 {
                let mut beats = 0;
                for packet in kick.chunks(317) {
                    a.feed(packet);
                    let p = a.take();
                    assert!((0.0..=1.0).contains(&p.energy));
                    if p.beat {
                        assert!(p.energy > 0.);
                        beats += 1;
                    }
                }
                assert_eq!(beats, 1);
            }
            assert!((a.pulse.bpm - 120.).abs() < 0.2);
        }
    }
}
