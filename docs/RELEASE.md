# TaenggeuPet v0.1.0+ 发布手册

TaenggeuPet 从 `v0.1.0` 开始独立编号和分发。旧 `taenggeu`、`taenggeu-web`、`taenggeu-releases` 的版本、站点和安装包属于各自仓库。首发在 Cloudflare Pages 同时发布 macOS Universal 和 Windows x64。后续使用 GitHub 私有源码仓构建，公开发行仓分发安装包，CNB 作为国内下载镜像。

- 官网固定为 `https://taenggeu-pet.pages.dev/`，公开下载页为同域的 `/download`。已发出的 `/download.html` 由 Pages 重定向到 `/download`。
- 桌面端与下载页共用 `/releases/latest.json`。带部署 ID 的 Pages 地址用于预览验收，应用与清单始终引用正式域名。
- Pages 首发安装包通过 `/releases/v0.1.0/` 静态分发。正式发布后保留原文件和 SHA-256，修订安装包时递增版本号。

## 正式版本发布顺序

1. 在源码仓更新版本号（`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 和 `src-tauri/Cargo.lock`）、官网下载页的版本回退值以及 `docs/releases/v<版本>.{zh-CN,en}.md`。通过类型检查、构建、官方皮肤包校验和 Rust 检查后合入 `main`。
2. 在源码仓为该提交创建 annotated tag 并推送。当前工作流由手动 dispatch 触发，推送 tag 后，从该 tag 运行 `release.yml`。例如发布 `v0.3.4`：

   ```sh
   git fetch origin main
   git tag -a v0.3.4 origin/main -m "TaenggeuPet v0.3.4"
   git push origin refs/tags/v0.3.4
   gh workflow run release.yml --ref v0.3.4 -f release_tag=v0.3.4 -f release_candidate=true
   ```

3. 在 Actions 核对运行的提交与 tag 指向一致。等 Windows 和 macOS 构建、Windows 安装冒烟与发布校验通过后，下载这一运行的 `taenggeupet-verified-release`。四个安装或更新产物、SHA-256、macOS 更新签名和候选 `latest.json` 均取自该运行。
4. 构建官网，将此次产物和清单放入版本目录，带上仍在分发的历次安装包。在 Pages 预览部署后，下载四个产物并核对大小和 SHA-256。再在公开发行仓 `zeromart309/taenggeu-pet-releases` 创建同版本 Release，匿名下载附件并核对哈希。
5. 用同一套已验收的文件部署正式官网。核对官方下载页、`/releases/latest.json` 的版本和四个下载链接，再把线上 `latest.json` 回写源码仓。交付时附上源码 tag、Actions 运行、公开 Release 和官网下载页。若已发布的安装包需要更改，递增版本后重新发布。

以下章节包含本地试包、清单生成和部署细节。正式发布按上面的顺序执行。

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
COPYFILE_DISABLE=1 tar -czf "release-assets/$prefix.app.tar.gz" -C "$bundle/macos" TaenggeuPet.app
```

Tauri 将 `.app` 和 `.dmg` 分别写入 `src-tauri/target/[target/]release/bundle/macos/` 和 `bundle/dmg/`。上面的 `tar` 命令从 `.app` 生成更新页使用的归档，并保存到 `release-assets/`。归档应保留顶层 `TaenggeuPet.app`。

在 Windows x64（含 Rust MSVC 工具链）运行以下命令。收集 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/*-setup.exe`，重命名为 `TaenggeuPet-0.1.0-x64-setup.exe` 并汇总到同一暂存目录。

```powershell
pnpm tauri build --target x86_64-pc-windows-msvc --bundles nsis
```

从 v0.2.0 起，CI 也将同一次编译生成的 Windows 应用打包为 `TaenggeuPet-<版本>-windows-x64-portable.zip`，附运行说明和 SHA-256。便携版需要已有 WebView2 Evergreen，使用当前用户的应用数据，升级时手动下载新版。

GitHub Actions 的安装包工作流默认启用 `release_candidate`。正式候选构建要求固定 macOS 签名证书和 Tauri 更新密钥。Windows 冒烟任务下载同次构建的 NSIS 包及哈希固定的 v0.1.0 包，在一次性 runner 上验证静默安装、保留旧安装路径的升级和卸载。双平台构建通过后，`taenggeupet-verified-release` 包含四个经过校验的产物、校验文件、macOS 更新签名和双语 `latest.json`，供后续发布。开发试包可关闭 `release_candidate` 并留空 `release_tag`。交互式 UAC、权限保留和正常用户启动仍需实际环境验收。

## 2. 生成更新清单

```sh
node scripts/generate-release-manifest.mjs \
  --version 0.1.0 --dir release-assets \
  --out release-assets/latest.json \
  --base-url 'https://taenggeu-pet.pages.dev/releases/v0.1.0/' \
  --release-url 'https://taenggeu-pet.pages.dev/download' \
  --notes 'TaenggeuPet 首个独立版本' --write-checksums
```

默认输出到 `site/public/releases/latest.json`。清单记录版本、发布时间和每个安装包的 HTTPS 地址、字节大小与 SHA-256。Pages 下载代理要求安装包采用上一节的文件名，并与清单版本一致。长版更新说明可用 `--notes-file` 读取 UTF-8 文本。省略 `--base-url` 会生成网站可用的相对链接，桌面更新需要上面这种绝对 HTTPS 地址。使用自定义 R2 下载域名时，可以传版本目录前缀，例如 `https://downloads.example.com/v0.1.0/`，并将对象上传到对应路径。

v0.2.0 起用 `--notes-zh-file` 和 `--notes-en-file` 提供中英文更新日志。macOS 应用内更新还需在私有构建仓设置 `TAENGGEU_UPDATER_PUBLIC_KEY` 变量，以及对应的 `TAURI_SIGNING_PRIVATE_KEY` 和 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` Secrets。将最终 Universal 更新归档对应的 `.sig` 传给 `--macos-signature-file`，清单会用同一个已签名归档服务 Apple Silicon 与 Intel。

## 3. 发布 Pages

1. 备齐 macOS DMG、macOS 更新归档和 Windows x64 NSIS 包。Pages 静态资源单文件上限为 25 MiB。[Pages 限额](https://developers.cloudflare.com/pages/platform/limits/)
2. 运行 `pnpm build:site`。把三份安装包和各自的 `.sha256` 文件复制到 `dist-site/releases/v0.1.0/`，把暂存清单复制到 `dist-site/releases/latest.json`。从 `site/` 用 Wrangler Direct Upload 部署预览分支，按相同路径从预览域名下载文件，核对实际大小和 SHA-256。[部署 Pages Functions](https://developers.cloudflare.com/pages/functions/get-started/)
3. 从 `site/` 运行 `npx wrangler pages deploy ../dist-site --project-name taenggeu-pet --branch main` 发布。复核正式下载页、更新清单和三个下载链接。在泰蛋设置的「系统」用较低版本验证安装包选择及下载校验，用同版验证已是最新版本的提示。
4. 保留首发文件和清单。以后每次重建官网，都把这些已发布的静态安装包重新加入 `dist-site/releases/v0.1.0/`，以保留旧版下载地址。清单切换到 GitHub Release 前，每次部署都带上当前已发布清单。

## 4. GitHub Releases 与中国大陆镜像

从私有源码仓构建。在单独的公开发行仓用同一版本号创建 GitHub Release，公开仓只保存发布说明和安装附件。正式清单使用 Pages 主下载地址，GitHub Release 提供备用地址。桌面更新检查继续访问官网的 `/releases/latest.json`。

准备保留 Pages 主下载和 GitHub 备用链接的版本时，先用 Pages 预览部署下载候选包，核对字节数和 SHA-256。GitHub Release 公开后，再匿名下载同一批附件并对照 Pages 预览的哈希。两处一致后才将候选 `latest.json` 切到正式 Pages，最后复查生产清单及其链接。

将同一批安装包上传到 CNB、AtomGit 或 OSS，保持文件名和 SHA-256 一致。生成清单时增加 `--mirror-base-url 'https://mirror.example.com/taenggeu-pet/v0.1.0/' --mirror-name '国内镜像'`，即可在清单和各安装包中提供镜像信息。多个前缀可重复传入或使用逗号分隔。生成后先验证镜像 URL 和文件哈希，再部署 Pages。

如果需要让桌面端直接从镜像更新，在镜像托管一份使用绝对镜像下载 URL 的同版清单。生成该清单时用 `--base-url` 指向镜像并通过 `--out` 写到独立文件。通过运行时环境变量 `TAENGGEU_UPDATE_URL=https://mirror.example.com/releases/latest.json` 启动应用，或在打包时设置同名变量作为默认覆盖。运行时变量优先于打包时设置。桌面端根据清单主资源地址下载，镜像字段供网页使用。

## 5. 首发安装验收

- 使用浏览器从生产下载页重新下载 DMG，在干净的 macOS 测试账户中拖入「应用程序」再启动。分别验证 Apple Silicon 和 Intel，检查归档解压后能启动。
- 首发采用 ad-hoc 签名，下载后可能出现 Gatekeeper 提示。记录实际提示和 macOS 版本。在确认来源和 SHA-256 后，按 Apple 文档测试「系统设置 → 隐私与安全性 → 仍要打开」的单个应用例外。[Apple Gatekeeper 指引](https://support.apple.com/en-us/102445)
- 先测试拒绝权限时的行为，再在「隐私与安全性」授权辅助功能与输入监控并重新启动应用。验证键鼠反馈、隐私态和设置中的更新入口。替换 ad-hoc 签名的构建后复测权限，必要时移除旧授权并重新添加。
- 在干净的 Windows x64 环境运行 NSIS，验证首次安装、覆盖安装与卸载，并记录 Windows 安全提示。

发布失败时可在 Pages 回滚到前一部署，并保留其清单所引用的安装包。
