use crate::AppState;
use tauri::{AppHandle, Manager};

pub const SYSTEM: &str = "system";

pub fn normalize_language(raw: &str) -> &str {
    match raw {
        "zh-CN" | "en" | "ko" | "ja" => raw,
        _ => SYSTEM,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Locale {
    Chinese,
    English,
    Korean,
    Japanese,
}

impl Locale {
    pub fn from_settings(language: &str) -> Self {
        match language {
            "zh-CN" => Self::Chinese,
            "en" => Self::English,
            "ko" => Self::Korean,
            "ja" => Self::Japanese,
            _ => from_preferred_languages(system_languages().iter().map(String::as_str)),
        }
    }
}

pub fn current_locale(app: &AppHandle) -> Locale {
    let language = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|settings| settings.language.clone())
        .unwrap_or_else(|_| SYSTEM.to_string());
    Locale::from_settings(&language)
}

fn from_preferred_languages<'a>(languages: impl IntoIterator<Item = &'a str>) -> Locale {
    languages
        .into_iter()
        .find_map(|tag| match tag.trim().split(['-', '_', '.', '@']).next()? {
            language if language.eq_ignore_ascii_case("zh") => Some(Locale::Chinese),
            language if language.eq_ignore_ascii_case("en") => Some(Locale::English),
            language if language.eq_ignore_ascii_case("ko") => Some(Locale::Korean),
            language if language.eq_ignore_ascii_case("ja") => Some(Locale::Japanese),
            _ => None,
        })
        .unwrap_or(Locale::Chinese)
}

#[cfg(target_os = "macos")]
fn system_languages() -> Vec<String> {
    objc2_foundation::NSLocale::preferredLanguages()
        .to_vec()
        .into_iter()
        .map(|language| language.to_string())
        .collect()
}

#[cfg(windows)]
fn system_languages() -> Vec<String> {
    use std::ptr::null_mut;
    use windows_sys::Win32::Globalization::{GetUserPreferredUILanguages, MUI_LANGUAGE_NAME};

    let (mut count, mut length) = (0, 0);
    // Windows returns a double-null-terminated list of UTF-16 locale names.
    unsafe {
        if GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &mut count, null_mut(), &mut length) == 0
        {
            return Vec::new();
        }
        let mut buffer = vec![0; length as usize];
        if GetUserPreferredUILanguages(
            MUI_LANGUAGE_NAME,
            &mut count,
            buffer.as_mut_ptr(),
            &mut length,
        ) == 0
        {
            return Vec::new();
        }
        buffer
            .split(|&unit| unit == 0)
            .take_while(|language| !language.is_empty())
            .map(String::from_utf16_lossy)
            .collect()
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
fn system_languages() -> Vec<String> {
    let messages_locale = ["LC_ALL", "LC_MESSAGES", "LANG"]
        .into_iter()
        .filter_map(|key| std::env::var(key).ok())
        .find(|value| !value.is_empty());
    let preferences = std::env::var("LANGUAGE").unwrap_or_default();
    preferences
        .split(':')
        .filter(|tag| !tag.is_empty())
        .map(str::to_string)
        .chain(messages_locale)
        .collect()
}

pub struct DesktopLabels {
    pub brand: &'static str,
    pub settings: &'static str,
    pub workshop: &'static str,
    pub settings_title: &'static str,
    pub workshop_title: &'static str,
    pub show: &'static str,
    pub hide: &'static str,
    lock_position: &'static str,
    unlock_position: &'static str,
    pub click_through: &'static str,
    #[cfg(windows)]
    pub restart_as_administrator: &'static str,
    pub check_for_updates: &'static str,
    pub cursor: &'static str,
    pub quit: &'static str,
}

impl DesktopLabels {
    pub fn for_locale(locale: Locale) -> Self {
        match locale {
            Locale::Chinese => Self {
                brand: "泰蛋",
                settings: "设置",
                workshop: "皮肤工坊",
                settings_title: "设置",
                workshop_title: "泰蛋皮肤工坊",
                show: "显示泰蛋",
                hide: "隐藏泰蛋",
                lock_position: "锁定位置",
                unlock_position: "解锁位置",
                click_through: "鼠标穿透",
                #[cfg(windows)]
                restart_as_administrator: "以管理员身份重启",
                check_for_updates: "检查更新",
                cursor: "泰蛋光标",
                quit: "退出泰蛋",
            },
            Locale::English => Self {
                brand: "TaenggeuPet",
                settings: "Settings",
                workshop: "Skin Workshop",
                settings_title: "Settings",
                workshop_title: "TaenggeuPet Skin Workshop",
                show: "Show TaenggeuPet",
                hide: "Hide TaenggeuPet",
                lock_position: "Lock position",
                unlock_position: "Unlock position",
                click_through: "Click-through",
                #[cfg(windows)]
                restart_as_administrator: "Restart as administrator",
                check_for_updates: "Check for updates",
                cursor: "Taenggeu cursor",
                quit: "Quit TaenggeuPet",
            },
            Locale::Korean => Self {
                brand: "탱그",
                settings: "설정",
                workshop: "스킨 공방",
                settings_title: "설정",
                workshop_title: "탱그 스킨 공방",
                show: "탱그 표시",
                hide: "탱그 숨기기",
                lock_position: "위치 잠금",
                unlock_position: "위치 잠금 해제",
                click_through: "클릭 통과",
                #[cfg(windows)]
                restart_as_administrator: "관리자 권한으로 다시 시작",
                check_for_updates: "업데이트 확인",
                cursor: "탱그 커서",
                quit: "탱그 종료",
            },
            Locale::Japanese => Self {
                brand: "テング",
                settings: "設定",
                workshop: "スキン工房",
                settings_title: "設定",
                workshop_title: "テングのスキン工房",
                show: "テングを表示",
                hide: "テングを隠す",
                lock_position: "位置をロック",
                unlock_position: "位置のロックを解除",
                click_through: "クリック透過",
                #[cfg(windows)]
                restart_as_administrator: "管理者として再起動",
                check_for_updates: "アップデートを確認",
                cursor: "テングカーソル",
                quit: "テングを終了",
            },
        }
    }

    pub fn position_lock_action(&self, position_locked: bool) -> &'static str {
        if position_locked {
            self.unlock_position
        } else {
            self.lock_position
        }
    }

    pub fn visibility(&self, pet_visible: bool) -> &'static str {
        if pet_visible {
            self.hide
        } else {
            self.show
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preferred_languages_choose_first_supported_primary_tag() {
        for (tags, expected) in [
            (vec!["fr-FR", "jA-jp", "en-GB"], Locale::Japanese),
            (vec!["ko_KR.UTF-8", "zh-Hant"], Locale::Korean),
            (vec!["eng", "en-GB"], Locale::English),
            (vec!["zh-Hant-TW", "en"], Locale::Chinese),
            (vec!["fr", "C.UTF-8"], Locale::Chinese),
            (vec![], Locale::Chinese),
        ] {
            assert_eq!(from_preferred_languages(tags), expected);
        }
    }

    #[test]
    fn tray_and_window_labels_use_the_expected_localized_names() {
        for (language, show, hide) in [
            ("zh-CN", "显示泰蛋", "隐藏泰蛋"),
            ("en", "Show TaenggeuPet", "Hide TaenggeuPet"),
            ("ko", "탱그 표시", "탱그 숨기기"),
            ("ja", "テングを表示", "テングを隠す"),
        ] {
            let labels = DesktopLabels::for_locale(Locale::from_settings(language));
            assert_eq!(labels.visibility(false), show);
            assert_eq!(labels.visibility(true), hide);
            assert_eq!(labels.settings_title, labels.settings);
            assert!(labels.workshop_title.contains(labels.workshop));
            for label in [show, hide, labels.quit, labels.workshop_title] {
                assert!(label.contains(labels.brand));
            }
        }
    }
}
