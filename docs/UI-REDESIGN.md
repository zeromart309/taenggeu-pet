# TaenggeuPet 界面设计

## v0.10.0 候选 · 主设置第一批

设置窗口采用原生分组布局和暖奶油色。侧栏选中态使用浅色底，设置行以细线分隔，减少叠层阴影。明暗色和跟随系统都沿用现有主题选择。样式限定在设置窗口，桌宠和工坊沿用原设计。

- **组件选择**。保留原生 TypeScript、按钮、开关、范围输入和原有保存逻辑。用 [Web Awesome](https://webawesome.com/docs) 按需加载复杂组件。现有页面直接操作 DOM，迁移 [Base UI](https://base-ui.com/react/overview/about) 需要引入 React 并重新划分状态所有权，首批无需这一成本。
- **音色选择**。`src/app/settingsSegments.ts` 从现有选项生成单选组，选中后沿用原生 change 事件。恢复偏好时从原控件同步，切换语言时原位更新文案。受[浏览器支持范围](https://webawesome.com/docs/resources/browser-support)限制，缺少所需能力或加载失败时继续使用原生下拉框。
- **验证**。四语、浅色和深色、紧凑窗口、方向键切换音色、音效关闭后隐藏从属项、音量重置、Mac 原生窗口。Windows 实机需另验。首批不动账号、卡片、权限和同步协议。

## v0.10.0 候选 · 五页与通行证

- **导航**。按 ⌘ / Ctrl + K 搜索当前语言下的设置，方向键选项，回车定位并展开对应分组。搜索不读取表单值。
- **我的泰蛋**。名称属于泰蛋，可使用默认名。创建时可跳过邮箱，登录只需私密口令。补绑邮箱需验证，重签后须保存新口令。公开编号由既有用户 ID 去除前缀并转为大写得到，保留全部 24 位，无需迁移。
- **通行证图片**。游客仅显示「待解锁」，点击进入登录引导。公开 ID 和邮箱无法用于登录。成员可保存 1272 × 800 PNG，卡面仅展示公开编号、泰蛋名称与头像、日期和精选徽章。领证日按 UTC 计作第 1 天。缺少领证时间时只标制卡日期。直接展示奶油底细金边卡片，悬停时轻微倾斜，移出复位，减少动态效果时保持静态。邮件展示卡沿用独立静态模板。私密口令卡不可分享。
- **成就**。默认展示全部成就，标题旁只显示解锁数量。编号、插画和状态构成卡面。详情沿用卡面色调，点击两侧箭头或按左右方向键可在当前列表内循环查看。未解锁卡保留进度或隐藏提示，隐藏未解锁皮肤名，已解锁卡可按权益选择在通行证上展示或试穿。列表各行等高，详情卡使用统一尺寸，打开时先聚焦标题。
- **操作反馈**。弹窗内的提示随弹窗关闭，普通提示显示 3.2 秒，错误显示 6 秒，悬停或键盘聚焦时暂停，可随时关闭。只使用已翻译文案，不显示接口原始响应。输入校验和未保存口令提醒留在表单。卡片打开、左右翻页与关闭分别用 215、175、120 毫秒，系统开启减少动态效果时直接切换。
- **其他页面**。使用统计保留关闭前的历史。外观图库沿用原有权限与场景，支持键盘选择。当前外观、皮肤图库和成就奖励中的未解锁皮肤只显示剪影。互动提供音色试听。系统页收起高级选项。沿用原生表单绑定，分段控件支持原生回退。
- **回归**。对中文、英文、韩文、日文的五页分别检查浅色和深色下的 375、860、1180 像素宽度。macOS 检查原生窗口。账号与导图使用独立 PassportDEV 模拟数据。

以下保留 v0.5.0 的设计记录。

## 1. 设计定调：风格 D（现代奶油微拟物治愈风）

参考 **Nintendo / Spirit City / 软萌手账** 的温暖治愈调性，确立「奶油温润、焦糖微立体、暖蛋黄点缀」的统一视觉语言，全面覆盖设置中心、皮肤工坊（TAENG-GEU STUDIO）、桌宠右键菜单、HUD 胶囊与键鼠气泡。

---

## 2. 色彩与微拟物 Design Tokens（定义于 `src/settings-theme.css`）

### 2.1 明暗双主题核心色板

| 角色 | 浅色主题 (Light 默认主打) | 深色主题 (Dark 温暖深焙可可) | 用途说明 |
| :--- | :--- | :--- | :--- |
| **页面底色 (`--desktop-bg`)** | `#fffaf2`（暖奶油白） | `#1f1a17`（深焙可可） | 页面主背景 |
| **侧栏/次级区 (`--desktop-bg-elevated`)** | `#fdf2df`（柔奶黄） | `#28211d`（焦糖炭棕） | 左侧胶囊导航栏、工坊侧栏、趋势图槽底 |
| **卡片与控件 (`--desktop-panel`)** | `#ffffff`（纯白） | `#302823`（暖可可卡片） | 分组卡片、统计卡片、弹窗、按钮表面 |
| **温润边框 (`--desktop-border` / `--desktop-border-strong`)** | `#f0e2cc` / `#e7d3b4` | `#443831` / `#56473e` | `1.5px solid` 卡片描边与 `1.5px dashed` 手账分隔线 |
| **主文字 / 次级文字 (`--desktop-text` / `--desktop-muted`)** | `#3e3128` / `#7c6655` | `#fbf3e8` / `#c4b09d` | 暖可可深棕主文与柔和拿铁次级文 |
| **暖蛋黄强调 (`--desktop-accent` / `--desktop-accent-lip`)** | `#f59e0b` / `#d97706` | `#fbbf24` / `#b45309` | 开关激活态、滑块描边、主操作按钮微立体底边 |
| **焦糖琥珀 (`--desktop-caramel` / `--desktop-caramel-soft`)** | `#b45309`（字 `#92400e`）/ `#fdf2df` | `#fbbf24`（字 `#fcd34d`）/ `rgba(251,191,36,0.14)` | 胶囊徽章、链接、选中态高亮、趋势图渐变 |

### 2.2 圆角、微立体阴影与触感反馈

- **大圆角尺度**：`--radius-xs: 8px`、`--radius-sm: 12px`、`--radius-md: 14px`、`--radius-lg: 18px`、`--radius-xl: 20px`、`--radius-pill: 999px`
- **微立体底部投影**：
  - 控件常态：`--shadow-control: 0 2px 0 #f0e2cc`（深色 `#15110f`）
  - 控件悬停：`--shadow-control-active: 0 3px 0 #e7d3b4`（深色 `#120e0c`）
  - 卡片投影：`--shadow-card: 0 3px 0 #f0e2cc, 0 8px 20px rgba(62, 49, 40, 0.05)`
  - 菜单/弹窗：`--shadow-menu: 0 4px 0 #e7d3b4, 0 14px 32px rgba(62, 49, 40, 0.14)`
  - 按下触感：`:active` 触发 `transform: translateY(1px)` 并收窄底部投影至 `1px`
- **动效曲线**：`--ease-out: cubic-bezier(0.22, 1, 0.36, 1)`、`--ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1)`（在 `prefers-reduced-motion: reduce` 下时长归零）。

---

## 3. 核心界面改造要点

### 3.1 设置中心（`settings.html`, `src/settings.css`, `src/camera-selector.css`）
- **左侧软萌胶囊导航**：桌面端（`>= 720px`）`#settings-controls` 采用两栏布局，`.settings-tabs` 固定于左侧 `196px` 软奶黄虚线边框容器内，选中页签呈纯白微立体卡片配暖深棕 `#3e3128` 文字（深色为暖蛋黄 `#fbbf24`）与微立体底边；窄屏自动折叠为顶部胶囊网格。
- **顶部标题与徽章**：保留 `#settings-title` 与 `#settings-error`，`.settings-header` 采用 `1.5px dashed` 虚线底边分隔，`.settings-brand-tag`（`TAENG-GEU`）与版本胶囊使用柔和奶油焦糖胶囊（`#fdf2df` 底 + `#92400e` 字）。
- **手账卡片与控件**：`.settings-panel` 为 `18px` 圆角纯白卡片，行间使用 `1px dashed` 柔暖虚线分隔；`.settings-toggle input` 与 `.settings-range input` 采用圆润微立体开关/滑块；主要操作按钮使用暖蛋黄 `#f59e0b` 微立体质感。
- **「我的」标签页**：`.my-stats > div` 3 列数据卡片独立成卡并支持悬停轻浮；`.my-trend-track` 与 `.my-trend-bar` 采用圆润胶囊柱体与暖蛋黄-焦糖渐变；`.my-achievement-progress` 统一样式化渐变进度条。

### 3.2 皮肤工坊 TAENG-GEU STUDIO（`workshop.html`, `src/style.css`）
- 全面同步 `--ws-*` 令牌至风格 D 双主题体系；顶栏与左右侧栏使用 `1.5px dashed` 暖棕虚线分隔。
- 展台画布（`.ws-canvas-host`）包裹 `20px` 圆角虚线手账画框与暖蛋黄柔光舞台；顶部 `.ws-control-pill` 浮窗、`.ws-slot-tab` 插槽胶囊、`.ws-expr-btn` 表情试戴按钮、`.ws-tint-card` 配色卡片、`.ws-swatch` 色盘圆点与 `.ws-range` 滑块均具备大圆角与 `translateY(1px)` 按压触感反馈。

### 3.3 桌宠右键菜单、HUD 胶囊与键鼠气泡（`src/style.css`）
- **右键菜单（`#context-menu`）**：`18px` 圆角奶油卡片、`1.5px solid` 温润边框、虚线分组分隔（`.menu-sep`）、弹簧进场动效（`menu-pop-in`）；「设置」项与单选/复选激活项均使用柔蛋黄底色与焦糖棕高亮。
- **HUD 胶囊（`#permission-pill`, `#status-badge`）**：圆润胶囊造型搭配焦糖暖边框与微立体投影、弹性入场动画。
- **键鼠反馈气泡（`.pet-input-feedback span`）**：键帽微立体高光与底部投影，组合键（`[data-chord="true"]`）以暖蛋黄描边高亮。
- **3D 拖拽保护**：完整保留 `7a79369` 的 `.pet-stage-host` / `#pet-canvas-3d` 拖拽光标与命中逻辑。

---

## 4. 后续功能分支复用指南

1. **新增设置项**：使用 `.settings-section > h2` + `.settings-panel` + `.settings-row`（开关使用 `.settings-toggle`），自动继承 `18px` 奶油卡片、虚线分割与微立体控件。
2. **新增浮窗/HUD/弹窗**：使用 `background: var(--glass-bg-strong); border: 1.5px solid var(--desktop-border-strong); border-radius: var(--radius-lg); box-shadow: var(--glass-highlight), var(--shadow-menu);`。
3. **新增状态徽章或主操作按钮**：状态徽章/次级高亮使用 `--desktop-caramel-soft` + `--desktop-caramel-border` + `--desktop-caramel-ink`；主操作按钮使用 `--desktop-accent` + `--desktop-accent-ink` + `0 2px 0 var(--desktop-accent-lip)`。
