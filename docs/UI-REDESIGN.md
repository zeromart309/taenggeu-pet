# TaenggeuPet UI Redesign & Design System (`v050-ui-redesign`)

## 1. UI 诊断摘要

在本次改造前，应用各界面存在以下视觉与交互割裂：
1. **Token 分裂**：`src/settings-theme.css` 使用 `--desktop-*`（奶白 + 焦糖），而 `src/style.css` 的工坊使用独立的 `--ws-*`（偏亮黄 `#f4c94b`），缺少统一的圆角、动效曲线、毛玻璃层级与「紫海薰衣草紫」品牌点缀。
2. **桌宠浮层质感偏平**：`#context-menu` 为纯色矩形且无毛玻璃与进场动效，单选/复选菜单项缺少视觉指示器；`#permission-pill` 与 `#status-badge` 硬编码深色，不随系统明暗主题自适应；`.pet-input-feedback span` 按键气泡缺少键帽立体感。
3. **设置中心控件反馈不足**：`.settings-tabs` 为平铺网格且缺少当前页签浮起质感；`.settings-toggle input` 使用 `justify-items: end` 导致开关圆点无过渡动画；`.my-stats` 缺少独立数据卡片层级；`.my-trend` 趋势图柱体单调。
4. **工坊（TAENG-GEU STUDIO）**：顶栏与展台浮窗控制条缺少统一的毛玻璃与焦点态规范，滑块控件使用原生默认样式。

---

## 2. 品牌视觉气质与统一 Design System

结合 **金泰妍 / 泰蛋** 品牌调性，确立「克制高级、治愈温暖」的三色核心体系：

| 角色 | 浅色模式 (Light) | 深色模式 (Dark) | 用途说明 |
| :--- | :--- | :--- | :--- |
| **奶白蛋壳 (Base Surface)** | `#f5efe4` / `#fffdf8` | `#1c1613` / `#29211c` | 页面底色、分组卡片、浮窗表面 |
| **烤蛋焦糖 (Primary Accent)** | `#8f511b` / `#f7e6c4` | `#f0be74` / `rgba(240,190,116,0.18)` | 主操作按钮、开关激活态、重点强调 |
| **紫海薰衣草 (Secondary Accent)** | `#7b61b5` / `rgba(123,97,181,0.12)` | `#b49ee3` / `rgba(180,158,227,0.15)` | 焦点环、激活徽章、趋势图渐变、已装备指示点 |

### 核心基础 Tokens（定义于 `src/settings-theme.css`）

- **圆角尺度**：`--radius-xs: 6px`、`--radius-sm: 8px`、`--radius-md: 12px`、`--radius-lg: 16px`、`--radius-pill: 999px`
- **动效曲线与时长**：`--ease-out: cubic-bezier(0.22, 1, 0.36, 1)`、`--ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1)`、`--dur-fast: 140ms`、`--dur-base: 200ms`、`--dur-slow: 280ms`（在 `prefers-reduced-motion: reduce` 下自动归零）
- **毛玻璃与阴影**：`--glass-bg`、`--glass-bg-strong`、`--glass-highlight`（顶部 1px 内高光）、`--shadow-card`、`--shadow-menu`

---

## 3. 核心界面改造要点

### 3.1 桌宠浮层与按键气泡（`src/style.css`）
- **右键快捷菜单（`#context-menu`）**：升级为 macOS Sequoia 风格毛玻璃浮层（`backdrop-filter: blur(22px) saturate(165%)`、`border-radius: 14px`、`menu-pop-in` 轻量进场动画）；菜单标题增加焦糖-薰衣草渐变圆点；`menuitemradio` / `menuitemcheckbox` 通过纯 CSS `::after` 渲染薰衣草紫激活圆点/对勾，零 DOM 侵入。
- **权限提示胶囊（`#permission-pill`）与状态徽章（`#status-badge`）**：改为自适应明暗主题的毛玻璃胶囊。
- **按键/鼠标反馈气泡（`.pet-input-feedback span`）**：增加顶部内高光与底部键帽厚度阴影，组合键（`[data-chord="true"]`）使用薰衣草紫边框高亮。

### 3.2 设置中心（`settings.html`, `src/settings.css`）
- **品牌顶栏**：新增 `.settings-title-row` 与 `TAENG-GEU` 薰衣草紫徽章（保留 `#settings-title` 与 `#settings-error` 全部既有 ID）。
- **Sequoia 分段导航（`.settings-tabs`）**：选中态卡片化浮起并附带底部焦糖-薰衣草渐变指示条。
- **触感控件**：
  - `.settings-toggle input` 改用 `transform: translateX(16px)` + `--ease-spring` 实现丝滑弹簧拨动。
  - `.settings-range input` 统一自定义 5px 轨道与 16px 描边滑块。
  - `dialog.settings-update-dialog` 增加背景模糊与主操作按钮高亮。
- **「我的」标签页**：`.my-stats > div` 独立为 3 张统计卡片；`.my-trend-bar` 采用薰衣草紫到焦糖色的纵向渐变；`.my-achievement-progress` 统一样式化进度条。

### 3.3 皮肤工坊 TAENG-GEU STUDIO（`workshop.html`, `src/style.css`）
- 统一 `--ws-*` 令牌至奶白/焦糖/薰衣草紫双主题体系，展台背景加入克制的薰衣草紫环境光晕。
- `.ws-title` 新增 `STUDIO` 徽章（窄屏自动隐藏）；`.ws-control-pill` 增强毛玻璃饱和度与阴影层次；`.ws-slot-dot` 改用薰衣草紫指示已装备插槽；`.ws-range` 与设置中心保持一致手感。

---

## 4. 后续功能分支复用指南

后续合入 `v050-focus-reminders`、`v050-life-and-audio`、`v050-music-magic`、`v050-official-skins` 时，请直接复用以下约定：
1. **新增设置项**：使用 `.settings-section > h2` + `.settings-panel` + `.settings-row`（开关使用 `.settings-toggle`），自动获得统一卡片阴影、分割线与动画开关。
2. **新增浮窗/HUD/弹窗**：使用 `background: var(--glass-bg-strong); backdrop-filter: blur(20px) saturate(160%); border: 1px solid var(--desktop-border-strong); box-shadow: var(--glass-highlight), var(--shadow-menu);`。
3. **新增状态徽章或次级高亮**：优先使用 `--desktop-lavender-soft` + `--desktop-lavender-border` + `--desktop-lavender`，主操作按钮使用 `--desktop-accent`。
