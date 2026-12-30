# TaenggeuPet v0.1.0+ 发布手册

TaenggeuPet 从 `v0.1.0` 开始独立编号和分发。旧 `taenggeu`、`taenggeu-web`、`taenggeu-releases` 的版本、站点和安装包属于各自仓库。首发在 Cloudflare Pages 同时发布 macOS Universal 和 Windows x64。后续使用 GitHub 私有源码仓构建，公开发行仓分发安装包，CNB 作为国内下载镜像。

- 官网正式域名为 `https://taenggeu.zeromart.cc.cd/`，公开下载页为同域的 `/download`。已发出的 `/download.html` 由 Pages 重定向到 `/download`。
- 旧域名 `https://taenggeu-pet.pages.dev/` 作为旧客户端更新/同步兼容入口保留，新旧域名同时指向同一生产部署。Pages 配置与 Functions CORS 的 `SYNC_ALLOWED_ORIGINS` 同时放行两个域名；已安装 v0.8.0 及更早客户端内硬编码的 `pages.dev` 更新与同步地址不可失效。
- 桌面端与下载页共用 `/releases/latest.json`。带部署 ID 的 Pages 地址用于预览验收，应用与清单始终引用正式域名。
- Pages 首发安装包通过 `/releases/v0.1.0/` 静态分发。正式发布后保留原文件和 SHA-256，修订安装包时递增版本号。

## 正式版本发布顺序

自 v0.10.0 起，Windows 默认以正式 EXE 更新签名、普通账户 CI 冒烟及上一正式版升级、重启、回滚和数据保留测试作为放行依据。记录运行 ID 和产物摘要，复用已验收的文件。真机主题和设置检查可在发布后补验，不将 CI 结果记为真机实测。

1. 在源码仓更新版本号（`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 和 `src-tauri/Cargo.lock`）、官网下载页的版本回退值以及 `docs/releases/v<版本>.{zh-CN,en}.md`。通过类型检查、构建、官方皮肤包校验和 Rust 检查后合入 `main`。
2. 在源码仓为该提交创建 annotated tag 并推送。`vMAJOR.MINOR.PATCH` tag 会自动触发双平台正式构建。工作流校验 tag、源码版本和双语发布说明。

   ```sh
   git fetch origin main
   git tag -a v0.3.4 origin/main -m "TaenggeuPet v0.3.4"
   git push origin refs/tags/v0.3.4
   ```

3. 等构建、Windows 和 macOS 测试、Windows 单文件冒烟及发布校验通过。记录 Actions run ID。失败时在 Actions 重跑原运行，或从同一 tag 手动触发；试包仍可从分支手动运行。
4. 使用 Python 3.11+、Node、pnpm 和已登录的 `gh` 与 Wrangler 执行发布。命令核对远端 tag 指向，下载对应运行的 `taenggeupet-verified-release`，验签，使用该提交构建官网，保留历次安装包，部署 Pages 预览并验证下载。

   ```sh
   python3 scripts/publish-release.py v0.3.4 <run-id> --mode preview
   python3 scripts/publish-release.py v0.3.4 <run-id> --mode publish
   ```

   `publish` 自带预览验证，可直接运行。它在公开发行仓逐步补齐草稿附件，验证公开下载后切换正式官网。中途失败后用同一 tag 和 run ID 重跑；已有附件必须与 CI 一致，命令不会覆盖附件。正式发布由同一台机器串行执行。仅复核现网使用 `--mode verify`。
5. 把已核验的线上 `/releases/latest.json` 回写源码仓。交付时附上源码 tag、Actions 运行、公开 Release 和官网下载页。若已发布的安装包需要更改，递增版本后重新发布。

### 正式打标前的候选校验

仅推送专用分支（例如 `candidate/v0.6.0-d84a13f`），手动运行 release.yml，选择双平台、`release_candidate=true` 和对应的 `release_tag`。成功后执行：

```sh
python3 scripts/publish-release.py v0.6.0 <run-id> --mode preview --dry-run --candidate-branch candidate/v0.6.0-d84a13f
```

此模式核对手动运行的分支名、远端分支 SHA 和完整验证产物，不部署。正式预览和发布仍须核对远端标签。

### 混合发布（本机 macOS + CI Windows）

正式打标前可将仓库变量 `MAC_MINI_RELEASE_TAG` 设置为本次完整标签名，推送标签即调度一次性 Mac mini。核对排队任务及 SHA 后再启动 runner，调度后删除变量，无需手动再触发。

当 GitHub Hosted `macos-15` runner 容量不足导致 `build-macos` 长期排队或被取消，但同一次 `release.yml` 运行中的 Windows 任务（`verify`、`build-windows`，含 `Run Windows Rust tests` 与 `Smoke Windows single EXE` 两个步骤）已全部成功时，可使用混合发布路径：从该 CI run 拉取 Windows 产物，在本机完成 macOS Universal 构建与签名并合并校验。默认全 CI 模式行为不变，仍要求 `taenggeupet-verified-release`。

#### 本机环境与签名变量

- Rust 目标：`rustup target add aarch64-apple-darwin x86_64-apple-darwin`
- **更新包签名密钥（必需）**：
  - `TAURI_SIGNING_PRIVATE_KEY`：Tauri Minisign 私钥（用于签名 `.app.tar.gz`）
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：私钥密码（若私钥设有密码则必需）
  - `TAENGGEU_UPDATER_PUBLIC_KEY`：可选；未设置时自动通过 `gh variable get TAENGGEU_UPDATER_PUBLIC_KEY` 读取
- **macOS 应用签名（建议配置，否则回退 ad-hoc 签名并提示）**：
  - `MACOS_SIGNING_CERT_P12_BASE64` 与 `MACOS_SIGNING_CERT_PASSWORD`（与 CI 一致，需成对设置），或本机钥匙串证书 `MACOS_SIGNING_IDENTITY`

#### 命令示例

1. **本机现打 macOS + 拉取 CI Windows，先做离线安全校验（不部署 Pages、不改 GitHub Release）**：

   ```sh
   python3 scripts/publish-release.py v0.4.1 <run-id> --build-local-macos --mode preview --dry-run
   ```

2. **预览部署与正式发布**：

   ```sh
   python3 scripts/publish-release.py v0.4.1 <run-id> --build-local-macos --mode preview
   python3 scripts/publish-release.py v0.4.1 <run-id> --build-local-macos --mode publish
   ```

3. **使用本机预先构建并签好名的 macOS 产物目录**（目录内需包含 `.dmg`、`.dmg.sha256`、`.app.tar.gz`、`.app.tar.gz.sha256` 和 `.app.tar.gz.sig`）：

   ```sh
   python3 scripts/publish-release.py v0.4.1 <run-id> --local-macos-dir ./release-assets --mode preview --dry-run
   python3 scripts/publish-release.py v0.4.1 <run-id> --local-macos-dir ./release-assets --mode publish
   ```

### 使用本机 Mac mini Self-Hosted Runner 发版

当 GitHub Hosted `macos-15` runner 排队较久，且需要在本地 Mac mini 上直接由 GitHub Actions 完成 `build-macos` 时，可通过手动触发（`workflow_dispatch`）并选择 `macos_runner=self-hosted-macos` 使用本机按需 Runner。

#### 安全须知（公开仓库必读）

- **切勿常驻运行**：`zeromart309/taenggeu-pet` 为公开仓库。绝不要在本机长期后台常驻 Self-Hosted Runner，也绝不要为任何 `pull_request` / `pull_request_target` 工作流配置 `self-hosted`。
- **按需启停 / 一次性模式**：仅在发版或手动验证时启动 Runner，建议优先使用 `--ephemeral`（执行完单个 job 自动退出并注销）或前台运行 `./run.sh`，任务结束后立即 `Ctrl+C` 停止。
- **Runner 标签要求**：本机注册 Runner 时需包含标签 `self-hosted,macOS,ARM64,taenggeu-release`（工作流仅在 `macos_runner=self-hosted-macos` 时调度到 `['self-hosted', 'macOS', 'ARM64', 'taenggeu-release']`）。
- **钥匙串隔离**：`scripts/macos-codesign.sh` 使用 `rcodesign` 直接读取 CI 传入的 `.p12` 证书签名，不会修改本机 `login.keychain-db` 或默认钥匙串搜索列表。

#### 操作流程

1. 在本机 Mac mini 的 Runner 目录按需启动（推荐使用一次性模式）：

   ```sh
   ./run.sh --ephemeral
   ```

2. 手动触发 `release.yml`，将 `macos_runner` 设为 `self-hosted-macos`（发正式版或带 tag 校验时保留 `release_candidate=true` 并填写 `release_tag`）：

   ```sh
   gh workflow run release.yml --ref main -f macos_runner=self-hosted-macos -f release_candidate=true -f release_tag=v0.4.1
   ```

3. 等待 `build-macos` 完成后，确认本机 Runner 已退出（若未使用 `--ephemeral`，请手动 `Ctrl+C` 停止 `./run.sh`）。

#### 回退到 GitHub Hosted Runner（如 `macos-15-intel`）

若本机 Mac mini 不可用或需要立即回退到 GitHub Hosted Runner：

- 默认 `push` tag 触发或未指定 `macos_runner` 时，仍默认使用 `macos-15`；
- 手动触发时可将 `macos_runner` 切回 `macos-15-intel`（或 `macos-15` / `macos-14`）：

  ```sh
  gh workflow run release.yml --ref main -f macos_runner=macos-15-intel -f release_candidate=true -f release_tag=v0.4.1
  ```

### 构建与发布耗时

- Mac mini 的 `CARGO_TARGET_DIR` 固定为 `$HOME/Library/Caches/taenggeu-pet-release-target`，pnpm store 固定为 `$HOME/Library/Caches/taenggeu-pet-pnpm`。同一用户的按需 Runner 可跨 checkout 复用缓存。只给可信发布任务使用，同一缓存目录同一时间只运行一个发布 Runner。首次运行、切换 Rust 工具链或修改编译参数后可能需要重新编译。
- 自托管模式并行安装依赖和运行 Rust 测试，两者都成功后才构建 Universal。签名后并行生成 DMG 和更新归档，逐个复验。云端保留独立 Mac 测试作业。两端均由 Tauri 的 `beforeBuildCommand` 执行一次 `pnpm build`。
- Rust 发布配置保留 `opt-level = "z"` 和 `strip = true`，采用 8 个 codegen units，关闭跨 crate ThinLTO。CI 测试保留调试断言，关闭调试符号以减小缓存。比较不同配置时应记录相同架构下的可执行文件和压缩包大小。
- Windows 在同一作业中先测再打包，减少一次虚拟机启动和缓存恢复。debug 与 release 仍需分别编译，冷缓存下串行执行可能更慢。普通账户在同一台临时 Runner 上执行测试、构建与冒烟。只有正式双端运行且全部必需检查通过才生成已验证产物。
- 发布脚本输出 `[timing]` 分段和总耗时。混合模式同时拉取一份 Windows 产物并准备 Mac 包。官网构建期间并发回读历史版本（最多两个版本，每版四个附件），每次 Pages 校验同时回读清单、下载页、三个下载文件及 Windows 签名和摘要。并行阶段的时间有重叠，请以 `total` 为准。
- Pages 预览通过且生产清单未变化后，四线程计算草稿附件 SHA-256，使用一次 `gh release upload` 并发补齐缺失项（整批超时 300 秒）。重新读取草稿 ID 和全部摘要，通过后才公开发布。公开下载校验和生产清单复核通过后才部署正式 Pages，随后复验线上内容。

### 云端 macOS 构建计时

macOS 的 Rust 测试与 Universal 签名打包并行，正式产物校验仍要求两项都通过。用同一提交分别发起两次仅 macOS 的试包，比较 Actions 的作业总耗时、缓存恢复、编译和缓存保存步骤，至少复测一次以区分冷缓存和热缓存。正式构建继续使用完整缓存，按实测数据决定是否切换。

```sh
gh workflow run release.yml --ref main -f macos_only=true -f release_candidate=false -f macos_cache=full
gh workflow run release.yml --ref main -f macos_only=true -f release_candidate=false -f macos_cache=dependencies
```

以下章节包含本地试包、清单生成和部署细节。正式发布按上面的顺序执行。

## 1. 构建并整理安装包

在仓库根目录安装锁定依赖。确认 `package.json`、`src-tauri/tauri.conf.json` 和 `src-tauri/Cargo.toml` 的版本一致。每次构建使用空的 `release-assets/` 暂存目录，避免把旧版安装包收进新版清单。

在 macOS 上，单架构本地试包使用 `APPLE_SIGNING_IDENTITY='-' pnpm tauri build --bundles app,dmg`。正式发布使用 Universal 包，ad-hoc 签名和 Gatekeeper 行为见下方验收章节。[Tauri macOS 签名](https://tauri.app/distribute/sign/macos/)

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
APPLE_SIGNING_IDENTITY='-' pnpm tauri build --target universal-apple-darwin --bundles app,dmg

mkdir -p release-assets
bundle=src-tauri/target/universal-apple-darwin/release/bundle
version=$(node -p "require('./package.json').version")
prefix=TaenggeuPet-$version-macos-universal
cp "$bundle"/dmg/*.dmg "release-assets/$prefix.dmg"
COPYFILE_DISABLE=1 tar -czf "release-assets/$prefix.app.tar.gz" -C "$bundle/macos" TaenggeuPet.app
pnpm tauri signer sign --app-version "$version" "release-assets/$prefix.app.tar.gz"
(cd release-assets && shasum -a 256 "$prefix.dmg" > "$prefix.dmg.sha256" && shasum -a 256 "$prefix.app.tar.gz" > "$prefix.app.tar.gz.sha256")
```

Tauri 将 `.app` 和 `.dmg` 分别写入 `src-tauri/target/[target/]release/bundle/macos/` 和 `bundle/dmg/`。上面的 `tar` 命令从 `.app` 生成更新页使用的归档，并保存到 `release-assets/`。归档应保留顶层 `TaenggeuPet.app`。

### Windows x64 单文件（v0.7.0 起）

将 EXE 放在普通用户可写的文件夹直接运行，需要 WebView2 Evergreen。旧 NSIS 和 ZIP 只保留历史下载，不做安装器迁移。旧用户退出托盘后从官网下载新版单文件。

正式构建在 `release.yml` 的 `build-windows` 作业执行。编译时传入 `TAENGGEU_UPDATER_PUBLIC_KEY`，仅签名步骤读取 Tauri 私钥和密码。使用 x64 MSVC 工具链，收集未打包的应用本体。签名覆盖最终文件和受信版本号，供应用内更新验签，不提供 Authenticode 发布者认证。

```powershell
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
pnpm tauri build --no-bundle -- --locked
$exe = "release-assets/TaenggeuPet-$version-windows-x64.exe"
Copy-Item src-tauri/target/release/TaenggeuPet.exe $exe
node node_modules/@tauri-apps/cli/tauri.js signer sign --app-version $version $exe *> $null
if ($LASTEXITCODE -ne 0) { throw "Signing failed" }
"$((Get-FileHash $exe -Algorithm SHA256).Hash.ToLowerInvariant())  $(Split-Path $exe -Leaf)" | Set-Content "$exe.sha256" -Encoding ascii
node scripts/verify-release-artifacts.mjs --windows-only --version $version --dir release-assets
```

上述校验使用仅含 EXE、`.exe.sig` 和 `.exe.sha256` 的目录。双端汇总后，`taenggeupet-verified-release` 含三个下载文件、三份摘要、两份签名和双语清单。

普通账户在可写目录中运行独立 GUI 和原生更新测试，详见[验收说明](updater-install.md)。本地可运行 `node scripts/test-windows-release.mjs` 检查签名、篡改拒绝和历史代理路由。

## 2. 生成更新清单

```sh
version=$(node -p "require('./package.json').version")
node scripts/generate-release-manifest.mjs \
  --version "$version" --dir release-assets --out release-assets/latest.json \
  --base-url "https://taenggeu.zeromart.cc.cd/releases/v$version/" \
  --macos-signature-file "release-assets/TaenggeuPet-$version-macos-universal.app.tar.gz.sig" \
  --release-url 'https://taenggeu.zeromart.cc.cd/download' \
  --notes-zh-file "docs/releases/v$version.zh-CN.md" --notes-en-file "docs/releases/v$version.en.md"
node scripts/verify-release-artifacts.mjs --version "$version" --dir release-assets --manifest release-assets/latest.json
```

默认输出到 `site/public/releases/latest.json`。清单记录版本、发布时间和每个安装包的 HTTPS 地址、字节大小与 SHA-256。Pages 下载代理要求安装包采用上一节的文件名，并与清单版本一致。长版更新说明可用 `--notes-file` 读取 UTF-8 文本。包含 Windows EXE 时必须提供绝对 HTTPS 地址。生成器读取同目录的 `.exe.sig`，写入 `platforms.windows-x86_64` 的 `url`、`signature` 和 `sha256`。使用自定义 R2 下载域名时，可以传版本目录前缀，例如 `https://downloads.example.com/v0.1.0/`，并将对象上传到对应路径。

v0.2.0 起用 `--notes-zh-file` 和 `--notes-en-file` 提供中英文更新日志。macOS 应用内更新还需在私有构建仓设置 `TAENGGEU_UPDATER_PUBLIC_KEY` 变量，以及对应的 `TAURI_SIGNING_PRIVATE_KEY` 和 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` Secrets。将最终 Universal 更新归档对应的 `.sig` 传给 `--macos-signature-file`，清单会用同一个已签名归档服务 Apple Silicon 与 Intel。

## 3. 发布 Pages

1. 备齐 macOS DMG、macOS 更新归档和 Windows x64 单文件 EXE。Pages 静态资源单文件上限为 25 MiB。[Pages 限额](https://developers.cloudflare.com/pages/platform/limits/)
2. 运行 `pnpm build:site`。把三份下载文件、各自的 `.sha256` 和两份 `.sig` 复制到 `dist-site/releases/v<版本>/`，把暂存清单复制到 `dist-site/releases/latest.json`。从 `site/` 用 Wrangler Direct Upload 部署预览分支，按相同路径从预览域名下载文件，核对实际大小和 SHA-256。[部署 Pages Functions](https://developers.cloudflare.com/pages/functions/get-started/)
3. 从 `site/` 运行 `npx wrangler pages deploy ../dist-site --project-name taenggeu-pet --branch main` 发布。复核正式下载页、更新清单和三个下载链接。在泰蛋设置的「系统」用较低版本验证安装包选择及下载校验，用同版验证已是最新版本的提示。
4. 官网或 Functions 单独更新也必须补齐全部历史正式版附件。`build:site` 会清空输出目录，单独构建只带顶层清单。按照 `scripts/publish-release.py` 的 `prepare_site` 和 `public_files` 从公开发行仓逐版本取回附件，核对文件名、大小和 SHA-256，保留线上顶层清单原字节。发布与回滚前都要核对完整包。双域和部署专属地址均需复核，下载文件同时检查原始链接与带新查询参数的链接。缓存可能仍命中旧包，缺失文件可能返回 HTTP 200 的首页。
5. 保留首发文件和清单。以后每次重建官网，都把这些已发布的静态安装包重新加入 `dist-site/releases/v0.1.0/`，以保留旧版下载地址。清单切换到 GitHub Release 前，每次部署都带上当前已发布清单。

## 4. GitHub Releases 与中国大陆镜像

从私有源码仓构建。在单独的公开发行仓用同一版本号创建 GitHub Release，公开仓只保存发布说明和安装附件。正式清单使用 Pages 主下载地址，GitHub Release 提供备用地址。桌面更新检查继续访问官网的 `/releases/latest.json`。

准备保留 Pages 主下载和 GitHub 备用链接的版本时，先用 Pages 预览部署下载候选包，核对字节数和 SHA-256。GitHub Release 公开后，再匿名下载同一批附件并对照 Pages 预览的哈希。两处一致后才将候选 `latest.json` 切到正式 Pages，最后复查生产清单及其链接。

将同一批安装包上传到 CNB、AtomGit 或 OSS，保持文件名和 SHA-256 一致。生成清单时增加 `--mirror-base-url 'https://mirror.example.com/taenggeu-pet/v0.1.0/' --mirror-name '国内镜像'`，即可在清单和各安装包中提供镜像信息。多个前缀可重复传入或使用逗号分隔。生成后先验证镜像 URL 和文件哈希，再部署 Pages。

如果需要让桌面端直接从镜像更新，在镜像托管一份使用绝对镜像下载 URL 的同版清单。生成该清单时用 `--base-url` 指向镜像并通过 `--out` 写到独立文件。通过运行时环境变量 `TAENGGEU_UPDATE_URL=https://mirror.example.com/releases/latest.json` 启动应用，或在打包时设置同名变量作为默认覆盖。运行时变量优先于打包时设置。桌面端根据清单主资源地址下载，镜像字段供网页使用。

## 5. 首发安装验收

- 使用浏览器从生产下载页重新下载 DMG，在干净的 macOS 测试账户中拖入「应用程序」再启动。分别验证 Apple Silicon 和 Intel，检查归档解压后能启动。
- 首发采用 ad-hoc 签名，下载后可能出现 Gatekeeper 提示。记录实际提示和 macOS 版本。在确认来源和 SHA-256 后，按 Apple 文档测试「系统设置 → 隐私与安全性 → 仍要打开」的单个应用例外。[Apple Gatekeeper 指引](https://support.apple.com/en-us/102445)
- 先测试拒绝权限时的行为，再在「隐私与安全性」授权辅助功能与输入监控并重新启动应用。验证键鼠反馈、隐私态和设置中的更新入口。替换 ad-hoc 签名的构建后复测权限，必要时移除旧授权并重新添加。
- 在干净的 Windows x64 普通账户下只下载 EXE，验证直接启动、更新、失败回滚和数据保留，记录 Windows 安全提示。

发布失败时可在 Pages 回滚到前一部署，并保留其清单所引用的安装包。

## 受限内测

使用 `X.Y.Z-beta.N` 版本和双语说明。仅将收件人的 RSA 公钥证书 PEM 存入 Actions 变量 `TAENGGEU_BETA_CERT`，私钥留在收件人本机。手动运行 release.yml，使用分支、release_candidate=true 和对应 release_tag，不推 tag。两平台签名后分别加密上传，跳过公开的合并清单作业。下载各平台 .tar.enc 后用 `openssl smime -decrypt -binary -inform DER -in FILE -inkey KEY -out FILE.tar` 解密，解包至同一空目录，设置 TAENGGEU_UPDATER_PUBLIC_KEY 后执行 `node scripts/verify-release-artifacts.mjs --version X.Y.Z-beta.N --dir DIR` 并核对 SHA-256。只向授权收件人提供解密后附件，禁止进入正式发布脚本。
