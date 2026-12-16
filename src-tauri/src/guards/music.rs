use std::{
    sync::{atomic::Ordering, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default, Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    playing: bool,
    title: String,
    artist: String,
    app: String,
    is_taeyeon: bool,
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

fn track(title: &str, artist: &str, app: &str) -> Track {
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
        app: clean(app),
    }
}

#[derive(Default)]
pub struct MusicPlayback(Mutex<Track>);

fn enabled(app: &AppHandle) -> bool {
    let state = app.state::<crate::AppState>();
    !state.paused.load(Ordering::Relaxed)
        && !crate::cursor::guards_active()
        && state.settings.lock().is_ok_and(|s| s.music_headphones || s.audio_beat)
}

#[tauri::command]
pub fn get_music_playing(app: AppHandle, playback: tauri::State<'_, MusicPlayback>) -> Track {
    if enabled(&app) {
        playback.0.lock().unwrap().clone()
    } else {
        Track::default()
    }
}

pub fn start(app: AppHandle) {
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
        loop {
            let next = enabled(&app)
                .then(read_track)
                .flatten()
                .filter(|_| enabled(&app))
                .unwrap_or_default();
            app.state::<super::audio_beat::Monitor>().update(next.playing);
            {
                let mut last = playback.0.lock().unwrap();
                if *last != next {
                    *last = next.clone();
                    drop(last);
                    let _ = app.emit_to("main", "taeng-music-playing", next);
                }
            }
            std::thread::sleep(Duration::from_secs(2));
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
        s.bundle_identifier.as_deref().unwrap_or("NowPlaying"),
    ))
}

#[cfg(target_os = "macos")]
fn read_track() -> Option<Track> {
    use std::{
        io::Read,
        process::{Command, Stdio},
        time::Instant,
    };
    // System session includes browsers, QQMusic and NeteaseMusic when they publish metadata.
    let mut command = if let Some(path) = [
        "/opt/homebrew/bin/media-control",
        "/usr/local/bin/media-control",
    ]
    .into_iter()
    .find(|p| std::path::Path::new(p).is_file())
    {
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
            let _ = sender.send(parse(&bytes));
        }
    });
    let deadline = Instant::now() + Duration::from_millis(1200);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return if status.success() {
                    reader
                        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                        .ok()
                        .flatten()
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
fn read_track() -> Option<Track> {
    use windows::Media::{
        Control::{
            GlobalSystemMediaTransportControlsSessionManager as Manager,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
        },
        MediaPlaybackType,
    };
    let manager = Manager::RequestAsync().ok()?.join().ok()?;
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
                return kind.is_some().then(|| track("", "", &app));
            };
            let artist = props.Artist().unwrap_or_default().to_string_lossy();
            let title = props.Title().unwrap_or_default().to_string_lossy();
            if kind.is_none() && artist.trim().is_empty() {
                return None;
            }
            Some(track(&title, &artist, &app))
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
            assert!(track("", name, "").is_taeyeon)
        }
        assert!(track("INVU [TAEYEON]", "", "").is_taeyeon);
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
        let fixture = r#"{"playing":true,"title":" INVU\n","artist":"태연","bundleIdentifier":"com.spotify.client"}"#;
        assert_eq!(
            parse(fixture.as_bytes()).unwrap(),
            track("INVU", "태연", "com.spotify.client")
        );
    }
}
