# ZERO MART · Maker Attribution & Brand Kit

独立可部署的极简作者归属站与品牌头像套件，视觉风格致敬金泰妍（TAEYEON）《Unspecial》预告图中的 **ZERO MART（제로마트）** 亚克力员工名牌。

## 目录结构

```text
zeromart-site/
├── index.html                   # 极简归属单页官网（含 3D 可翻转工牌彩蛋 & 归属小票）
├── styles.css                   # 样式表（零外部依赖）
├── main.js                      # 站点配置（账号/域名可在此一键修改）与中/英/韩三语切换
└── assets/
    ├── avatar-badge-1024.png    # 1:1 迷你工牌头像（已针对圆形裁切居中）
    ├── avatar-badge.svg         # 同款无损矢量源
    ├── avatar-emblem-1024.png   # 1:1 纯徽标钴蓝头像（适合小尺寸/圆头像）
    ├── avatar-emblem.svg        # 同款无损矢量源
    ├── banner-1500x500.png      # 1500×500 社交平台 / GitHub 主页横幅（含花岗岩台面彩蛋）
    ├── banner.svg               # 同款无损矢量源
    ├── badge-footer-528x88.png  # 泰蛋官网页脚版权挂件（高清 PNG）
    ├── badge-footer.svg         # 泰蛋官网页脚版权挂件（推荐优先用于网页）
    └── favicon.svg              # 网页标签页图标
```

## 部署架构与正式域名

- **部署方式**：将本目录 `zeromart-site/` 直接作为 **Cloudflare Pages** 独立纯静态项目的发布目录（无需构建命令、无框架依赖），也可直接上传至任意静态托管。
- **正式域名**：`https://zeromart.cc.cd`（同时服务 `https://www.zeromart.cc.cd`）。
- **关联泰蛋官网**：`https://taenggeu.zeromart.cc.cd`。

## 快速自定义

1. 打开 `main.js` 顶部的 `SITE_CONFIG` 集中修改域名、社交账号与邮箱（上线前如需更换个人展示邮箱，只需改这一处）：
   - `nameSpaced`: 工牌展示大字（当前为 `SIMON`）
   - `fullName`: `Simon Luo`
   - `attributionUrl`: 本站点正式域名 `https://zeromart.cc.cd`（用于生成给泰蛋官网页脚粘贴的 HTML）
   - `taenggeuUrl`: 泰蛋官网地址 `https://taenggeu.zeromart.cc.cd`
   - `accounts`: GitHub（`https://github.com/zeromart309`）与 Email（`mailto:zeromart309@gmail.com`）
2. 修改后无需构建，直接把整个 `zeromart-site/` 目录发布到 Pages 即可（所有静态资源均使用 `./assets/...` 相对路径，不依赖仓库其他目录）。

## 泰蛋官网页脚版权挂件接入

本仓库已将 `assets/badge-footer.svg` 复制到泰蛋官网静态资源目录 `site/public/assets/badge-footer.svg`（构建后原样输出为 `/assets/badge-footer.svg`），并在 `site/index.html`、`site/download.html`、`site/workshop.html`、`site/privacy.html` 的页脚中加入以下挂件（不带 `data-i18n`，避免触发翻译 key 缺失）：

```html
<a class="zeromart-credit" href="https://zeromart.cc.cd" target="_blank" rel="noopener noreferrer" aria-label="Made by ZERO MART · 사원 / DEV · SIMON">
  <img src="/assets/badge-footer.svg" width="180" height="30" alt="ZERO MART · 사원 SIMON" />
</a>
```
