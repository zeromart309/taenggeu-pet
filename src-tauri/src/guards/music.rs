use std::{
    sync::{atomic::Ordering, mpsc, Mutex, OnceLock},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default, Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    playing: bool,
    title: String,
    artist: String,
    album: String,
    #[serde(skip)]
    app: String,
    is_taeyeon: bool,
}

// Match whole names, allowing the release suffixes supplied by music services.
fn album_index(track: &Track) -> Option<usize> {
    if !track.playing || !track.is_taeyeon {
        return None;
    }
    [&track.album, &track.title].into_iter().find_map(|field| {
        let name: String = field
            .to_lowercase()
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect();
        let name = name
            .strip_prefix("taeyeon")
            .or_else(|| name.strip_prefix("태연"))
            .unwrap_or(&name);
        let name = ["the6thminialbum", "single", "ep", "officialmv", "mv"]
            .iter()
            .find_map(|suffix| name.strip_suffix(suffix))
            .unwrap_or(name);
        match name {
            "lettertomyself"
            | "写给自己的信"
            | "寫給自己的信"
            | "나에게쓰는편지"
            | "내게쓰는편지"
            | "레터투마이셀프" => Some(0),
            "weekend" | "周末" | "週末" | "주말" | "위켄드" => Some(1),
            "unspecial" | "不特别" | "不特別" | "平凡" | "언스페셜" | "특별하지않은" => {
                Some(2)
            }
            _ => None,
        }
    })
}

#[derive(Default)]
struct Listening {
    last: Option<(usize, std::time::Instant)>,
}

impl Listening {
    fn sample(&mut self, next: &Track, now: std::time::Instant) -> Option<(usize, u64)> {
        let previous = self.last.take();
        let index = album_index(next)?;
        self.last = Some((index, now));
        let (prior, then) = previous?;
        let elapsed = now.duration_since(then);
        (prior == index && elapsed <= Duration::from_secs(5))
            .then_some((index, elapsed.as_millis() as u64))
    }
}

fn matches_name(value: &str) -> bool {
    value
        .split(|c: char| c != '_' && !c.is_alphanumeric())
        .any(|part| {
            part.eq_ignore_ascii_case("taeyeon")
                || matches!(
                    part,
                    "태연" | "김태연" | "金泰妍" | "泰妍" | "太妍" | "金太妍"
                )
        })
}

fn track(title: &str, artist: &str, album: &str, app: &str) -> Track {
    let clean = |s: &str| {
        s.trim()
            .chars()
            .filter(|c| {
                !c.is_control() && !matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
            })
            .take(160)
            .collect::<String>()
    };
    let (title, artist) = (clean(title), clean(artist));
    Track {
        playing: true,
        is_taeyeon: matches_name(&title) || matches_name(&artist),
        title,
        artist,
        album: clean(album),
        app: clean(app),
    }
}

#[derive(Default)]
pub struct MusicPlayback {
    track: Mutex<Track>,
    commands: OnceLock<mpsc::Sender<(MediaAction, mpsc::Sender<bool>)>>,
}

#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaAction {
    Previous,
    Toggle,
    Next,
}

// Serialize controls with polling on the monitor's WinRT-initialized thread.
#[tauri::command(async)]
pub fn control_media(app: AppHandle, action: MediaAction) -> Result<(), String> {
    let playback = app.state::<MusicPlayback>();
    let (tx, rx) = mpsc::channel();
    if enabled(&app)
        && playback
            .commands
            .get()
            .is_some_and(|c| c.send((action, tx)).is_ok())
        && rx.recv_timeout(Duration::from_secs(6)) == Ok(true)
    {
        Ok(())
    } else {
        Err("Media control unavailable".into())
    }
}

fn enabled(app: &AppHandle) -> bool {
    let state = app.state::<crate::AppState>();
    !state.paused.load(Ordering::Relaxed)
        && !crate::cursor::guards_active()
        && state
            .settings
            .lock()
            .is_ok_and(|s| s.music_headphones || s.audio_beat)
}

#[tauri::command]
pub fn get_music_playing(app: AppHandle, playback: tauri::State<'_, MusicPlayback>) -> Track {
    if enabled(&app) {
        playback.track.lock().unwrap().clone()
    } else {
        Track::default()
    }
}

pub fn start(app: AppHandle) {
    let (tx, commands) = mpsc::channel();
    if app.state::<MusicPlayback>().commands.set(tx).is_err() {
        return;
    }
    std::thread::spawn(move || {
        #[cfg(windows)]
        if unsafe {
            windows::Win32::System::WinRT::RoInitialize(
                windows::Win32::System::WinRT::RO_INIT_MULTITHREADED,
            )
        }
        .is_err()
        {
            return;
        }
        let playback = app.state::<MusicPlayback>();
        #[cfg(target_os = "macos")]
        let mut source = String::new();
        let mut refresh = false;
        let mut listening = Listening::default();
        #[cfg(windows)]
        let mut manager = None;
        loop {
            #[cfg(windows)]
            let poll = || {
                if manager.is_none() {
                    manager = SessionManager::RequestAsync().ok()?.join().ok();
                }
                read_track(manager.as_ref()?)
            };
            #[cfg(not(windows))]
            let poll = read_track;
            let next = enabled(&app)
                .then(poll)
                .flatten()
                .filter(|_| enabled(&app))
                .unwrap_or_default();
            #[cfg(target_os = "macos")]
            if next.playing || !enabled(&app) {
                source.clone_from(&next.app);
            }
            if let Some((index, ms)) = listening.sample(&next, std::time::Instant::now()) {
                app.state::<crate::usage::Usage>().count_album(index, ms);
            }
            app.state::<super::audio_beat::Monitor>()
                .update(next.playing);
            {
                let mut last = playback.track.lock().unwrap();
                if refresh || *last != next {
                    *last = next.clone();
                    drop(last);
                    let _ = app.emit_to("main", "taeng-music-playing", next);
                }
            }
            refresh = false;
            match commands.recv_timeout(Duration::from_secs(2)) {
                Ok((action, reply)) => {
                    let ok = enabled(&app) && {
                        #[cfg(windows)]
                        {
                            manager.as_ref().is_some_and(|m| control_windows(m, action))
                        }
                        #[cfg(target_os = "macos")]
                        {
                            control_mac(&source, action)
                        }
                        #[cfg(not(any(windows, target_os = "macos")))]
                        {
                            false
                        }
                    };
                    let _ = reply.send(ok);
                    if ok {
                        // Let the player publish changed metadata before the immediate poll.
                        std::thread::sleep(Duration::from_millis(180));
                        refresh = true;
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
    });
}

#[cfg(any(target_os = "macos", test))]
fn parse(bytes: &[u8]) -> Option<Track> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Session {
        playing: bool,
        title: Option<String>,
        artist: Option<String>,
        album: Option<String>,
        bundle_identifier: Option<String>,
        is_advertisement: Option<bool>,
    }
    let s: Session = serde_json::from_slice(bytes).ok()?;
    if !s.playing || s.is_advertisement == Some(true) {
        return None;
    }
    Some(track(
        s.title.as_deref().unwrap_or_default(),
        s.artist.as_deref().unwrap_or_default(),
        s.album.as_deref().unwrap_or_default(),
        s.bundle_identifier.as_deref().unwrap_or("NowPlaying"),
    ))
}

#[cfg(target_os = "macos")]
fn media_control() -> Option<std::path::PathBuf> {
    use std::path::PathBuf;
    [
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ]
    .into_iter()
    .chain(std::env::split_paths(
        &std::env::var_os("PATH").unwrap_or_default(),
    ))
    .filter(|dir| dir.is_absolute())
    .map(|dir| dir.join("media-control"))
    .find(|path| path.is_file())
}

#[cfg(target_os = "macos")]
fn control_mac(source: &str, action: MediaAction) -> bool {
    use std::process::Command;
    let (script, cli, key) = match action {
        MediaAction::Previous => ("previous track", "previous-track", 18),
        MediaAction::Toggle => ("playpause", "toggle-play-pause", 16),
        MediaAction::Next => ("next track", "next-track", 17),
    };
    let player = match source {
        "com.apple.Music" | "Music" => Some("Music"),
        "com.spotify.client" | "Spotify" => Some("Spotify"),
        _ => None,
    };
    if let Some(name) = player {
        let code = format!(
            r#"if application "{name}" is running then
            tell application "{name}" to {script}
        else
            error "Player stopped"
        end if"#
        );
        if run(Command::new("/usr/bin/osascript").args(["-e", &code]), 1500).is_some() {
            return true;
        }
    }
    if let Some(path) = media_control() {
        if run(Command::new(path).arg(cli), 1500).is_some() {
            return true;
        }
    }
    post_media_key(key)
}

#[cfg(target_os = "macos")]
fn post_media_key(key: isize) -> bool {
    use objc2_app_kit::{NSEvent, NSEventModifierFlags, NSEventType};
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPreflightPostEventAccess() -> bool;
        fn CGEventPost(tap: u32, event: *const std::ffi::c_void);
    }
    // Never prompt for event posting from a failed media control fallback.
    if !unsafe { CGPreflightPostEventAccess() } {
        return false;
    }
    objc2::rc::autoreleasepool(|_| {
        // NX_SUBTYPE_AUX_CONTROL_BUTTONS, down then up. High word is NX_KEYTYPE.
        for flags in [0xa00, 0xb00] {
            let Some(event) = NSEvent::otherEventWithType_location_modifierFlags_timestamp_windowNumber_context_subtype_data1_data2(
                NSEventType::SystemDefined, Default::default(),
                NSEventModifierFlags::from_bits_retain(flags), 0., 0, None, 8,
                (key << 16) | flags as isize, -1,
            ).and_then(|e| e.CGEvent()) else { return false };
            // SAFETY: retained CGEvent lives through the synchronous HID tap call.
            unsafe { CGEventPost(0, std::ptr::from_ref(&*event).cast()) };
        }
        true
    })
}

#[cfg(target_os = "macos")]
fn read_track() -> Option<Track> {
    use std::process::Command;
    let mut command = if let Some(path) = media_control() {
        let mut cmd = Command::new(path);
        cmd.arg("get");
        cmd
    } else {
        use objc2_app_kit::NSRunningApplication;
        use objc2_foundation::NSString;
        // Avoid launching an interpreter when neither scriptable player is running.
        let players = objc2::rc::autoreleasepool(|_| {
            ["com.apple.Music", "com.spotify.client"]
                .into_iter()
                .filter(|id| {
                    NSRunningApplication::runningApplicationsWithBundleIdentifier(
                        &NSString::from_str(id),
                    )
                    .count()
                        > 0
                })
                .collect::<Vec<_>>()
        });
        if players.is_empty() {
            return None;
        }
        let mut cmd = Command::new("/usr/bin/osascript");
        cmd.args(["-l", "JavaScript", "-e", include_str!("now_playing.js")])
            .args(players);
        cmd
    };
    parse(&run(&mut command, 1200)?)
}

#[cfg(target_os = "macos")]
fn run(command: &mut std::process::Command, timeout_ms: u64) -> Option<Vec<u8>> {
    use std::{io::Read, process::Stdio, time::Instant};
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    // Artwork can exceed pipe capacity. Drain concurrently and never forward it.
    let stdout = child.stdout.take()?;
    let (sender, reader) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if stdout.take(8 * 1024 * 1024).read_to_end(&mut bytes).is_ok() {
            let _ = sender.send(bytes);
        }
    });
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return if status.success() {
                    reader
                        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                        .ok()
                } else {
                    None
                }
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(25)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

#[cfg(windows)]
use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager as SessionManager;

#[cfg(windows)]
fn control_windows(manager: &SessionManager, action: MediaAction) -> bool {
    let Ok(session) = manager.GetCurrentSession() else {
        return false;
    };
    match action {
        MediaAction::Previous => session.TrySkipPreviousAsync(),
        MediaAction::Toggle => session.TryTogglePlayPauseAsync(),
        MediaAction::Next => session.TrySkipNextAsync(),
    }
    .and_then(|op| op.join())
    .unwrap_or(false)
}

#[cfg(windows)]
fn read_track(manager: &SessionManager) -> Option<Track> {
    use windows::Media::{
        Control::GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
        MediaPlaybackType,
    };
    let session_track =
        |session: windows::Media::Control::GlobalSystemMediaTransportControlsSession| {
            let info = session.GetPlaybackInfo().ok()?;
            let kind = info.PlaybackType().and_then(|value| value.Value()).ok();
            if info.PlaybackStatus().ok()? != Status::Playing
                || kind.is_some_and(|kind| kind != MediaPlaybackType::Music)
            {
                return None;
            }
            let app = session
                .SourceAppUserModelId()
                .unwrap_or_default()
                .to_string_lossy();
            let Ok(props) = session
                .TryGetMediaPropertiesAsync()
                .and_then(|op| op.join())
            else {
                return kind.is_some().then(|| track("", "", "", &app));
            };
            let artist = props.Artist().unwrap_or_default().to_string_lossy();
            let title = props.Title().unwrap_or_default().to_string_lossy();
            if kind.is_none() && artist.trim().is_empty() {
                return None;
            }
            let album = props.AlbumTitle().unwrap_or_default().to_string_lossy();
            Some(track(&title, &artist, &album, &app))
        };
    manager
        .GetCurrentSession()
        .ok()
        .and_then(session_track)
        .or_else(|| {
            manager
                .GetSessions()
                .ok()?
                .into_iter()
                .find_map(session_track)
        })
}

#[cfg(not(any(target_os = "macos", windows)))]
fn read_track() -> Option<Track> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actions() {
        for (value, expected) in [
            ("previous", MediaAction::Previous),
            ("toggle", MediaAction::Toggle),
            ("next", MediaAction::Next),
        ] {
            assert_eq!(
                serde_json::from_value::<MediaAction>(value.into()).unwrap(),
                expected
            );
        }
        assert!(serde_json::from_str::<MediaAction>(r#""playpause""#).is_err());
    }
    #[test]
    fn collaborations() {
        for name in [
            "feat. TaEyeOn",
            "태연 (TAEYEON)",
            "김태연",
            "太妍",
            "金太妍 (TAEYEON)",
            "金太妍、IU",
            "金泰妍、IU",
            "泰妍 & KEY",
        ] {
            assert!(track("", name, "", "").is_taeyeon)
        }
        assert!(track("INVU [TAEYEON]", "", "", "").is_taeyeon);
        for name in [
            "Taeyeong",
            "NotTaeyeon",
            "태연하다",
            "小泰妍",
            "小太妍",
            "金太妍粉丝",
            "taeyeon_fan",
        ] {
            assert!(!matches_name(name))
        }
    }
    #[test]
    fn media() {
        for invalid in [
            "null",
            "{}",
            r#"{"playing":false,"title":"TAEYEON"}"#,
            r#"{"playing":"true"}"#,
            r#"{"playing":true,"isAdvertisement":true}"#,
        ] {
            assert!(parse(invalid.as_bytes()).is_none())
        }
        let fixture = r#"{"playing":true,"title":" INVU\n","artist":"태연","album":" INVU - The 3rd Album ","bundleIdentifier":"com.spotify.client"}"#;
        let parsed = parse(fixture.as_bytes()).unwrap();
        assert_eq!(
            parsed,
            track("INVU", "태연", "INVU - The 3rd Album", "com.spotify.client")
        );
        let payload = serde_json::to_value(parsed).unwrap();
        assert_eq!(payload["album"], "INVU - The 3rd Album");
        assert!(payload.get("app").is_none());
        assert!(parse(br#"{"playing":true}"#).unwrap().album.is_empty());
    }
}

#[cfg(test)]
mod album_tests {
    use super::*;

    #[test]
    fn whole_album_or_song_by_taeyeon() {
        for (i, names) in [
            [
                "Letter To Myself - The 6th Mini Album",
                "写给自己的信",
                "寫給自己的信",
                "나에게 쓰는 편지",
            ],
            ["wEeKeNd - Single", "周末", "週末", "주말"],
            ["UNSPECIAL", "不特别", "不特別", "언스페셜"],
        ]
        .iter()
        .enumerate()
        {
            for name in names {
                assert_eq!(album_index(&track(name, "태연", "", "")), Some(i));
                assert_eq!(album_index(&track("song", "TAEYEON", name, "")), Some(i));
            }
        }
        assert_eq!(album_index(&track("Weekend", "other", "", "")), None);
        assert_eq!(album_index(&track("Last Weekend", "泰妍", "", "")), None);
    }

    #[test]
    fn ignore_pauses_track_changes_and_sleep() {
        let mut clock = Listening::default();
        let start = std::time::Instant::now();
        let mut sample =
            |s, name| clock.sample(&track(name, "太妍", "", ""), start + Duration::from_secs(s));
        assert_eq!(sample(0, "Weekend"), None);
        assert_eq!(sample(2, "Weekend"), Some((1, 2000)));
        assert_eq!(sample(4, ""), None);
        assert_eq!(sample(6, "Weekend"), None);
        assert_eq!(sample(8, "Unspecial"), None);
        assert_eq!(sample(60, "Unspecial"), None);
    }
}
