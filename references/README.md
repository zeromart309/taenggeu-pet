# References 参考资料说明

本目录用于存放构建 `taenggeu-pet` 时对标参考的技术资料与源码克隆（`references/kurocat/` 已通过 `.gitignore` 忽略）。

## 1. KuroCat 上游源码（已拉取至 `references/kurocat/`）

重点对标文件索引：
- **3D 渲染与物理**：`references/kurocat/src/catEngine3d.ts`、`references/kurocat/src/keyboard3d.ts`、`references/kurocat/src/furShader3d.ts`
- **皮肤与配件系统**：`references/kurocat/src/catSkins.ts`、`references/kurocat/src/handoverLite/accessories.ts`
- **系统集成（Rust）**：
  - 窗口与多屏边界：`references/kurocat/src-tauri/src/lib.rs`、`macos_window.rs`、`windows_display.rs`
  - 全局输入监听：`references/kurocat/src-tauri/src/input_hook.rs`、`mac_keycodes.rs`、`trackpad.rs`
  - 隐私与降耗：`references/kurocat/src-tauri/src/privacy.rs`、`game_detect.rs`

## 2. 泰蛋（Taenggeu）官方视觉档案与基准（只读参考）

- 本地官方物料与研究记录：
  - `/Users/simon1uo/taengos/resource/staging/incoming/taenggeu-records/README.taenggeu.md`
  - `/Users/simon1uo/taengos/resource/staging/incoming/taenggeu-records/character-record.md`
- 已拉取至本地（已配置 `.gitignore` 忽略提交）的官方实拍/主视觉原图（来自 `@TAEYEONsmtown` & `@kakao_emoticon_`）：
  - `references/official-taenggeu/merch_details_1.jpg`（`TAENG-GEU-RU-RU` 15 周边全览：含 #1 墨镜烤蛋、#3 毛毯版、#14 30CM DOLL）
  - `references/official-taenggeu/pingu_key_visual_1.jpg` / `pingu_key_visual_2.jpg`（面部五官、泪痣与联名服装最高清基准）
  - `references/official-taenggeu/emoticon_pack_1.jpg`（`<탱그의 일상>` 全套官方表情语义参考）
  - `references/official-taenggeu/magnet_base_1.jpg`（奶黄锯齿裙边与底座参考）
- 已校准的 3D 角色设定见 [../docs/character-design-3d.md](../docs/character-design-3d.md)。
