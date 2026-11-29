# Taenggeu Pet（泰蛋桌面宠物）

> 彻底重构并参考 [KuroCat](https://github.com/qianyiai/kurocat) 桌面宠物模式的 **Taenggeu / 泰蛋** 主题 3D 桌面打字伴侣与模块化创意工坊工作区。

## 核心特性规划

- **3D 泰蛋与立体键盘**：基于 `Three.js + GLB`，继承泰蛋经典圆润蛋身、奶黄碎裂蛋壳、黑豆眼与 `ω` 微笑基因，复刻 3D 立体键盘按压与多视角切换。
- **Tauri v2 原生桌面壳**：macOS 优先落地（架构兼容 Windows），透明置顶、边缘吸附、点击穿透、多屏防丢失与系统托盘控制。
- **可选全局键鼠联动**：支持独立开关与优雅权限引导；未授权时平稳退化为本地点击与待机动画。
- **隐私防偷窥 & 智能降耗**：检测系统密码框自动触发泰蛋捂眼/闭眼；全屏/游戏自动降帧休眠。
- **完整分块皮肤与饰品工坊**：8 大模块化插槽、独立 3D 工坊预览编辑器、`.taengpack` 安全与性能校验脚手架及导入导出生态。

## 文档导航

- 总体方案与实施计划：[docs/PLAN.md](docs/PLAN.md)
- 3D 泰蛋角色与舞台规范：[docs/character-design-3d.md](docs/character-design-3d.md)
- 系统架构蓝图（对标 KuroCat）：[docs/architecture-blueprint.md](docs/architecture-blueprint.md)
- 分块皮肤与工坊规范：[docs/workshop-spec.md](docs/workshop-spec.md)
- KuroCat 核心能力对标矩阵：[docs/kurocat-feature-matrix.md](docs/kurocat-feature-matrix.md)
- 上游参考与本地视觉参考说明：[references/README.md](references/README.md)

## 仓库目录结构

```text
taenggeu-pet/
├── docs/                     # 方案计划、3D 角色设定、架构蓝图、工坊规范与 ADR
├── references/               # 上游 KuroCat 源码参照（.gitignore 忽略）
├── assets/                   # 原画设定、基础 3D GLB 模型骨架与图标
├── skins/                    # 内置官方预设穿搭组合（经典泰蛋、烤蛋等）
├── workshop/                 # 工坊 Schema 与创意包样例
├── src/                      # 前端 Three.js 3D 引擎与独立工坊编辑器
├── src-tauri/                # Tauri v2 + Rust 原生能力层
└── scripts/                  # 工坊包校验脚手架与构建检查脚本
```
