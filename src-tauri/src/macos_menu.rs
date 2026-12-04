use crate::locale::Locale;
use tauri::menu::{
    AboutMetadata, Menu, PredefinedMenuItem as Item, Submenu, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Wry};

// Keep Tauri's default roles and shortcuts while supplying app-language labels.
pub fn localized_menu(app: &AppHandle, locale: Locale, brand: &str) -> tauri::Result<Menu<Wry>> {
    let [file, edit, view, window, help, about, services, hide, hide_others, quit, close, undo, redo, cut, copy, paste, select_all, fullscreen, minimize, maximize] =
        match locale {
            Locale::Chinese => [
                "文件",
                "编辑",
                "显示",
                "窗口",
                "帮助",
                "关于泰蛋",
                "服务",
                "隐藏泰蛋",
                "隐藏其他应用",
                "退出泰蛋",
                "关闭窗口",
                "撤销",
                "重做",
                "剪切",
                "复制",
                "粘贴",
                "全选",
                "切换全屏",
                "最小化",
                "缩放",
            ],
            Locale::English => [
                "File",
                "Edit",
                "View",
                "Window",
                "Help",
                "About TaenggeuPet",
                "Services",
                "Hide TaenggeuPet",
                "Hide Others",
                "Quit TaenggeuPet",
                "Close Window",
                "Undo",
                "Redo",
                "Cut",
                "Copy",
                "Paste",
                "Select All",
                "Toggle Full Screen",
                "Minimize",
                "Zoom",
            ],
            Locale::Korean => [
                "파일",
                "편집",
                "보기",
                "윈도우",
                "도움말",
                "탱그에 관하여",
                "서비스",
                "탱그 숨기기",
                "기타 가리기",
                "탱그 종료",
                "윈도우 닫기",
                "실행 취소",
                "다시 실행",
                "오려두기",
                "복사하기",
                "붙여넣기",
                "모두 선택",
                "전체 화면 전환",
                "최소화",
                "확대/축소",
            ],
            Locale::Japanese => [
                "ファイル",
                "編集",
                "表示",
                "ウインドウ",
                "ヘルプ",
                "TaenggeuPetについて",
                "サービス",
                "TaenggeuPetを隠す",
                "ほかを隠す",
                "TaenggeuPetを終了",
                "ウインドウを閉じる",
                "取り消す",
                "やり直す",
                "カット",
                "コピー",
                "ペースト",
                "すべてを選択",
                "フルスクリーンを切り替える",
                "しまう",
                "拡大／縮小",
            ],
        };
    let about_metadata = AboutMetadata {
        name: Some(brand.into()),
        version: Some(app.package_info().version.to_string()),
        copyright: app.config().bundle.copyright.clone(),
        authors: app
            .config()
            .bundle
            .publisher
            .clone()
            .map(|publisher| vec![publisher]),
        ..Default::default()
    };
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                brand,
                true,
                &[
                    &Item::about(app, Some(about), Some(about_metadata))?,
                    &Item::separator(app)?,
                    &Item::services(app, Some(services))?,
                    &Item::separator(app)?,
                    &Item::hide(app, Some(hide))?,
                    &Item::hide_others(app, Some(hide_others))?,
                    &Item::separator(app)?,
                    &Item::quit(app, Some(quit))?,
                ],
            )?,
            &Submenu::with_items(app, file, true, &[&Item::close_window(app, Some(close))?])?,
            &Submenu::with_items(
                app,
                edit,
                true,
                &[
                    &Item::undo(app, Some(undo))?,
                    &Item::redo(app, Some(redo))?,
                    &Item::separator(app)?,
                    &Item::cut(app, Some(cut))?,
                    &Item::copy(app, Some(copy))?,
                    &Item::paste(app, Some(paste))?,
                    &Item::select_all(app, Some(select_all))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                view,
                true,
                &[&Item::fullscreen(app, Some(fullscreen))?],
            )?,
            &Submenu::with_id_and_items(
                app,
                WINDOW_SUBMENU_ID,
                window,
                true,
                &[
                    &Item::minimize(app, Some(minimize))?,
                    &Item::maximize(app, Some(maximize))?,
                    &Item::separator(app)?,
                    &Item::close_window(app, Some(close))?,
                ],
            )?,
            &Submenu::with_id_and_items(app, HELP_SUBMENU_ID, help, true, &[])?,
        ],
    )
}
