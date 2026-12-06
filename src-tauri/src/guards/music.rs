use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct MusicPlayback(AtomicBool);

#[tauri::command]
pub fn get_music_playing(playback: tauri::State<'_, MusicPlayback>) -> bool {
    playback.0.load(Ordering::Relaxed)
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
            let enabled = || {
                app.state::<crate::AppState>()
                    .settings
                    .lock()
                    .is_ok_and(|settings| settings.music_headphones)
            };
            let playing = enabled() && music_playing() && enabled();
            if playback.0.swap(playing, Ordering::Relaxed) != playing {
                let _ = app.emit_to("main", "taeng-music-playing", playing);
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    });
}

#[cfg(target_os = "macos")]
fn music_playing() -> bool {
    const SCRIPT: &str = r#"
        if application id "com.apple.Music" is not running then return false
        with timeout of 2 seconds
            tell application id "com.apple.Music" to return player state is playing
        end timeout
    "#;
    std::process::Command::new("/usr/bin/osascript")
        .args(["-e", SCRIPT])
        .output()
        .is_ok_and(|output| {
            output.status.success()
                && std::str::from_utf8(&output.stdout).is_ok_and(|value| value.trim() == "true")
        })
}

#[cfg(windows)]
fn music_playing() -> bool {
    use windows::Media::{
        Control::{
            GlobalSystemMediaTransportControlsSessionManager as Manager,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
        },
        MediaPlaybackType,
    };

    let Ok(sessions) = Manager::RequestAsync()
        .and_then(|op| op.join())
        .and_then(|manager| manager.GetSessions())
    else {
        return false;
    };
    sessions.into_iter().any(|session| {
        let Ok(info) = session.GetPlaybackInfo() else {
            return false;
        };
        info.PlaybackStatus()
            .is_ok_and(|status| status == Status::Playing)
            && info
                .PlaybackType()
                .and_then(|value| value.Value())
                .is_ok_and(|kind| kind == MediaPlaybackType::Music)
    })
}

#[cfg(not(any(target_os = "macos", windows)))]
fn music_playing() -> bool {
    false
}
