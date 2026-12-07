# Neptunium

面向 Foundry V13 + `dnd5e` `5.3.x` 的 5etools 按需内容桥梁：以本地不可变双语快照为基础，按英文规则结构生成标准原生 `dnd5e` 文档，并按桌面偏好语言呈现展示名称与说明文本。产品目标、实现架构、当前路线与跨模组只读协作契约分别见 [DESIGN.md](DESIGN.md)、[IMPLEMENTATION.md](IMPLEMENTATION.md)、[ROADMAP.md](ROADMAP.md) 与 [ECOSYSTEM_CONTRACT.md](ECOSYSTEM_CONTRACT.md)。

## 目录结构

| 路径 | 职责 |
| --- | --- |
| `module/` | Foundry V13 可安装模块源码（原生 ESM，零构建） |
| `tools/` | 快照生命周期 CLI、离线 `5etools-uni` 语料投影构建、Babele 静态补缺生成器、静态校验与打包脚本 |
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

GM 可以在 Foundry 浏览器内打开 Neptunium 窗口（侧栏启动按钮，或物品、角色、日志与随机表目录顶部的 Neptunium 按钮），通过 **本地快照** 标签页直接选择单个本地 `5etools-uni`（`local-5etools`，包含 `catalog/` 与 `entities/`）目录构建全实体 Snapshot v2（`schemaVersion: 2`）快照、切换激活版本与归档旧快照，不再需要单独选择英文上游或执行双语配对与冲突审计；本地快照与世界刷新等管理页收在页眉右端的“快照与维护”按钮之后，展开后显示快照药丸与“重新载入”按钮（重新读取快照清单与索引）。条目通过拖放导入：把列表行、详情图片或详情底部的拖放手柄拖到侧栏目录、角色卡、合集或画布上，落点决定创建位置，拖放栏中的名称与描述语言选项随载荷生效。

目录默认包含仅英文、仅中文和双语记录；名称、正文按实际可用语言交付，行、详情、Quick Insert 与交付摘要标明语言状态（`bilingual` / `en-only` / `zh-only`）。环阶缺失显示“未知”，可单独筛选，**不计入戏法**。怪物的 CR、类型、体型也区分未知。若之前保存了筛选，可展开“更多筛选”查看计数，或用“清除筛选”恢复全部。无专用转换器的类别可在综合条目查看渲染后的 AST 正文与结构化属性。某一索引或单条预览失败不会清空其他可读取的目录。

Snapshot v2（`schemaVersion: 2`）直接存储 `5etools-uni` 的 `UniRecord`（含全局唯一 `UniRecord.id` 键、预归一 `stats` 与 `{ en, zh }` Rich-Text AST）以及按实录构建的轻量事实索引，读取器全程懒加载、无需回查分片，也不兼容旧版 v1 快照（请从 `local-5etools` 目录重新构建）。魔法变体保留为模板条目（`subprop: "magicvariant"`），不做笛卡尔展开。导入后 `dnd5e` 可以初始化原生字段，交付摘要单独指出来源缺失，不把系统默认说成原书规则。离线 Babele 只从可严格对应的真实双语快照或本合集已有的精确译文补缺，不翻译单语条目，也不从另一合集的同名文档猜译文。

**导入和恢复是两次不同的选择。** 启用 CPR 时，是否把拖入的条目移交给 CPR / GPS 等外部自动化由世界设置 `preferExternalAutomationOnImport` 与落点决定（默认只移交独立世界物品与玩家角色上的物品），预览摘要提前标出将采用的来源；未命中同代际候选不移交。Neptunium 不再是 Medkit 中的一个来源。

需要离线生成静态 Babele 补全翻译包或构建、查看、切换与清理快照时，可使用 `tools/` 下的命令行工具（Babele 补缺生成器支持从 GM 导出的 Foundry 合集 JSON、已有/精选 Babele 目录与激活快照按需产包，并自动保护 `chris-premades`、`gambits-premades`、`midi-item-showcase-community` 英文原名与清理粘连后缀；`snapshot.mjs` 支持全 19 类规则实体与自适应分片）：

```bash
node tools/snapshot.mjs build --store "<Data>/neptunium-snapshots" --id "<snapshot-id>" --corpus-dir "<local-5etools>" --entities all --sharding adaptive
node tools/snapshot.mjs list --store "<Data>/neptunium-snapshots"
node tools/snapshot.mjs inspect --store "<Data>/neptunium-snapshots" --id "<snapshot-id>"
node tools/snapshot.mjs activate --store "<Data>/neptunium-snapshots" --id "<snapshot-id>"
node tools/snapshot.mjs delete --store "<Data>/neptunium-snapshots" --id "<snapshot-id>"
node tools/babele-gap-pack.mjs --packs "<exported-packs.json|dir>" --store "<Data>/neptunium-snapshots" --out "<Data>/translations/neptunium-babele"
```

## 规范条目对应与分层视觉富化

预览和导入通过 Truesight 读取当前用户可见的同组成员（确定性对应及已审核关系），不按名称扫描已安装合集。没有可读目录时，仅识别带自身来源标记的世界副本，交付 Neptunium 自身转换。

- **按维度组装**：预览和导入从同代际可见成员中分别选择机制与视觉，摘要分别列出两个来源。世界设置 `localMechanicsReuseMode` 控制机制范围：`all` 接受官方规则书、SRD 与通过 5.3 安全校验的热合集，`official-only` 只接受官方书与 SRD，`off` 保留 Neptunium 机制。显式覆写配方可保留自己的机制。
- **图标与立绘**：机制设置不拦截组装时借图；优先保留显式图标，不借另一规则代际的同名条目。怪物只借立绘、Token 和对应内嵌条目图标，不修改转换出的数值与动作。全局检索显示条目自身的索引图标，不加载同组文档或冷库。
- **存量世界文档刷新**：GM 在 **世界刷新** 页只读扫描，查看文本、规则机制与视觉的差异（包括机制来源变化），选择文档后应用“仅文本 / 仅机制 / 仅视觉 / 完整刷新”。已标记文档凭自身出处定位；勾选“包含由 Truesight 识别的未标记文档”后，只有同组恰有一个 Neptunium 虚拟条目的文档可刷新。单维度不认领，完整刷新才写入身份（外部接管除外）。自定义立绘、Token、GM 笔记及角色已选进度保留；在这四种普通模式中，已被外部自动化接管的文档只允许更新文本。脚本入口为 `api.resolveSnapshotEntryForDocument`、`api.scanWorldUpdates` 与 `api.applyWorldUpdates`，见[生态契约](ECOSYSTEM_CONTRACT.md)。
- **跨模组只读协作契约**：面向 Truesight、Slow Insert、Cold Fish、`fvtt-zh-aliases` 与重度自动化模组的 `flags.neptunium` 写保护、虚拟合集 `delivery: "fallback"` 分层、公开 `api`（`apiVersion: 1`）及 `neptuniumSnapshotChanged` Hook 约定见 [ECOSYSTEM_CONTRACT.md](ECOSYSTEM_CONTRACT.md)。

### GM：恢复一项已接管的机制

1. 打开 **世界刷新**。要处理角色卡上的物品，先勾选包含角色内嵌物品，再扫描。若要为非 Neptunium 导入的条目恢复机制，还需开启 Truesight 未标记文档识别；同组必须只有一个 Neptunium 条目。
2. 找到标有 **接管方：CPR / GPS / MISC** 的对应行。展开 **恢复 Neptunium 机制**，核对目标机制来源、活动、效果及将改变的字段。这里的“Neptunium 机制”是该条目**本次不移交外部自动化时**的组装结果，可能来自配方、官方书或 SRD。
3. 单独勾选 **仅对「该文档」执行**，点击其恢复按钮。普通全选、仅机制和完整刷新均不执行此操作。名称、正文、图像、GM 笔记、来源身份及角色已选成长进度保持不变；刷新后原提供方不再被记为已应用。
4. 标有 **遗留 Medkit 来源** 的行不同：CPR 已找不到 `neptunium` 来源合集，无法核对旧版本。逐项确认 **清理遗留 Medkit 来源** 只移除旧标记，不改机制，不认领未匹配的物品。没有后台迁移；如果来源或身份在确认前变了，请重新扫描。

## 规则质量防线与隔离实机验收

`dnd5e` `5.3.x` 对公式路径、Activity 消费目标、先天施法缩放与图标路径存在严格的模型契约，纯散文解析亦难以完整表达多分支、区域危害、阶段状态或职业资源勘误。纯领域转换管线内置跨实体声明式模板编译器与纯数据配方登记表（`recipes/` 与 `side-data.mjs`）及 `dnd5e` `5.3.3` 规则防线，在保持 `2014` 与 `2024` 规则版本隔离的前提下归一化公式、资源标识符与中英文条件附加伤害拆分。

离线全量语料核对器独立于转换器语义解析，直接扫描转换产物的结构合法性、核心图标路径真实性与未闭合标签：

```bash
node tools/lint-corpus.mjs --corpus-dir "<local-5etools>"
node tools/lint-corpus.mjs --snapshot "<Data>/neptunium-snapshots/<snapshot-id>"
```

针对全量法术的分层语义准确率与交互安全审计（L0–L3 分级统计、缺陷分桶与分层抽样复核清单）独立运行，也可接入在 Foundry 浏览器控制台用 `tools/probes/export-reference-spells.mjs` 导出的官方参考集做字段差分比对：

```bash
node tools/audit-spells.mjs --corpus-dir "<local-5etools>" --report output/spell-audit.json --markdown output/spell-audit.md
node tools/audit-spells.mjs --snapshot "<Data>/neptunium-snapshots/<snapshot-id>" --reference-json "<foundry-reference-spells.json>"
```

验证真实 Foundry V13 + `dnd5e` `5.3.x` 运行行为时，先生成临时实机验收夹具（默认输出到 `output/live-verify-fixture.json`，不写入可发行 `module/` 目录），再通过工作区隔离调试启动器软链本模块并在测试世界浏览器控制台中执行 `tools/probes/live-verification.mjs` 的 `runLiveVerificationSuite(fixture)`，一次性检验 `DataModel` 持久化字段保留、伤害骰/DC/扣费结算与 `AdvancementManager` 1→20→3→20 升降级一致性：

```bash
node tools/verify-foundry.mjs stage --corpus-dir "<local-5etools>"
node ../../tools/fvtt-dev.mjs --world <world> --link neptunium --fresh
node tools/verify-foundry.mjs clean
node ../../tools/fvtt-dev.mjs --world <world> --clean
```
