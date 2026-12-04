# Neptunium

面向 Foundry V13 + `dnd5e` `5.3.x` 的 5etools 按需内容桥梁：以本地不可变双语快照为基础，按英文规则结构生成标准原生 `dnd5e` 文档，并按桌面偏好语言呈现展示名称与说明文本。产品目标、实现架构、当前路线与跨模组只读协作契约分别见 [DESIGN.md](DESIGN.md)、[IMPLEMENTATION.md](IMPLEMENTATION.md)、[ROADMAP.md](ROADMAP.md) 与 [ECOSYSTEM_CONTRACT.md](ECOSYSTEM_CONTRACT.md)。

## 目录结构

| 路径 | 职责 |
| --- | --- |
| `module/` | Foundry V13 可安装模块源码（原生 ESM，零构建） |
| `tools/` | 快照生命周期 CLI、离线双语配对构建、Babele 静态补缺生成器、静态校验与打包脚本 |
| `types/` | TypeScript 声明契约（不进入发行包） |
| `tests/` | `node --test` 单元测试与集成测试 |
| `dist/` | 本地打包产物目录（不纳入 Git） |

## 常用命令

```bash
pnpm test
pnpm run typecheck
pnpm run check
pnpm run lint:corpus -- --help
pnpm run audit:spells -- --help
pnpm run verify:foundry -- --help
pnpm run package
pnpm run snapshot -- --help
pnpm run babele:gap -- --help
```

## 本地不可变快照与 GM 工作台

快照存放在模组目录之外的 Foundry 持久化数据目录，默认相对于 Foundry `Data/` 的路径为 `neptunium-snapshots`（即 `Data/neptunium-snapshots/<snapshot-id>/`），使模组代码升级与规则资料快照生命周期完全分离。

GM 可以在 Foundry 浏览器内打开 Neptunium 窗口（侧栏启动按钮，或物品、角色、日志与随机表目录顶部的 Neptunium 按钮），通过 **本地快照** 标签页直接选择本地 5etools 中文目录或 ZIP 构建全实体快照、切换激活版本、归档旧快照与查看过滤审计；页眉的快照药丸跳转到该标签页，“重新载入”按钮重新读取快照清单与索引。

需要离线生成静态 Babele 补全翻译包或构建、查看、切换与清理快照时，可使用 `tools/` 下的命令行工具（Babele 补缺生成器支持从 GM 导出的 Foundry 合集 JSON、已有/精选 Babele 目录与激活快照按需产包，并自动保护 `chris-premades`、`gambits-premades`、`midi-item-showcase-community` 英文原名与清理粘连后缀；`snapshot.mjs` 支持全 19 类规则实体与自适应分片）：

```bash
node tools/snapshot.mjs build --store "<Data>/neptunium-snapshots" --id "<snapshot-id>" --chinese-dir "<5etools-local>" --entities all --sharding adaptive
node tools/snapshot.mjs list --store "<Data>/neptunium-snapshots"
node tools/snapshot.mjs inspect --store "<Data>/neptunium-snapshots" --id "<snapshot-id>"
node tools/snapshot.mjs activate --store "<Data>/neptunium-snapshots" --id "<snapshot-id>"
node tools/snapshot.mjs delete --store "<Data>/neptunium-snapshots" --id "<snapshot-id>"
node tools/babele-gap-pack.mjs --packs "<exported-packs.json|dir>" --store "<Data>/neptunium-snapshots" --out "<Data>/translations/neptunium-babele"
```

## 规范条目对应与分层视觉富化

纯领域双向对应引擎（`entry-correspondence.mjs`）统一归一化英文原名、Babele `originalName`、双语标题、充能/频次后缀、细粒度实体类别、出版物代号、规则代际（`2014` / `2024`）、母职业上下文以及法术环阶、挑战等级与 `baseItem` 不变量，并在运行期可选消费 `truesight` 已确认的同组审核关系：

- **机制与视觉分层复用**：启用 `reuseOfficialSrd` 时，原生 `Activities`、`Advancement` 与 `ActiveEffect` 仅在同代际官方规则书及扩展合集的精确或重印对应（`explicit` / `strict-identity` / `same-edition-reprint`）下继承；未命中同代际合集且无显式 `sideData.img` 时，允许按 `visual-sibling` 借用跨代际同名条目或基础武器/护甲图标（怪物同步只读对齐内嵌动作图标，保留转换后的数值与伤害骰）。
- **受控本地合集图标借用**：世界设置 `reuseInstalledPackIcons` 默认开启；在官方合集未提供图标时，自动从本机其他已安装内容合集中仅借用图标与立绘（同时作用于 Quick Insert / Slow Insert 虚拟检索索引与按需预览/导入，绝不混入第三方规则机制），并在检测到 `modules/512-zh-fix/thumbs/map.json` 时自动映射为轻量缩略图。
- **存量世界文档认领与可控刷新**：`api.matchWorldDocumentToSnapshot(worldDoc, options)` 同时支持凭 `flags.neptunium` 显式回溯及将既有非 Neptunium 文档无歧义对齐至当前快照；配合 `api.scanWorldUpdates(options)`、`api.applyWorldUpdates(options)` 与 GM 专属的 **世界刷新** 标签页，GM 可在切换快照后只读比对差异并按“仅文本 / 仅机制 / 完整刷新”显式更新，同时保留自定义立绘、Token、GM 笔记、外部自动化接管状态与角色已选进度。
- **跨模组只读协作契约**：面向 Truesight、Slow Insert、Cold Fish、`fvtt-zh-aliases` 与重度自动化模组的 `flags.neptunium` 写保护、虚拟合集 `delivery: "fallback"` 分层、公开 `api`（`apiVersion: 1`）及 `neptuniumSnapshotChanged` Hook 约定见 [ECOSYSTEM_CONTRACT.md](ECOSYSTEM_CONTRACT.md)。

## 规则质量防线与隔离实机验收

`dnd5e` `5.3.x` 对公式路径、Activity 消费目标、先天施法缩放与图标路径存在严格的模型契约，纯散文解析亦难以完整表达多分支、区域危害、阶段状态或职业资源勘误。纯领域转换管线内置跨实体声明式模板编译器与纯数据配方登记表（`recipes/` 与 `side-data.mjs`）及 `dnd5e` `5.3.3` 规则防线，在保持 `2014` 与 `2024` 规则版本隔离的前提下归一化公式、资源标识符与中英文条件附加伤害拆分。

离线全量语料核对器独立于转换器语义解析，直接扫描转换产物的结构合法性、核心图标路径真实性与未闭合标签：

```bash
node tools/lint-corpus.mjs --chinese-dir "<5etools-local>" --english-zip "<plutonium.zip>"
node tools/lint-corpus.mjs --snapshot "<Data>/neptunium-snapshots/<snapshot-id>"
```

针对全量法术的分层语义准确率与交互安全审计（L0–L3 分级统计、缺陷分桶与分层抽样复核清单）独立运行，也可接入在 Foundry 浏览器控制台用 `tools/probes/export-reference-spells.mjs` 导出的官方参考集做字段差分比对：

```bash
node tools/audit-spells.mjs --chinese-dir "<5etools-local>" --english-zip "<plutonium.zip>" --report output/spell-audit.json --markdown output/spell-audit.md
node tools/audit-spells.mjs --snapshot "<Data>/neptunium-snapshots/<snapshot-id>" --reference-json "<foundry-reference-spells.json>"
```

验证真实 Foundry V13 + `dnd5e` `5.3.x` 运行行为时，先生成临时实机验收夹具（默认输出到 `output/live-verify-fixture.json`，不写入可发行 `module/` 目录），再通过工作区隔离调试启动器软链本模块并在测试世界浏览器控制台中执行 `tools/probes/live-verification.mjs` 的 `runLiveVerificationSuite(fixture)`，一次性检验 `DataModel` 持久化字段保留、伤害骰/DC/扣费结算与 `AdvancementManager` 1→20→3→20 升降级一致性：

```bash
node tools/verify-foundry.mjs stage --chinese-dir "<5etools-local>" --english-zip "<plutonium.zip>"
node ../../tools/fvtt-dev.mjs --world <world> --link neptunium --fresh
node tools/verify-foundry.mjs clean
node ../../tools/fvtt-dev.mjs --world <world> --clean
```
