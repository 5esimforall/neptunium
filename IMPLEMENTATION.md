# Neptunium 实现与管线架构

本文档以当前仓库源码为准，通过端到端全景图与四个子系统架构图说明 Neptunium 的三层代码结构、数据流向、裁决优先级与生态协同边界；依 [AGENTS.md](AGENTS.md) 约定，凡调整管线结构、模块边界、裁决顺序、运行设置或 Hook 的实现变更，须同步更新本文。产品愿景见 [DESIGN.md](DESIGN.md)，跨模组协议与公开 API 细节见 [ECOSYSTEM_CONTRACT.md](ECOSYSTEM_CONTRACT.md)，阶段路线见 [ROADMAP.md](ROADMAP.md)，目录与常用命令见 [README.md](README.md)。

## 一、三层实现架构

Neptunium 严格维持**离线工具层 / 纯领域核心 / Foundry 运行壳层**三层隔离：纯领域逻辑不接触 Node 内置模块或 Foundry 全局状态，既可直接在浏览器 Worker 中构建快照，也可在 Node 中零模拟运行单元测试与全量语料审计。

| 层次 | 目录位置 | 运行约束与职责边界 | 核心代表模块 |
| --- | --- | --- | --- |
| **离线工具与验证层** | `tools/` | 依赖 Node.js 与 `fvtt` 工作区工具链；负责 CLI 快照构建与删旧、Babele 静态补缺生成器、静态打包、语料结构检查、法术语义审计、术语校验及实机验收夹具编排 | [snapshot.mjs](tools/snapshot.mjs)、[babele-gap-pack.mjs](tools/babele-gap-pack.mjs)、[lint-corpus.mjs](tools/lint-corpus.mjs)、[audit-spells.mjs](tools/audit-spells.mjs)、[check-terminology.mjs](tools/check-terminology.mjs)、[verify-foundry.mjs](tools/verify-foundry.mjs) |
| **纯领域核心层** | `module/scripts/domain/` | 零 Node 内置依赖、零 Foundry 全局引用；负责源码展开、双语配对、19 类原生 `dnd5e` 转换、声明式配方编译与裁决、来源分级与 5.3 安全校验、虚拟索引身份证据、快照内引用与离线补译查找、按维度组装与出处投影、差异刷新规划与 Medkit 版本指纹 | [snapshot-builder.mjs](module/scripts/domain/builder/snapshot-builder.mjs)、[virtual-index-evidence.mjs](module/scripts/domain/virtual-index-evidence.mjs)、[spell-converter.mjs](module/scripts/domain/spell-converter.mjs)、[registry.mjs](module/scripts/domain/recipes/registry.mjs)、[source-tier.mjs](module/scripts/domain/source-tier.mjs)、[entry-correspondence.mjs](module/scripts/domain/entry-correspondence.mjs)、[compose.mjs](module/scripts/domain/compose.mjs)、[world-refresh.mjs](module/scripts/domain/world-refresh.mjs)、[cpr-medkit.mjs](module/scripts/domain/cpr-medkit.mjs) |
| **Foundry V13 运行壳层** | `module/scripts/runtime/`、`module/scripts/shared/`、`module/scripts/main.mjs` | 面向 Foundry V13 + `dnd5e` `5.3.x`；负责设置注册与一次性遗留迁移、浏览器端流式读取与 `FilePicker` 写入、LRU 分片缓存、读取 Truesight 可见成员与识别自身世界副本（`entry-catalog.mjs`）、ApplicationV2 浏览窗口（含客观标签与 `delivery-summary.mjs` 交付摘要，`dnd5e` 枚举标签由 [dnd5e-labels.mjs](module/scripts/runtime/dnd5e-labels.mjs) 读取 `CONFIG.DND5E`）、Bifrost 共享桥接、按需物化导入、`preUpdate*` 写保护与 CPR Medkit 桥接 | [main.mjs](module/scripts/main.mjs)、[snapshot-client.mjs](module/scripts/runtime/snapshot-client.mjs)、[entry-catalog.mjs](module/scripts/runtime/entry-catalog.mjs)、[delivery-summary.mjs](module/scripts/runtime/delivery-summary.mjs)、[importer.mjs](module/scripts/runtime/importer.mjs)、[ecosystem-bridge.mjs](module/scripts/runtime/ecosystem-bridge.mjs)、[cpr-medkit-bridge.mjs](module/scripts/runtime/cpr-medkit-bridge.mjs)、[world-refresh-service.mjs](module/scripts/runtime/world-refresh-service.mjs) |

跨模组零依赖桥接文件位于 `module/scripts/shared/`（[truesight-pack-bridge.mjs](module/scripts/shared/truesight-pack-bridge.mjs)、[quick-insert-bridge.mjs](module/scripts/shared/quick-insert-bridge.mjs)、[drop-interceptor.mjs](module/scripts/shared/drop-interceptor.mjs)、[lru-cache.mjs](module/scripts/shared/lru-cache.mjs)），由兄弟项目 [Bifrost](../bifrost/README.md) 统一维护并通过 `pnpm run sync:shared` 做零漂移校验。拖放拦截在 `ready` 时安装：世界启用 libWrapper 时以 `neptunium` 名义注册 `MIXED` 包装，与 Moulinette 等其他 libWrapper 包装及 Cold Fish 的同类包装共存；未启用时直接替换 `fromDropData` 并逐层透传，机制细节见 Bifrost README。

浏览窗口由 [browser-app.mjs](module/scripts/runtime/browser-app.mjs) 组装法术、怪物、综合条目、本地快照与世界刷新五个标签页并注入共享上下文；世界刷新标签页（[world-refresh-tab.mjs](module/scripts/runtime/world-refresh-tab.mjs)）仅对 GM 且存在刷新服务时可用，不可用的标签按钮隐藏，导航请求与持久化状态中的该标签回落到法术页。页眉只含标签栏、跳转快照页的快照药丸与“重新载入”按钮；法术审核模式开关与复制报告由法术页持有并放在其筛选行。前三个标签页共用 [entity-tab-shell.mjs](module/scripts/runtime/entity-tab-shell.mjs) 的列表—详情壳层与导入控件：标签页以声明式筛选描述（`FacetDescriptor`：键、控件类型、“全部”文案、选项生成、值解析）列出专属维度，规则代际、来源、资料库、配对四个通用维度由 `createCommonFacets` 提供；壳层据此生成控件与无障碍标签，持有并持久化筛选状态，负责回填、重置与事件，并渲染列表空状态与详情状态阶梯（无快照 / 索引载入 / 快照为空 / 预览载入 / 预览失败 / 未选择），标签页只渲染已载入的文档。列表行同样由壳层构建：统一的“中文名 · 英文名”标题、来源徽章与拖放载荷，标签页经 `describeRow` 只提供实体类型、元数据行与额外徽章；筛选变化使选中条目落出结果时，壳层改选首条结果，结果为空则回到未选择状态。列表是单选 `listbox`，选中行以 roving `tabindex` 作为唯一 Tab 停靠点；上下键、PageUp / PageDown 与 Home / End 在筛选结果内移动选中并跨页，壳层截停已处理的按键，避免 Foundry 画布快捷键同时响应；左右键与空格在列表中无动作，同样截停，以免平移画布或暂停游戏。搜索框在输入法组字期间暂缓筛选，`compositionend` 后按提交文本筛选一次。有搜索词且排序为默认时，三个标签页的纯领域排序函数改用 [index-sort.mjs](module/scripts/domain/index-sort.mjs) 的 `rankEntriesByRelevance`（名称精确 > 前缀 > 包含 > 其他字段，同级按官方 > 本地自制 > 第三方、再按偏好代际与原顺序）；偏好代际由浏览窗口读取世界设置 `dnd5e.rulesVersion` 后传入，领域层不触及 Foundry 全局。详情页顶部药丸区（`.np-pills`）仅展示来源+页码、规则代际、环阶/学派/CR/文档类等客观规则身份；机制底板、立绘来源、CPR/GPS 移交与单次保留底板勾选、双语配对、既有世界文档标记与本地合集跳过原因提示统一收拢在紧随其后的 `.np-delivery-summary` 摘要条中（[delivery-summary.mjs](module/scripts/runtime/delivery-summary.mjs)），并从属性表中移除旧 `Field.Automation` 行；法术审核模式下未定论抽样条目显示中性 `"○"`（`.np-review-pending`）。列表下方是三个条目标签页与审计表共用的分页器（[page-navigator.mjs](module/scripts/runtime/page-navigator.mjs)）：页码框为可输入的 `spinbutton`，跳页只换页不改选中，页码随视图状态持久化。筛选栏常显搜索、专属维度与排序，`group: "more"` 的维度收进计数的“更多筛选”折叠区（展开状态随视图状态持久化），并提供“清除筛选”；标签页的 `renderDocument` 返回导入栏，由壳层追加到详情末尾并吸附底部；当前用户没有任何导入目标时，导入栏只保留名称与描述语言选项，以按文档类说明缺少的创建权限代替目标列表与导入按钮。用户操作的结果经共享的 `BrowserFeedback` 汇报：成功与部分成功走 Foundry toast，失败进入唯一一条可关闭的 `role="alert"` 横幅，切换标签页或合集类别、开始下一次操作时清除。带数量的短语经共享上下文的 `tp` 按界面语言的 CLDR 复数类别读取 `NEPTUNIUM.<键>.<类别>`，缺失时回落 `.other`；中文只需提供 `.other`，`tools/check.mjs` 据此比较各语言的键集。详情中的转换 HTML 经壳层的 `setRichHtml` 显示：载入预览后调用 Foundry `TextEditor.enrichHTML`（隐藏密文）渲染内联掷骰与内容链接，结果按原 HTML 缓存，重绘同一预览时同步复用；导入的文档保留未渲染的原文。页眉标签栏采用 `tablist` / `tab` / `tabpanel` 语义，左右键与 Home / End 在标签间切换并移动焦点。Foundry 侧栏的物品、角色、日志与随机表目录各有一个入口按钮（[sidebar-button.mjs](module/scripts/runtime/sidebar-button.mjs) 的 `DIRECTORY_ENTRY_POINTS`），按条目导入后的文档类列出可达的标签与类别：浏览器当前停留的目标属于该目录时保持，否则打开首个目标。`openBrowser`（含 Quick Insert 与目录入口）与标签按钮统一调用 `navigate({ tab, key })`：窗口关闭或快照仍在加载时只记录“标签 + 条目”意图，由下一次完成的快照加载聚焦条目。导入、快照操作与世界刷新共用一个可订阅的忙碌状态（[runtime-utils.mjs](module/scripts/runtime/runtime-utils.mjs) 的 `createBusyState`）；导入按钮、快照卡片与构建器控件以及世界刷新控件经 `createBusyControls` 绑定它，任一操作开始即同步禁用，各控件另按自身前置条件（有导入目标、有激活快照、已选条目等）启用。快照卡片以本地化时间显示创建时刻，并按纯领域 [snapshot-health.mjs](module/scripts/domain/snapshot-health.mjs) 的 `assessSnapshotHealth` 对清单统计的判定显示警示药丸与说明。

---

## 二、全景端到端管线总览

Neptunium 将规则资料流划分为离线不可变快照准备、纯领域按需转换与组装，以及运行期三条核心通道（全局检索、按需导入与自动化协同、存量可控刷新）和一条离线 CLI 通道（静态 Babele 补缺生成）。运行期世界定制配方与 API 配方绕过快照构建，直接汇入纯领域裁决链生效。

```mermaid
flowchart TD
    subgraph SG_SRC["1. 规则源与扩展输入"]
        P_EN["英文 5etools 规则源 (Zip / GitHub)"]
        P_ZH["中文规则源 · 第三方库 · ours 自制"]
        P_REC_RT["运行期配方: world customRecipesJson / API"]
    end

    subgraph SG_SNAP["2. 离线构建与不可变快照层"]
        P_BUILD["双入口构建: GM 工作台或 CLI snapshot.mjs"]
        P_PAIR["源码展开、ours 配方校验与严格双语配对"]
        P_STORE[("本地不可变快照库 Data/neptunium-snapshots")]
        P_AUDIT["审计清单 audit/skipped.csv · 版本切换"]
    end

    subgraph SG_DOM["3. 纯领域核心引擎 (零 Node/Foundry 依赖)"]
        P_CLI["轻量索引；旧版歧义字段按桶回查同快照分片（LRU）"]
        P_CONV["19 类实体转换: 英文定规则、语言轨定文本"]
        P_LAYER["配方/侧载 → 原生底座与显式图标、复用约束"]
        P_COMPOSE["composeDocument：文本 / 机制（含 5.3 闸门）/ 视觉 → 文档与出处"]
        P_CORR["entry-correspondence：快照内引用与离线补译"]
        P_ID["ecosystem：从索引重建原名、书目与原生类型上下文"]
        P_QA["离线质量防线: corpus linter · spell auditor"]
    end

    subgraph SG_RT["4. Foundry V13 运行壳层"]
        P_CAT["entry-catalog：用虚拟 UUID 与自身世界副本查询同组，加载可见成员"]
        P_SEARCH["全局检索与 8 类虚拟合集 (delivery: fallback)"]
        P_IMP["浏览预览 (客观药丸 + delivery-summary)、拖放拦截与按需物化导入"]
        P_MED["CPR Medkit：同代际只读探测、创建后移交、虚拟提供方"]
        P_REF["存量世界文档比对与可控刷新"]
    end

    subgraph SG_OFF["离线工具层 (tools/)"]
        P_BAB["CLI 静态 Babele 补缺生成与译名净化"]
    end

    subgraph SG_ECO["5. 世界文档与外部生态"]
        P_WORLD[("标准原生 dnd5e 世界文档 + flags.neptunium")]
        P_ECO_FIND["Quick Insert · Truesight · Slow Insert · Cold Fish (只读轻索引/Preview)"]
        P_ECO_AUTO["fvtt-zh-aliases · CPR / GPS / MISC · Midi-QOL / DAE"]
        P_ECO_BAB[("Data/translations/neptunium-babele")]
    end

    P_EN --> P_BUILD
    P_ZH --> P_BUILD
    P_BUILD --> P_PAIR
    P_PAIR --> P_STORE
    P_PAIR --> P_AUDIT
    P_STORE -->|"index / shards"| P_CLI
    P_STORE -.->|"全量扫描 / 审计"| P_QA
    P_CLI -->|"ShardRecord"| P_CONV
    P_REC_RT -->|"免重建快照生效"| P_LAYER
    P_CONV --> P_LAYER
    P_CORR -->|"解析快照内依赖引用"| P_IMP
    P_CAT -->|"resolveComposeMembers：已加载的可见成员"| P_COMPOSE
    P_LAYER -->|"base"| P_COMPOSE
    P_MED -.->|"仅可移交的 Item：只读探测结果与目标偏好"| P_COMPOSE
    P_WORLD -->|"同一快照、prop、key 的可见副本"| P_CAT
    P_CLI -->|"只投影来源事实，未知不作识别证据"| P_ID
    P_ID --> P_SEARCH
    P_SEARCH -->|"候选证据，Truesight 判定成员"| P_ECO_FIND
    P_ECO_FIND -.->|"catalog.read(seeds)：确定性 + 已审核；不读冷库"| P_CAT
    P_COMPOSE -->|"document + provenance → DeliverySummary"| P_IMP
    P_IMP --> P_WORLD
    P_IMP -->|"Item 创建后，按出处与单次选择移交"| P_MED
    P_WORLD <-->|"Medkit 双向切换与写保护"| P_MED
    P_MED <--> P_ECO_AUTO
    P_CAT -->|"自身出处或同组唯一 fallback 条目"| P_REF
    P_COMPOSE -->|"重转并组装，排除刷新目标本身"| P_REF
    P_CAT -->|"自身出处或同组唯一 fallback 条目"| P_MED
    P_COMPOSE -->|"排除外部自动化的组装文档"| P_MED
    P_WORLD <-->|"差异扫描与受控更新"| P_REF
    P_CORR --> P_BAB
    P_STORE -->|"双语译名索引"| P_BAB
    P_BAB --> P_ECO_BAB
```

---

### 从快照事实到可见条目

| 阶段 | 来源、缺失及失败的处理 |
| --- | --- |
| 建索引 | [source-facts](module/scripts/domain/source-facts.mjs)、[法术配对](module/scripts/domain/builder/spell-pairing.mjs)、[怪物配对](module/scripts/domain/builder/monster-pairing.mjs) 区分零值和未声明值。未给环阶写 `null`；缺 CR/类型/体型无数值证据。魔法变体只展开上游声明的名称模板；显式条目与派生条目撞键也写[配对审计](module/scripts/domain/builder/pairing-core.mjs)。无法建立唯一键的记录保留在审计，不创建第二个同键文档。 |
| 读旧快照 | [snapshot-client](module/scripts/runtime/snapshot-client.mjs) 识别可选 `manifest.indexFactsVersion: 1`。旧的 `levelUnknown` 优先于数字；对旧写入器可能代填的未标记零环、材料零价/未消耗、中型、空 CR 或 humanoid 种族证据，只回查同快照相关桶，并发上限 3，复用 LRU，不落盘；读不到就保留目录行并撤去不确定值。新索引不需为这些字段读取分片。 |
| 浏览与检索 | [通用页壳](module/scripts/runtime/entity-tab-shell.mjs)、[综合目录](module/scripts/runtime/generic-entity-tab.mjs)、[快照审计](module/scripts/runtime/snapshots-tab.mjs)：默认单语/双语均可见，行、详情与交付摘要说明配对状态；未知环阶不匹配戏法，数值正反序均排在已知值之后。已保存的可用筛选仍会恢复，隐藏控件不参与过滤。无专用交付规格的 reward/object/vehicle/bastion/deck 可查原始两侧，不提供误导性的原生拖放。审核报告缺名称时明确显示整条规范键。 |
| 转换与交付 | [文本选择与标签](module/scripts/domain/text-renderer.mjs) 先渲染各自语言侧再选正文；回退不是翻译。职业/子职业没有英文原名时只用稳定内部标识，不由中文名或旧键造英文出处。未提供法术环阶不写 `system.level`、不生成戏法/升环缩放；原生文档所需的默认值不是来源事实。[交付摘要](module/scripts/runtime/delivery-summary.mjs) 从 `flags.neptunium.missingSourceFields` 显示缺哪些来源字段；读取或转换失败留在原行就地报错。 |
| 外部消费者 | [生态桥](module/scripts/runtime/ecosystem-bridge.mjs) 只发布可交付类型；索引部分不可读时发布其余可用类型、返回 `failedIndexes` 并允许重试，全部请求的实体索引失败则撤下旧注册。共享 Quick Insert 中的去重、范围及权限门槛不是本地目录过滤器。 |
| 离线翻译 | [gap-matcher](tools/lib/babele/gap-matcher.mjs) 严格核对来源、类型和英文名；[gap-generator](tools/lib/babele/gap-generator.mjs) 复核分片实际具有英、中两侧，仅输出已有译文字段。保留精确到本合集/文档的精选或参考译文；不再用异书或跨合集同名传播译文；受保护包不写名称。 |


## 三、子系统管线拆解

### 子系统一：离线快照构建与版本生命周期

快照构建同时支持浏览器内 GM 工作台（[snapshot-manager.mjs](module/scripts/runtime/snapshot-manager.mjs)）与离线 Node CLI（[snapshot.mjs](tools/snapshot.mjs)），两者共用纯领域构建核心 [snapshot-builder.mjs](module/scripts/domain/builder/snapshot-builder.mjs)。构建期间保持现役快照不受影响，落盘时严格最后写入 `manifest.json`，最后才原子更新 `registry.json` 并由运行期失效本地缓存、原地替换虚拟合集。

```mermaid
flowchart TD
    S1_WEB["GM 浏览器目录/ZIP 读取 (browser-source-reader)"] --> S1_VFS
    S1_CLI["Node 本地目录/ZIP/镜像读取 (tools/lib/sources)"] --> S1_VFS
    S1_VFS["统一 VirtualSourceFS + source-loader"] --> S1_EXP
    S1_VFS --> S1_REC["加载与校验 ours/recipes(.json)"]
    S1_EXP["展开 _copy 继承链与 magicvariant 魔法变体"] --> S1_PAIR
    S1_REC --> S1_PAIR
    S1_PAIR["严格三轨配对 (pairing-core · spell/monster/entity)"] --> S1_AUDIT["生成 audit/skipped.csv (冲突与缺漏)"]
    S1_PAIR --> S1_PACK["19 类来源事实索引（indexFactsVersion: 1）、自适应分片与来源目录"]
    S1_PAIR --> S1_EXCLUDE["无法建键或键冲突 → 快照审计、计数与浏览器入口"]
    S1_PACK --> S1_HASH["计算全量 SHA-256 contentHash 与 manifest.json (含 recipeIndexCount)"]
    S1_HASH -->|"浏览器: FilePicker.upload"| S1_FSTORE["foundry-file-store (manifest 最后写入)"]
    S1_HASH -->|"CLI: 原子落盘"| S1_NSTORE["tools/lib/snapshot-store"]
    S1_FSTORE --> S1_REG[("不可变快照目录 + registry.json (禁止覆写既有 ID)")]
    S1_NSTORE --> S1_REG
    S1_REG --> S1_LIFE["生命周期: 显式激活 / 回退 / 逻辑归档 / CLI 物理清理"]
    S1_LIFE -->|"切换 activeSnapshotId"| S1_CACHE["清空 snapshot-client · importer 快照缓存并触发 neptuniumSnapshotChanged"]
    S1_CACHE --> S1_SYNC["ecosystem-bridge 原地原子替换虚拟合集 + Medkit 缓存失效"]
```

- **预处理与展开**：`_copy` 继承由 [copy-expander.mjs](module/scripts/domain/builder/copy-expander.mjs)、[copy-mod-ops.mjs](module/scripts/domain/builder/copy-mod-ops.mjs) 与 [copy-vars.mjs](module/scripts/domain/builder/copy-vars.mjs) 处理；魔法武器与护甲变体由 [magic-variant-expander.mjs](module/scripts/domain/builder/magic-variant-expander.mjs) 按经典/2024 版本兼容性展开。
- **零猜测配对**：[pairing-core.mjs](module/scripts/domain/builder/pairing-core.mjs) 通过公共三轨配对引擎 `runThreeTrackPairing` 统一驱动法术/怪物/通用配对器，仅按规范 `(source, name)`、母职业上下文及规则代际（`2014` / `2024` / `unknown`）建立 `bilingual` / `en-only` / `zh-only` 三态；同名歧义与异常页码记录写入 `audit/skipped.csv`。
- **源文件警告**：加载器跳过格式错误的扩展片段、自制、侧载或配方文件时产出 `{ code, params }` 警告（[source-warning.mjs](module/scripts/domain/builder/source-warning.mjs)），构建器卡片按 `NEPTUNIUM.SourceWarning.<code>` 本地化显示，与转换说明共用 `formatCodedNotice`。
- **来源目录与自制学派**：[source-catalog.mjs](module/scripts/domain/source-catalog.mjs) 的 `buildSnapshotSourceCatalog` 汇总快照用到的出版来源写入 `index/sources.json`。自制扩充在 `_meta.spellSchools` 声明自有法术学派（第三方扩充位于 `brew/meta/<id>` 片段，本地自制位于文件 `_meta`），加载器把它们附到同一文件声明的每个来源上，目录条目以 `spellSchools`（代码 → 全称、简称）保存。浏览器的学派标签依次采用 `dnd5e` 学派、Neptunium 译名、法术自身来源声明的名称与任一索引来源为该代码声明的名称，最后回落代码。
- **自适应分片与懒加载**：索引 `index/<prop>.json` 仅包含检索、过滤和身份判定所需的轻量元数据（含配对/内联配方的 `hasRecipe: true` 标记，由 `manifest.recipeIndexCount` 汇总），完整转换数据保留在 `shards/<prop>/<bucket>.json` 中，由 [snapshot-client.mjs](module/scripts/runtime/snapshot-client.mjs) 配合 [lru-cache.mjs](module/scripts/shared/lru-cache.mjs)（全实体共享单一 LRU，默认上限 64 桶 / 16 MB / 10 分钟空闲淘汰）按需拉取；切换快照或存储路径时，`importer.invalidateCache()` 清理快照侧查找缓存。组装按次读取有效组；Neptunium 不再构建或缓存已安装合集的对应索引。

---

### 子系统二：成员 → 按维度组装 → 出处与交付摘要

预览与导入共用同一条准备路径。转换器用英文结构（`zh-only` 用中文结构）生成规则，按桌面语言生成名称和正文，合并配方与侧载，产出一份可独立使用的原生底座。运行壳层只负责取得成员、探测本次目标和写入；不再为法术、通用条目或怪物分别挑一个合集并合并。

```mermaid
flowchart TD
    S2_REC["ShardRecord：结构源、双语文本、配方与侧载"] --> S2_BASE["转换器 → base：原生文档、显式图标出处、机制复用约束"]
    S2_SEED["虚拟 UUID + flags.neptunium 识别的可见世界副本"] --> S2_GROUP["Truesight catalog.read(seeds)：当前客户端的有效同组 UUID"]
    S2_GROUP --> S2_MEM
    S2_SEED -->|"未成组的自身副本只报告已存在"| S2_MEM
    S2_MEM["resolveComposeMembers：按 UUID 去重、按合集分级；只加载可见成员"] --> S2_COMPOSE
    S2_BASE --> S2_COMPOSE["composeDocument({ base, members, preferences })"]
    S2_PREF["桌面偏好、导入目标、同代际外部探测"] --> S2_COMPOSE
    S2_COMPOSE --> S2_DOC["document：底座文本 + 实际采用的机制 + 独立挑选的视觉"]
    S2_COMPOSE --> S2_PROV["provenance：text / mechanics / visual / externalHandover、逐维度拒绝原因"]
    S2_PROV -->|"provenanceToAutomationSource + 机制来源字段"| S2_DOC
    S2_PROV -->|"provenanceToDeliverySummary"| S2_SUM["预览：机制底板、立绘、外部移交、既有世界副本"]
    S2_DOC --> S2_WRITE["显式导入原生文档（创建后移交见子系统三）"]
```

| 环节 | 模块与职责 |
| --- | --- |
| 底座 | [法术](module/scripts/domain/spell-converter.mjs)、[怪物](module/scripts/domain/monster-converter.mjs)、[物品](module/scripts/domain/item-converter.mjs)、[职业与特性](module/scripts/domain/class-converter.mjs)、[种族与背景](module/scripts/domain/origin-converter.mjs)、[表与日志](module/scripts/domain/table-journal-converter.mjs)。[配方登记表](module/scripts/domain/recipes/registry.mjs) 分开记录实际提供机制与图标的配方；[compose-base.mjs](module/scripts/domain/compose-base.mjs) 将生效的侧载限制与图标出处交给组装器。转换回落与降级仍通过 [conversion-notice.mjs](module/scripts/domain/conversion-notice.mjs) 的 `warnings` 单独报告。 |
| 成员 | [entry-catalog.mjs](module/scripts/runtime/entry-catalog.mjs) 的 `resolveComposeMembers({ prop, key }, { snapshotId, expectedType? })` 以虚拟 UUID 以及 `(prop, key, snapshotId)` 一致的可见世界副本（角色内嵌 Item 要求对角色至少有 `OBSERVER` 权限）为种子。只取 Truesight 有效组列出的 UUID，按当前文档权限过滤；热合集用 [classifyCompendiumPack](module/scripts/domain/source-tier.mjs) 分级，只按成员 ID 加载正文。已知类型不符、外部自动化包、素材包、冷库及按需虚拟合集不作供体。 |
| 降级 | 没有可读目录时只返回凭自身 flags 找到的可见 `world` 副本。未入有效组的自身副本仅标识已存在，不把旧图标或机制带回转换结果。读取失败或未索引不会触发按同名、书目或代际扫描合集。 |
| 组装 | [compose.mjs](module/scripts/domain/compose.mjs) 只接受普通数据（[类型](types/compose.d.ts)）。[source-tier.mjs](module/scripts/domain/source-tier.mjs) 负责来源分类与热合集 5.3 机制闸门；[srd-reuse.mjs](module/scripts/domain/srd-reuse.mjs) 仅提供机制字段复制、图标/怪物美术选择与指纹工具，不决定谁胜出。 |
| 交付 | [importer.mjs](module/scripts/runtime/importer.mjs) 的 `resolveDeliveryInputs` 取成员与本次偏好；输入 `externalAutomation: "excluded"` 时只组装本地实现。`composeDelivery` 返回组装文档、出处及其摘要投影。[delivery-summary.mjs](module/scripts/runtime/delivery-summary.mjs) 只渲染投影，不再查询合集或再次探测外部提供方。 |

- **文本**始终来自底座，保留英文原名与选定的名称、说明语言。**机制**只接受明确同代际的 Item 成员：官方书 → SRD → 出版商热合集 → 社区热合集，同角色按 UUID 稳定排序；跳过没有实际可复用字段的成员。热合集还须通过 5.3 闸门（原生活动、成长项或效果，拒绝旧结构和外部宏标志）。`localMechanicsReuseMode` 的 `official-only` / `off` 只限制机制；`overrideSrd` 保留底座机制，世界副本从不提供机制。规则代际不符或未知、正文不可用的成员不提供任何维度。
- **视觉**独立挑选：显式指定的图标保留，否则从同代际成员选可用非占位图，不受机制设置或热合集机制闸门约束。物品与随机表优先具体插图，通用系统分类图仅用于填补占位图。怪物保留底座数值和动作，逐一记录立绘、Token、已匹配内嵌条目图标的出处；随机表只借图，不替换表项；日志保留原生内容。摘要分别列出实际机制与立绘来源，不把“找到了成员”当作“采用了它”。
- **预览与依赖**：预览只绑定可用的真实 UUID，不创建依赖。先用 [快照侧索引](module/scripts/domain/entry-correspondence.mjs) 解析条目引用；允许复用机制时，依赖可绑定该条目同组且与引用同代际的可见官方书 / SRD 成员，否则复用自身可见世界文档。显式导入职业、子职、种族或背景时，如有缺失依赖且组装未采纳成员的 `advancement`，才物化所需特性/法术，以真实 UUID 重转底座，并用同一批成员和探测结果组装；若已采纳成员的成长项，不留下无用的世界物品。物品附带法术同样按快照引用绑定。检索列表直接使用虚拟索引行的自身图标，不读成员或合集索引。

#### 配方与侧载裁决优先级（`resolveEffectiveAutomation`）

[registry.mjs](module/scripts/domain/recipes/registry.mjs) 将十类跨实体声明式模板（`composite`、`patch`、`exclusive-modes`、`zone-hazard`、`phased-state`、`mark-rider`、`smite`、`enchant-item`、`resource-pool`、`ability-cap-asi`，校验见 [validator.mjs](module/scripts/domain/recipes/validator.mjs)，编译见 [compiler.mjs](module/scripts/domain/recipes/compiler.mjs)）与手动 `sideData` 按以下递增顺序合并（后者覆盖前者，`errata` 层优先于 `default` 层）：

| 优先级阶梯 | 来源与适用边界 | 默认 `overrideSrd` |
| --- | --- | --- |
| **1. 基础默认配方** | 内置 `builtin (default)` → 快照 `ours (default)` → 调用 `extraRecipes (default)` → 世界 `customRecipesJson (default)` → 运行期 `api (default)` | 内置/本地默认 `false`；世界/API 若显式设为 `default` 时沿用自身配置 |
| **2. 记录级配对侧载** | 快照 `recordSideData`；**上游非 `ours` 法术默认跳过机制字段仅保留安全 `img`**，`ours` 法术及其他实体完整合并；若包含实质自动化字段则清除配方溯源 | 仅当 `ignoreSrdActivities: true` 时置 `true` |
| **3. 勘误覆盖配方** | 内置 `builtin (errata)` → 快照 `ours (errata)` | 按配方自身 `overrideSrd` |
| **4. 内联声明** | 先 `englishRaw` 后 `chineseRaw` 中的内联 `sideData`/`foundry*` 与内联 `neptuniumRecipe` | 按内联字段自身声明 |
| **5. 调用覆写参数** | 显式传入的 `extraSideData` → `extraRecipes (errata)` | 按参数自身声明 |
| **6. 运行期最高优先级** | 世界设置 `customRecipesJson` → 公开 API `registerRecipes`（免重建快照即时生效） | **默认 `true`**（显式设为 `false` 可让位给 SRD） |

#### 从机制出处投影到 `flags.neptunium.automationSource`

| `provenance.mechanics.source`（实际采用者） | `automationSource` | 附带字段 |
| --- | --- | --- |
| `official-book` | `"official-book"` | 实际机制成员的 `srdSourceUuid`、`sourcePackId`、`sourcePackLabel` |
| `official-srd`（`dnd5e.*`） | `"srd-reuse"` | 同上 |
| `publisher-pack` / `community-pack`（通过 5.3 机制闸门） | `"installed-pack"` | 同上；Truesight 确认身份不豁免机制校验 |
| `recipe` | `"recipe"` | `recipeId`、`recipeOrigin`；合集接替机制时清理，不因配方只提供图标而保留 |
| `side-data` | `"side-data"` | — |
| `english-structured` / `chinese-structured` | 同名枚举值 | 英文结构 / 无英文上游的中文结构 |

Item 仅借图不写合集机制字段。Actor / RollTable 仍可用既有 `srdSourceUuid` 指向实际提供美术的一个真实合集文档，不写世界 UUID。交付时另按素材槽记录 `appliedVisuals`（见子系统四）；完整拒绝明细、`existingWorldUuid` 与待执行的外部移交只在出处/摘要中流转。

---

### 子系统三：文档落盘、外部自动化移交与统一医疗包协同

启用 CPR / GPS / MISC 等重度自动化模组时，Neptunium 通过两条正交路径与外部生态协作，并在所有持久化更新路径上通过 `preUpdate*` 守卫保住 `flags.neptunium`（含怪物内嵌特性节段身份），保证双向切换无损与随时可干净退场。

```mermaid
flowchart TD
    S3_ENT["组装 Item：externalHandover.status + 本次预览选择"] --> S3_SAVE[("创建标准原生文档，保留本地底板与 flags.neptunium")]
    S3_SAVE --> S3_GUARD["metadata-guard 监听 4 类 preUpdate*，保护既有身份"]
    S3_SAVE --> S3_HAND{"pending 且未取消，或 available 且本次主动选择？"}
    S3_HAND -->|"否 / 不同代际 / 禁止目标"| S3_STAY["保留已组装文档，不触发外部移交"]
    S3_HAND -->|"是"| S3_SUP["创建后经原有 bridge 查询外部候选，抑制自身候选"]
    S3_DROP["无预览的拖放 createItem：依既有目标策略"] --> S3_SUP
    S3_SUP --> S3_ALIAS["fvtt-zh-aliases 凭 flags.neptunium.englishName 对齐提供方目录"]
    S3_ALIAS --> S3_PICK{"排除 neptunium 后存在外部候选?"}
    S3_PICK -->|"是"| S3_APPLY["调用 itemUtils.itemUpdate 原地接管自动化 (保留中文名、正文、立绘与出处)"]
    S3_PICK -->|"否 / 异常回退"| S3_STAY

    S3_CPR["cprReady → cpr-medkit-bridge 安装虚拟按需提供方 (可 stop() 按链表还原)"] --> S3_WRAP["包装 getAllAutomations · getPreferredAutomation · getAppliedOrPreferredAutomation · isUpToDate"]
    S3_STAY --> S3_WRAP
    S3_APPLY --> S3_WRAP
    S3_WRAP --> S3_IDENT["recipes-only 类型预检 → 用自身出处或 Truesight 有效组识别"]
    S3_IDENT -->|"无法识别"| S3_DIAG["本地快照页：显示物品与原因，不注入候选"]
    S3_IDENT -->|"唯一条目，符合查询代际"| S3_SCOPE["索引与分片配方预检；独立负缓存与 LRU"]
    S3_SCOPE --> S3_COMP["externalAutomation: excluded → 组装文本、本地机制、视觉；移交不适用"]
    S3_COMP --> S3_VER["计算纯机械指纹 {originTag}+{8hex} 驱动 isUpToDate (1 最新 / 0 橙灯可更新 / -1 失配)"]
    S3_VER --> S3_SW["玩家在统一 Medkit 内双向无损切换: CPR / GPS / MISC ↔ Neptunium 配方 ↔ None (纯原生)"]
```

> [!NOTE]
> [computeNeptuniumMedkitVersion](module/scripts/domain/cpr-medkit.mjs) 对**组装完成的文档**计算机械指纹 `<originTag>+<8hex>`。机制取自官方书时前缀为 `official-book`，取自配方时为配方来源层；仅改变显示名称、说明语言或图标不影响版本。对未认领物品，先计算指纹，再从候选中移除身份 flags。

- **显式 Item 导入**：[importer.mjs](module/scripts/runtime/importer.mjs) 用独立 Item 数据向 CPR 探测同代际候选，不伪造角色或职业；实际导入目标决定移交意向。预览显示 `pending`（默认移交，可单次取消）或 `available`（可单次选用），切换目标时重新准备。创建成功后才调用原有桥接，不以移交意向改写本地机制出处；无候选、跨代际、未知代际和合集目标均不移交。
- **其他创建路径**：无预览的拖放仍使用原 `createItem` Hook。默认 `preferExternalAutomationOnImport = "player-and-standalone"` 适用于独立世界物品、玩家角色或持有职业项的角色。Actor 本身不移交；设为 `"all"` 时，创建 NPC 后才逐条尝试其内嵌法术和怪物特性。合集目标由 Hook 检查 `item.pack` 跳过；托管依赖与[世界刷新内嵌物品](module/scripts/runtime/world-refresh-service.mjs)创建时携带 `neptuniumSkipExternalHandover: true`。显式创建世界/角色物品时另以 `withSuppressedCreateHook` 避免重复触发。
- **Medkit 识别与诊断**：[桥接器](module/scripts/runtime/cpr-medkit-bridge.mjs) 将实时 Item UUID（含角色内嵌 UUID）与出处交给 [统一识别入口](module/scripts/runtime/entry-catalog.mjs)，不按名称或来源反查。CPR 的 `unavailableAutomations` 仅查询另一代际，没有不可选来源的原因字段。识别失败时保留 CPR 原列表，在[本地快照页](module/scripts/runtime/snapshots-tab.mjs)及 `api.getCprMedkitStatus().identificationIssues` 列出本客户端最近未识别的物品、原因与可选的成员状态；不弹通知、不缓存识别结论。
- **固定候选的组装范围**：Medkit、托管依赖、NPC 引用法术及世界刷新显式使用 `externalAutomation: "excluded"`；合集目标和非 Item 自动排除。此时 [resolveDeliveryInputs](module/scripts/runtime/importer.mjs) 只加载组装成员，不访问外部提供方；[组装器](module/scripts/domain/compose.mjs) 输出 `externalHandover: { status: "not-applicable", probe: null }`。文本、机制和视觉仍按正常策略选取，不能将“不适用”误读为“查过但不可用”。
- **范围、缓存与合成文档**：默认 `recipes-only` 对未接管物品先按类型、快照清单的 `recipeIndexCount` 与登记配方短路；识别后直接读返回索引行的 `hasRecipe`，旧快照在分片上预检，最后按实际采用的机制判定是否为配方。非法术 NPC 特性不参与常规候选查询。无配方短路的负缓存（2048 槽）不挤占编译结果 LRU（256 槽）。桥接监听 Truesight 的 `truesightChanged`；身份、权限、来源、审核或展示变化时使缓存失效，避免在成员退出有效组后继续提供其机制或图像。合成 Item 在 V13 构造上下文中指定只读的 `pack: "neptunium"`，并携带 `flags["chris-premades"].info`，供 ItemMedkit 与 ActorMedkit 应用；与 `fvtt-zh-aliases` 的共享路由可按任一顺序安装。

---

### 子系统四：生态发现、存量可控刷新与离线 Babele 补缺 CLI

桌边检索只发布快照轻索引与身份证据。世界刷新与 Medkit 均以自身出处或 Truesight 的有效成员关系识别条目。快照侧的引用匹配只服务快照内依赖与离线 Babele 补译。

```mermaid
flowchart TD
    subgraph SG_FIND["A. 全局检索与按需生态发现 (ecosystem-bridge + shared/)"]
        S4_IDX["index/*.json + index/sources.json"] --> S4_ID["原生索引行：标识、书目、规则代际、原名及类型上下文"]
        S4_ID --> S4_TR["Bifrost 桥接向 Truesight 注册出版物与 8 类虚拟合集 (delivery: fallback)"]
        S4_ID --> S4_QI["Quick Insert 虚拟行：按条目自身结构选取图标，无外部匹配"]
        S4_TR --> S4_PROOF["Truesight：确定性对应或保留待审；同包并列不择一"]
        S4_PROOF --> S4_SL["Truesight / Slow Insert 聚类展示 (热合集与成品冷库按 delivery 分层优先)"]
        S4_QI --> S4_DROP["用户预览或拖放 → drop-interceptor 拦截 (libWrapper MIXED 包装或直接替换)"]
        S4_DROP --> S4_MAT["按需拉取分片转换并复用当前快照既有世界文档 (Actor/Table/Journal)"]
    end

    subgraph SG_REF["B. 存量世界文档可控刷新 (world-refresh-service + world-refresh)"]
        S4_WDOC[("世界目录 / 角色内嵌物品")] --> S4_IDENTITY{"有自身出处？"}
        S4_IDENTITY -->|"有：prop + key"| S4_ENTRY["目标快照索引条目"]
        S4_IDENTITY -->|"无：GM 勾选包含未标记文档"| S4_GROUP["以世界 UUID 读取有效组"]
        S4_GROUP -->|"恰好一个 Neptunium 虚拟 UUID"| S4_ENTRY
        S4_GROUP -->|"目录不可读 / 未成组 / 零或多个虚拟条目"| S4_SKIP["报告原因，不更新"]
        S4_ENTRY --> S4_TARGET["同一导入管线：重转 base + 可见成员（自身不供材）→ document + provenance"]
        S4_TARGET --> S4_PLAN["只读比较：文本 / 机制 / 视觉的可更新字段、出处变化与保护项"]
        S4_PLAN --> S4_APPLY["GM 选择文档与模式：text / mechanics / visual / full"]
        S4_APPLY --> S4_PROT["重新识别和组装，按实况应用补丁；保护 GM 美术、角色进度与外部接管"]
    end

    subgraph SG_BAB["C. 离线静态 Babele 补缺 CLI (tools/babele-gap-pack.mjs + tools/lib/babele/)"]
        S4_PACK["导出合集 JSON (--packs)"] --> S4_SEED["读取 --existing / --curated / --reference 词库"]
        S4_SNAP[("快照索引 --store / --snapshot")] --> S4_MATCH["gap-matcher：同书、类型、原名的真实中英配对；保留自动化合集原名"]
        S4_SEED --> S4_MATCH
        S4_MATCH --> S4_GEN["gap-generator 输出 <out>/<lang>/<col>.json + manifest"]
        S4_SAN["name-sanitizer 静态净化译名"] --> S4_GEN
    end

    S4_PROOF -->|"catalog.read：确定性或已审核的有效成员"| S4_GROUP
    S4_MAT --> S4_WDOC
```

**全局检索的身份证据流**（向 Truesight 提供证据，不指定成员）：

| 阶段 | 源码与职责 |
| --- | --- |
| 构建轻量索引 | [spell-pairing.mjs](module/scripts/domain/builder/spell-pairing.mjs) 区分缺失环阶与戏法；[entity-pairing.mjs](module/scripts/domain/builder/entity-pairing.mjs) 通过母项与来源解析子职全名，并调用 [virtual-index-evidence.mjs](module/scripts/domain/virtual-index-evidence.mjs) 从结构轨提取物品分类、基础物品及加值、种族类型、专长类别与前置条件。字段定义见 [snapshot.d.ts](types/snapshot.d.ts)；不改双语配对键。 |
| 从索引重建虚拟行 | [ecosystem.mjs](module/scripts/domain/ecosystem.mjs) 的三个 `reconstruct*IndexShape` 在内存中生成带英文原名、严格标识、出版书目与类型上下文的行；书目映射不改变 5etools 原始 `source`。不补造身份；旧索引歧义值按上文“从快照事实到可见条目”核对，不自动迁移。 |
| 注册与验证 | [ecosystem-bridge.mjs](module/scripts/runtime/ecosystem-bridge.mjs) 以同一行构造 Quick Insert 检索项和 Bifrost `pack.index`，先注册有效补充书目，再注册 `delivery: "fallback"` 合集。[消费者回归测试](tests/truesight-identity.test.mjs) 让同级 Truesight 直接描述并投影这些索引，验证免审成员与拒绝原因；[契约第三节](ECOSYSTEM_CONTRACT.md#三虚拟合集与-bifrost-桥接契约) 列出逐类型字段。 |

**世界刷新怎样使用同一份组装结果**：

| 阶段 | 源码与职责 |
| --- | --- |
| 识别 | [entry-catalog.mjs](module/scripts/runtime/entry-catalog.mjs) 的 `resolveSnapshotEntryForDocument` 优先按文档身份查目标快照。未标记文档使用实时 UUID（包括 `Actor.<id>.Item.<id>`）读 Truesight v1；只从唯一同组虚拟 UUID 经[已发布索引的 UUID 映射](module/scripts/runtime/ecosystem-bridge.mjs)取 `prop/key`。缺少证据不查名称、来源或候选相似度。 |
| 重新组装 | [world-refresh-service.mjs](module/scripts/runtime/world-refresh-service.mjs) 调用[导入准备入口](module/scripts/runtime/importer.mjs)重转底座并调用 [composeDocument](module/scripts/domain/compose.mjs)。成员可证明身份，但目标及其内嵌条目不能为自己提供素材。扫描只绑定已有依赖；仅应用允许的机制时可物化缺少的依赖。刷新不探测或执行 Medkit 移交。 |
| 比较与应用 | [world-refresh.mjs](module/scripts/domain/world-refresh.mjs) 从同一目标计算分类字段差异和选定维度的 Foundry 补丁。[世界刷新页](module/scripts/runtime/world-refresh-tab.mjs) 按维度展示差异、机制来源变化及保护项。应用不重放扫描时的补丁，组装后复核身份、读取最新文档再写入。 |
| 安全边界 | 新导入的立绘、Token 与内嵌图标在自身 `flags.neptunium.appliedVisuals` 记录上次交付的路径与来源。当前槽与该记录不同即保留；旧文档无记录时只替换占位图。成长选项、消耗与笔记沿用字段级保护；CPR/GPS/MISC 接管时只放行文本并保护英文原名，单独选择接管 NPC 的内嵌物品也不能绕过此保护。Neptunium 管理的 Medkit 物品仅随机制更新指纹。 |

`text` 只更新文本，`mechanics` 只更新规则与机制出处，`visual` 只更新可替换的美术槽，`full` 是三者之和，均受上述保护。未标记文档可单独刷新一维；GM 选择完整刷新才认领其身份（外部接管除外），避免把未采用的机制记作 Neptunium 出处。扫描、快照切换和成员变化均不自动认领。

---

## 四、关键运行开关、Hook 与离线质量防线

核心开关由 [main.mjs](module/scripts/main.mjs) 在 `init` 阶段注册，触发状态变更时分别经由缓存失效、生态重建或运行期 Hook 驱动上述子系统：

| 维度 | 核心标识符 | 管线作用 |
| --- | --- | --- |
| **快照与检索范围** | `activeSnapshotId`、`snapshotStorePath`、`allowPlayerBrowse`、`globalSearchEntities`、`globalSearchLibraries` | 决定现役不可变快照来源及虚拟合集向 Quick Insert / Truesight 暴露的实体与书库范围 |
| **语言与本地复用** | `defaultNameMode`、`defaultDescriptionLanguage`、`localMechanicsReuseMode`（`"all"` / `"official-only"` / `"off"`） | 控制展示名与正文语言轨，以及预览与导入的同代际机制范围（全部合格成员 / 仅官方书与 SRD / 关闭）；组装时视觉独立选择 |
| **配方与外部协同** | `customRecipesJson`、`preferExternalAutomationOnImport`、`medkitProviderScope`、`medkitPriority` | 控制世界级自定义配方注入、导入期 CPR/GPS 优先移交策略及统一 Medkit 的暴露防噪范围与优先级 |
| **持久化运行状态** | `spellReviewRecordsJson`（世界隐藏）、`browserUiStateJson`（客户端隐藏） | 持久化 GM 法术审核记录与客户端浏览器视图状态 |
| **发布与监听 Hook** | 发布 `neptuniumSnapshotChanged`、`neptuniumRecipesChanged`；监听 `cprReady`、`createItem`、`preUpdate*`、`QuickInsert:IndexCompleted`、`renderSidebar`、`sidebarLayoutApplied`、`render{Item,Actor,Journal,RollTable}Directory`、`babele.ready`/`dataLoaded`/`reinitialized` | 协调快照/配方变更通知、自动移交、写保护守卫、Babele 变更后的 Medkit 缓存失效、检索索引回注、侧栏启动按钮与目录入口按钮同步；详细载荷见 [ECOSYSTEM_CONTRACT.md](ECOSYSTEM_CONTRACT.md#2-生命周期-hook) |
| **离线质量与工具** | `pnpm test`、`pnpm run check`、`pnpm run check:terminology`、`tools/lint-corpus.mjs`、`tools/audit-spells.mjs`、`tools/verify-foundry.mjs`、`tools/babele-gap-pack.mjs` | 独立于转换器语义提取验证全量 14 类语料结构、L0–L3 分级法术语义准确率与官方参考集差分、官方术语一致性、真实 Foundry 升降级行为与离线静态 Babele 补缺生成；命令用法见 [README.md](README.md) |
