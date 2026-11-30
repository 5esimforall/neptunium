# Neptunium

面向 Foundry V13 + `dnd5e` `5.3.x` 的 5etools 按需内容桥梁：以本地不可变双语快照为基础，按英文规则结构生成标准原生 `dnd5e` 文档，并按桌面偏好语言呈现展示名称与说明文本。产品目标与路线分别见 [DESIGN.md](DESIGN.md) 与 [ROADMAP.md](ROADMAP.md)。

## 目录结构

| 路径 | 职责 |
| --- | --- |
| `module/` | Foundry V13 可安装模块源码（原生 ESM，零构建） |
| `tools/` | 快照生命周期 CLI、离线双语配对构建、静态校验与打包脚本 |
| `types/` | TypeScript 声明契约（不进入发行包） |
| `tests/` | `node --test` 单元测试与集成测试 |
| `dist/` | 本地打包产物目录（不纳入 Git） |

## 常用命令

```bash
pnpm test
pnpm run typecheck
pnpm run check
pnpm run package
pnpm run snapshot -- --help
```

## 本地不可变快照存放约定

快照存放在模组目录之外的 Foundry 持久化数据目录，默认相对于 Foundry `Data/` 的路径为 `neptunium-snapshots`（即 `Data/neptunium-snapshots/<snapshot-id>/`），使模组代码升级与规则资料快照生命周期完全分离。

获取、查看、切换与清理快照的显式命令：

```bash
node tools/snapshot.mjs build --store "<Data>/neptunium-snapshots" --id "<snapshot-id>" --chinese-dir "<5etools-local>"
node tools/snapshot.mjs list --store "<Data>/neptunium-snapshots"
node tools/snapshot.mjs inspect --store "<Data>/neptunium-snapshots" --id "<snapshot-id>"
node tools/snapshot.mjs activate --store "<Data>/neptunium-snapshots" --id "<snapshot-id>"
node tools/snapshot.mjs delete --store "<Data>/neptunium-snapshots" --id "<snapshot-id>"
```

## 隔离调试

在工作区根目录使用隔离调试启动器将本模块软链到 Foundry V13 测试世界：

```bash
node tools/fvtt-dev.mjs --world <world> --link neptunium
```
