# ZERO MART

ZERO MART（제로마트）极简品牌静态站。纯 HTML / CSS / JavaScript，无框架与外部依赖，无需构建步骤。

## 目录结构

```text
zeromart-site/
├── index.html                 # 单页静态入口
├── styles.css                 # 样式表
├── main.js                    # 徽章悬停与翻转交互
└── assets/
    ├── favicon.svg            # 网页图标与品牌徽标
    ├── avatar-emblem.svg      # 钴蓝徽标矢量图
    ├── avatar-badge.svg       # 蓝白品牌徽章矢量图
    ├── banner.svg             # 品牌横幅矢量图
    └── badge-footer.svg       # 极简蓝白页脚徽标挂件
```

## 本地预览

在 `zeromart-site/` 目录下启动任意静态服务器，例如：

```sh
python3 -m http.server 8080
```

## 部署与域名

- **部署方式**：将 `zeromart-site/` 整个目录作为纯静态站点发布目录直接部署至 Cloudflare Pages（构建命令留空，输出目录即本目录），或上传至任意静态托管。
- **正式域名**：`https://www.zeromart.cc.cd`（另可访问 `https://zeromart-site.pages.dev`）。裸根域 `zeromart.cc.cd` 在 PSL 上属于 `cc.cd` 下的注册根，Cloudflare Pages 绑定根域要求 Zone 使用本账号 NS，故正式站采用 `www` 子域以避免迁移 NS 影响邮件解析。
