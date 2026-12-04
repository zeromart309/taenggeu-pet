# TaenggeuPet v0.1.0+ 发布手册

TaenggeuPet 从 `v0.1.0` 开始独立编号和分发。旧 `taenggeu`、`taenggeu-web`、`taenggeu-releases` 的版本、站点和安装包属于各自仓库。本仓库的 GitHub Actions 工作流用于手动构建和收集 artifacts。公开下载页和更新清单位于 Cloudflare Pages，安装包位于 Cloudflare R2。

- 官网固定为 `https://taenggeu-pet.pages.dev/`，公开下载页为同域的 `/download`。已发出的 `/download.html` 由 Pages 重定向到 `/download`。
- 桌面端与下载页共用 `/releases/latest.json`。带部署 ID 的 Pages 地址用于预览验收，应用与清单始终引用正式域名。
- 安装包保存在私有桶 `taenggeu-pet-releases`，通过官网同域的 `/api/download?file=…` 分发。正式发布后保留原文件和 SHA-256，修订安装包时递增版本号。

## 1. 构建并整理安装包

在仓库根目录安装锁定依赖。确认 `package.json`、`src-tauri/tauri.conf.json` 和 `src-tauri/Cargo.toml` 的版本一致。每次构建使用空的 `release-assets/` 暂存目录，避免把旧版安装包收进新版清单。

在 macOS 上，单架构本地试包使用 `APPLE_SIGNING_IDENTITY='-' pnpm tauri build --bundles app,dmg`。正式发布使用 Universal 包，ad-hoc 签名和 Gatekeeper 行为见下方验收章节。[Tauri macOS 签名](https://tauri.app/distribute/sign/macos/)

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
APPLE_SIGNING_IDENTITY='-' pnpm tauri build --target universal-apple-darwin --bundles app,dmg

mkdir -p release-assets
bundle=src-tauri/target/universal-apple-darwin/release/bundle
prefix=TaenggeuPet-0.1.0-macos-universal
cp "$bundle"/dmg/*.dmg "release-assets/$prefix.dmg"
tar -czf "release-assets/$prefix.app.tar.gz" -C "$bundle/macos" TaenggeuPet.app
```

Tauri 将 `.app` 和 `.dmg` 分别写入 `src-tauri/target/[target/]release/bundle/macos/` 和 `bundle/dmg/`。上面的 `tar` 命令从 `.app` 生成更新页使用的归档，并保存到 `release-assets/`。归档应保留顶层 `TaenggeuPet.app`。

在 Windows x64（含 Rust MSVC 工具链）运行以下命令。收集 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/*-setup.exe`，重命名为 `TaenggeuPet-0.1.0-x64-setup.exe` 并汇总到同一暂存目录。

```powershell
pnpm tauri build --target x86_64-pc-windows-msvc --bundles nsis
```

## 2. 生成更新清单

```sh
node scripts/generate-release-manifest.mjs \
  --version 0.1.0 --dir release-assets \
  --out release-assets/latest.json \
  --base-url 'https://taenggeu-pet.pages.dev/api/download?file=' \
  --release-url 'https://taenggeu-pet.pages.dev/download' \
  --notes 'TaenggeuPet 首个独立版本' --write-checksums
```

默认输出到 `site/public/releases/latest.json`。清单记录版本、发布时间和每个安装包的 HTTPS 地址、字节大小与 SHA-256。Pages 下载代理要求安装包采用上一节的文件名，并与清单版本一致。长版更新说明可用 `--notes-file` 读取 UTF-8 文本。省略 `--base-url` 会生成网站可用的相对链接，桌面更新需要上面这种绝对 HTTPS 地址。使用自定义 R2 下载域名时，可以传版本目录前缀，例如 `https://downloads.example.com/v0.1.0/`，并将对象上传到对应路径。

## 3. 上传 R2 并发布 Pages

1. 在 Cloudflare R2 创建 Standard 存储桶。Standard 每月包含 10 GB-month 免费存储，R2 互联网出站流量免费，请求次数按免费额度和费率分别计算。[R2 定价](https://developers.cloudflare.com/r2/pricing/)
2. 先把三个安装包上传到桶根目录。代理模式下，R2 object key 必须与清单中的 `name` 完全一致，例如 `TaenggeuPet-0.1.0-macos-universal.dmg`。保留已发布版本的对象供旧链接和回滚使用。
3. 在 Workers & Pages 选择 `taenggeu-pet`，在 Settings → Bindings 添加 R2 bucket binding `RELEASES_BUCKET`，指向该安装包桶。为预览部署测试时配置对应的 Preview binding。[Pages Functions bindings](https://developers.cloudflare.com/pages/functions/bindings/)
4. 在仓库根目录运行 `pnpm build:site`，把暂存清单复制到 `dist-site/releases/latest.json`。从 `site/` 使用 Wrangler Direct Upload 部署预览分支，逐个通过预览域名下的代理路由下载，核对实际大小和 SHA-256。验证后，将同一份清单同步到 `site/public/releases/latest.json` 并提交，使后续官网重建继续提供已发布版本。[部署 Pages Functions](https://developers.cloudflare.com/pages/functions/get-started/)
5. 从 `site/` 运行 `npx wrangler pages deploy ../dist-site --project-name taenggeu-pet --branch main` 发布正式清单。检查 `https://taenggeu-pet.pages.dev/releases/latest.json` 和 `https://taenggeu-pet.pages.dev/download`，复核正式下载链接。再从泰蛋设置的「系统」执行「检查更新」，用较低版本验证安装包选择及下载校验，用同版验证已是最新版本的提示。

## 4. 增加中国大陆镜像

将同一批安装包上传到 CNB、AtomGit 或 OSS，保持文件名和 SHA-256 一致。生成清单时增加 `--mirror-base-url 'https://mirror.example.com/taenggeu-pet/v0.1.0/' --mirror-name '国内镜像'`，即可在清单和各安装包中提供镜像信息。多个前缀可重复传入或使用逗号分隔。生成后先验证镜像 URL 和文件哈希，再部署 Pages。

如果需要让桌面端直接从镜像更新，在镜像托管一份使用绝对镜像下载 URL 的同版清单。生成该清单时用 `--base-url` 指向镜像并通过 `--out` 写到独立文件。通过运行时环境变量 `TAENGGEU_UPDATE_URL=https://mirror.example.com/releases/latest.json` 启动应用，或在打包时设置同名变量作为默认覆盖。运行时变量优先于打包时设置。桌面端根据清单主资源地址下载，镜像字段供网页使用。

## 5. 首发安装验收

- 使用浏览器从生产下载页重新下载 DMG，在干净的 macOS 测试账户中拖入「应用程序」再启动。分别验证 Apple Silicon 和 Intel，检查归档解压后能启动。
- 首发采用 ad-hoc 签名，下载后可能出现 Gatekeeper 提示。记录实际提示和 macOS 版本。在确认来源和 SHA-256 后，按 Apple 文档测试「系统设置 → 隐私与安全性 → 仍要打开」的单个应用例外。[Apple Gatekeeper 指引](https://support.apple.com/en-us/102445)
- 先测试拒绝权限时的行为，再在「隐私与安全性」授权辅助功能与输入监控并重新启动应用。验证键鼠反馈、隐私态和设置中的更新入口。替换 ad-hoc 签名的构建后复测权限，必要时移除旧授权并重新添加。
- 在干净的 Windows x64 环境运行 NSIS，验证首次安装、覆盖安装与卸载，并记录 Windows 安全提示。

发布失败时可在 Pages 回滚到前一部署，并保留其清单所引用的 R2 对象。
