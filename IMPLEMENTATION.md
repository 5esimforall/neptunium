# Neptunium 实现与管线架构

本文档以当前仓库源码为准，通过端到端全景图与四个子系统架构图说明 Neptunium 的三层代码结构、数据流向、裁决优先级与生态协同边界；依 [AGENTS.md](AGENTS.md) 约定，凡调整管线结构、模块边界、裁决顺序、运行设置或 Hook 的实现变更，须同步更新本文。产品愿景见 [DESIGN.md](DESIGN.md)，跨模组协议与公开 API 细节见 [ECOSYSTEM_CONTRACT.md](ECOSYSTEM_CONTRACT.md)，阶段路线见 [ROADMAP.md](ROADMAP.md)，目录与常用命令见 [README.md](README.md)。

## 一、三层实现架构

Neptunium 严格维持**离线工具层 / 纯领域核心 / Foundry 运行壳层**三层隔离：纯领域逻辑不接触 Node 内置模块或 Foundry 全局状态，既可直接在浏览器 Worker 中构建快照，也可在 Node 中零模拟运行单元测试与全量语料审计。

| 层次 | 目录位置 | 运行约束与职责边界 | 核心代表模块 |
| --- | --- | --- | --- |
| **离线工具与验证层** | `tools/` | 依赖 Node.js 与 `fvtt` 工作区工具链；负责 CLI 快照构建与删旧、Babele 静态补缺生成器、静态打包、语料结构检查、法术语义审计、术语校验及实机验收夹具编排 | [snapshot.mjs](tools/snapshot.mjs)、[babele-gap-pack.mjs](tools/babele-gap-pack.mjs)、[lint-corpus.mjs](tools/lint-corpus.mjs)、[audit-spells.mjs](tools/audit-spells.mjs)、[check-terminology.mjs](tools/check-terminology.mjs)、[verify-foundry.mjs](tools/verify-foundry.mjs) |
| **纯领域核心层** | `module/scripts/domain/` | 零 Node 内置依赖、零 Foundry 全局引用；负责源码展开、双语配对、19 类原生 `dnd5e` 转换、声明式配方编译与裁决、来源分级与 5.3 安全校验、双向条目对应、SRD/视觉复用、差异刷新规划与 Medkit 版本指纹 | [snapshot-builder.mjs](module/scripts/domain/builder/snapshot-builder.mjs)、[spell-converter.mjs](module/scripts/domain/spell-converter.mjs)、[registry.mjs](module/scripts/domain/recipes/registry.mjs)、[source-tier.mjs](module/scripts/domain/source-tier.mjs)、[entry-correspondence.mjs](module/scripts/domain/entry-correspondence.mjs)、[srd-reuse.mjs](module/scripts/domain/srd-reuse.mjs)、[world-refresh.mjs](module/scripts/domain/world-refresh.mjs)、[cpr-medkit.mjs](module/scripts/domain/cpr-medkit.mjs) |
| **Foundry V13 运行壳层** | `module/scripts/runtime/`、`module/scripts/shared/`、`module/scripts/main.mjs` | 面向 Foundry V13 + `dnd5e` `5.3.x`；负责设置注册与一次性遗留迁移、浏览器端流式读取与 `FilePicker` 写入、LRU 分片缓存、统一条目集合发现（`entry-catalog.mjs`）、ApplicationV2 浏览窗口（含客观标签与 `delivery-summary.mjs` 交付摘要，`dnd5e` 枚举标签由 [dnd5e-labels.mjs](module/scripts/runtime/dnd5e-labels.mjs) 读取 `CONFIG.DND5E`）、Bifrost 共享桥接、按需物化导入、`preUpdate*` 写保护与 CPR Medkit 桥接 | [main.mjs](module/scripts/main.mjs)、[snapshot-client.mjs](module/scripts/runtime/snapshot-client.mjs)、[entry-catalog.mjs](module/scripts/runtime/entry-catalog.mjs)、[delivery-summary.mjs](module/scripts/runtime/delivery-summary.mjs)、[importer.mjs](module/scripts/runtime/importer.mjs)、[ecosystem-bridge.mjs](module/scripts/runtime/ecosystem-bridge.mjs)、[cpr-medkit-bridge.mjs](module/scripts/runtime/cpr-medkit-bridge.mjs)、[world-refresh-service.mjs](module/scripts/runtime/world-refresh-service.mjs) |

跨模组零依赖桥接文件位于 `module/scripts/shared/`（[truesight-pack-bridge.mjs](module/scripts/shared/truesight-pack-bridge.mjs)、[quick-insert-bridge.mjs](module/scripts/shared/quick-insert-bridge.mjs)、[drop-interceptor.mjs](module/scripts/shared/drop-interceptor.mjs)、[lru-cache.mjs](module/scripts/shared/lru-cache.mjs)），由兄弟项目 [Bifrost](../bifrost/README.md) 统一维护并通过 `pnpm run sync:shared` 做零漂移校验。拖放拦截在 `ready` 时安装：世界启用 libWrapper 时以 `neptunium` 名义注册 `MIXED` 包装，与 Moulinette 等其他 libWrapper 包装及 Cold Fish 的同类包装共存；未启用时直接替换 `fromDropData` 并逐层透传，机制细节见 Bifrost README。

浏览窗口由 [browser-app.mjs](module/scripts/runtime/browser-app.mjs) 组装法术、怪物、综合条目、本地快照与世界刷新五个标签页并注入共享上下文；世界刷新标签页（[world-refresh-tab.mjs](module/scripts/runtime/world-refresh-tab.mjs)）仅对 GM 且存在刷新服务时可用，不可用的标签按钮隐藏，导航请求与持久化状态中的该标签回落到法术页。页眉只含标签栏、跳转快照页的快照药丸与“重新载入”按钮；法术审核模式开关与复制报告由法术页持有并放在其筛选行。前三个标签页共用 [entity-tab-shell.mjs](module/scripts/runtime/entity-tab-shell.mjs) 的列表—详情壳层与导入控件：标签页以声明式筛选描述（`FacetDescriptor`：键、控件类型、“全部”文案、选项生成、值解析）列出专属维度，规则代际、来源、资料库、配对四个通用维度由 `createCommonFacets` 提供；壳层据此生成控件与无障碍标签，持有并持久化筛选状态，负责回填、重置与事件，并渲染列表空状态与详情状态阶梯（无快照 / 索引载入 / 快照为空 / 预览载入 / 预览失败 / 未选择），标签页只渲染已载入的文档。列表行同样由壳层构建：统一的“中文名 · 英文名”标题、来源徽章与拖放载荷，标签页经 `describeRow` 只提供实体类型、元数据行与额外徽章；筛选变化使选中条目落出结果时，壳层改选首条结果，结果为空则回到未选择状态。列表是单选 `listbox`，选中行以 roving `tabindex` 作为唯一 Tab 停靠点；上下键、PageUp / PageDown 与 Home / End 在筛选结果内移动选中并跨页，壳层截停已处理的按键，避免 Foundry 画布快捷键同时响应；左右键与空格在列表中无动作，同样截停，以免平移画布或暂停游戏。搜索框在输入法组字期间暂缓筛选，`compositionend` 后按提交文本筛选一次。有搜索词且排序为默认时，三个标签页的纯领域排序函数改用 [index-sort.mjs](module/scripts/domain/index-sort.mjs) 的 `rankEntriesByRelevance`（名称精确 > 前缀 > 包含 > 其他字段，同级按官方 > 本地自制 > 第三方、再按偏好代际与原顺序）；偏好代际由浏览窗口读取世界设置 `dnd5e.rulesVersion` 后传入，领域层不触及 Foundry 全局。详情页顶部药丸区（`.np-pills`）仅展示来源+页码、规则代际、环阶/学派/CR/文档类等客观规则身份；机制底板、CPR/GPS 移交与单次保留底板勾选、双语配对、视觉来源、本地合集跳过原因提示、跨代际外部自动化隔离提示（`isolatedOtherEdition`）以及 Cold Fish 只读冷库参考与 `openPreview` 按钮统一收拢在紧随其后的 `.np-delivery-summary` 摘要条中（[delivery-summary.mjs](module/scripts/runtime/delivery-summary.mjs)），并从属性表中移除旧 `Field.Automation` 行；法术审核模式下未定论抽样条目显示中性 `"○"`（`.np-review-pending`）。列表下方是三个条目标签页与审计表共用的分页器（[page-navigator.mjs](module/scripts/runtime/page-navigator.mjs)）：页码框为可输入的 `spinbutton`，跳页只换页不改选中，页码随视图状态持久化。筛选栏常显搜索、专属维度与排序，`group: "more"` 的维度收进计数的“更多筛选”折叠区（展开状态随视图状态持久化），并提供“清除筛选”；标签页的 `renderDocument` 返回导入栏，由壳层追加到详情末尾并吸附底部；当前用户没有任何导入目标时，导入栏只保留名称与描述语言选项，以按文档类说明缺少的创建权限代替目标列表与导入按钮。用户操作的结果经共享的 `BrowserFeedback` 汇报：成功与部分成功走 Foundry toast，失败进入唯一一条可关闭的 `role="alert"` 横幅，切换标签页或合集类别、开始下一次操作时清除。带数量的短语经共享上下文的 `tp` 按界面语言的 CLDR 复数类别读取 `NEPTUNIUM.<键>.<类别>`，缺失时回落 `.other`；中文只需提供 `.other`，`tools/check.mjs` 据此比较各语言的键集。详情中的转换 HTML 经壳层的 `setRichHtml` 显示：载入预览后调用 Foundry `TextEditor.enrichHTML`（隐藏密文）渲染内联掷骰与内容链接，结果按原 HTML 缓存，重绘同一预览时同步复用；导入的文档保留未渲染的原文。页眉标签栏采用 `tablist` / `tab` / `tabpanel` 语义，左右键与 Home / End 在标签间切换并移动焦点。Foundry 侧栏的物品、角色、日志与随机表目录各有一个入口按钮（[sidebar-button.mjs](module/scripts/runtime/sidebar-button.mjs) 的 `DIRECTORY_ENTRY_POINTS`），按条目导入后的文档类列出可达的标签与类别：浏览器当前停留的目标属于该目录时保持，否则打开首个目标。`openBrowser`（含 Quick Insert 与目录入口）与标签按钮统一调用 `navigate({ tab, key })`：窗口关闭或快照仍在加载时只记录“标签 + 条目”意图，由下一次完成的快照加载聚焦条目。导入、快照操作与世界刷新共用一个可订阅的忙碌状态（[runtime-utils.mjs](module/scripts/runtime/runtime-utils.mjs) 的 `createBusyState`）；导入按钮、快照卡片与构建器控件以及世界刷新控件经 `createBusyControls` 绑定它，任一操作开始即同步禁用，各控件另按自身前置条件（有导入目标、有激活快照、已选条目等）启用。快照卡片以本地化时间显示创建时刻，并按纯领域 [snapshot-health.mjs](module/scripts/domain/snapshot-health.mjs) 的 `assessSnapshotHealth` 对清单统计的判定显示警示药丸与说明。

---

## 二、全景端到端管线总览

Neptunium 将规则资料流划分为离线不可变快照准备、纯领域按需转换对应，以及运行期三条核心通道（全局检索、按需导入与自动化协同、存量可控刷新）和一条离线 CLI 通道（静态 Babele 补缺生成）。运行期世界定制配方与 API 配方绕过快照构建，直接汇入纯领域裁决链生效。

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
        P_CLI["按需懒加载索引与 LRU 分片缓存"]
        P_CONV["19 类实体转换: 英文定规则、语言轨定文本"]
        P_LAYER["配方/侧载裁决 + source-tier 5.3 安全闸门"]
        P_CORR["双向规范对应引擎 entry-correspondence"]
        P_QA["离线质量防线: corpus linter · spell auditor"]
    end

    subgraph SG_RT["4. Foundry V13 运行壳层"]
        P_CAT["统一条目集合层 entry-catalog (热合集·世界·Truesight·Cold Fish 只读)"]
        P_SEARCH["全局检索与 8 类虚拟合集 (delivery: fallback)"]
        P_IMP["浏览预览 (客观药丸 + delivery-summary)、拖放拦截与按需物化导入"]
        P_MED["同代际导入移交 + 跨代际隔离探测 + CPR Medkit 虚拟提供方"]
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
    P_CORR --> P_CAT
    P_CAT -->|"P2 官方 → P3 5.3 本地热合集 → 视觉"| P_LAYER
    P_CLI -->|"index/*.json"| P_CAT
    P_CAT -->|"批量视觉索引"| P_SEARCH
    P_SEARCH --> P_ECO_FIND
    P_ECO_FIND -.->|"Truesight 同组 / Cold Fish searchCatalog"| P_CAT
    P_LAYER -->|"内存转换产物 + DeliverySummary"| P_IMP
    P_IMP --> P_WORLD
    P_IMP -->|"同代际启用移交"| P_MED
    P_WORLD <-->|"Medkit 双向切换与写保护"| P_MED
    P_MED <--> P_ECO_AUTO
    P_CORR --> P_REF
    P_WORLD <-->|"差异扫描与受控更新"| P_REF
    P_CORR --> P_BAB
    P_STORE -->|"双语译名索引"| P_BAB
    P_BAB --> P_ECO_BAB
```

---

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
    S1_PAIR --> S1_PACK["组装 19 类 index/*.json (含 hasRecipe 标记)、自适应分片与 index/sources.json"]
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
- **自适应分片与懒加载**：索引 `index/<prop>.json` 仅包含检索和过滤所需轻量元数据（含配对/内联配方的 `hasRecipe: true` 标记，由 `manifest.recipeIndexCount` 汇总），完整转换数据保留在 `shards/<prop>/<bucket>.json` 中，由 [snapshot-client.mjs](module/scripts/runtime/snapshot-client.mjs) 配合 [lru-cache.mjs](module/scripts/shared/lru-cache.mjs)（全实体共享单一 LRU，默认上限 64 桶 / 16 MB / 10 分钟空闲淘汰）按需拉取；`importer` 的快照与合集描述符缓存通过 `invalidateCache` 在切换快照或合集变动时同步失效。

---

### 子系统二：按需转换、四层自动化与视觉富化

当条目在浏览器被预览、通过虚拟合集拖放或由 API/Medkit 按需请求时，领域转换器从 `ShardRecord` 出发，沿**规则结构轨**、**桌面语言轨**、**配方/侧载裁决链**生成原生底座，再由统一条目集合层 [entry-catalog.mjs](module/scripts/runtime/entry-catalog.mjs) 与 [source-tier.mjs](module/scripts/domain/source-tier.mjs) 按线性优先级 **P0–P5** 解析对应关系、`applyCorrespondenceDelivery` 分发机制/视觉复用并产出 `DeliverySummary`：

1. **来源分级与安全隔离（`classifyCompendiumPack`）**：按合集包名与元数据将本地包划分为 `official-book`（如 `dnd-players-handbook`、`dnd-tashas-cauldron`）、`official-srd`（`dnd5e.*`）、`hot-pack`（含出版商拓展包 `publisher-pack` 与社区合集包 `community-pack`）、`external-automation`（`chris-premades`、`gambits-premades`、`midi-item-showcase-community`、`automated-crafted-creations`，严格隔离至 P1 Medkit 移交，绝不进入条目集合索引与 P3 机制复用）及 `virtual-self`（跳过自身 `neptunium.*` 虚拟合集）。
2. **线性优先级 P0–P5 与 5.3 安全闸门（`validateHotPackMechanismCandidate`）**：**P0** 高优先级配方（`overrideSrd: true`）或既有世界文档（P0.5 预览标记）> **P1** 同代际 CPR/GPS/MISC 外部移交（仅在用户设置启用且未勾选“保留底板原生”时生效）> **P2** 同代际 `official-book` → 同代际 `official-srd` > **P3** 本地 `hot-pack`（`localMechanicsReuseMode === "all"` 或存在 Truesight 显式同组绑定，且通过同规则代际校验、无 CPR/GPS/`midi-qol.onUseMacroName` 外部标志、非 3.x 旧壳、具备合法 5.3 `activities`/`advancement`/`effects` 后方允许复用；被拒原因记入 `delivery.hotPackRejectedReason`）> **P4** `default` 层配方/侧载 > **P5** 结构化原生推导。怪物 NPC 始终只做立绘/Token/内嵌图标匹配，绝不覆盖双语数值与动作。
3. **正交视觉富化与 Cold Fish 只读发现**：`reuseLocalVisuals` 独立于机制开关；按显式覆盖 → P2/P3 同源非通用 SVG 图标 → 跨代际 `visual-sibling`（官方书 / SRD / 本地热合集 + `512-zh-fix` 缩略图替换）→ Cold Fish 只读 `getManifest` + `searchCatalog` 元数据匹配（`coldVaultMatch`，绝不读取冷库分片正文或触发解冻）渐进补齐图标与预览参考。

转换过程中的回落、改写与降级以 `{ code, params }` 转换说明随结果返回（`warnings`），代码与英文模板登记在 [conversion-notice.mjs](module/scripts/domain/conversion-notice.mjs)。浏览器详情页经 `formatConversionNotice` 按 `NEPTUNIUM.ConversionNotice.<code>` 本地化显示，未登记译文回落英文模板；离线语料检查与法术审计按代码汇总 `noticeCodeCounts`。

```mermaid
flowchart TD
    S2_REC["按需拉取 ShardRecord (english / chinese / sideData / recipe)"] --> S2_RULE{"规则结构源判定"}
    S2_RULE -->|"bilingual / en-only"| S2_EN["英文结构源 record.english"]
    S2_RULE -->|"zh-only"| S2_ZH["中文结构源 record.chinese"]
    S2_REC --> S2_LANG["语言渲染轨: text-renderer + automation-labels (按 nameMode / descLang)"]
    S2_EN --> S2_SEM["原生标准层: semantics/ 保守提取单段语义 → activity-mapper"]
    S2_ZH --> S2_SEM
    S2_LANG --> S2_MERGE["mergeSideData 合并基础活动/效果与配方/侧载产物"]
    S2_SEM --> S2_MERGE
    S2_RES["配方与侧载裁决 resolveEffectiveAutomation (P0 覆写 / P4 默认)"] --> S2_MERGE
    S2_CAT["entry-catalog 统一集合: official-book · official-srd · hot-pack · Truesight · Cold Fish 只读"] --> S2_MECH_Q{"非 P0 覆写且机制开关允许?"}
    S2_MERGE --> S2_MECH_Q
    S2_MECH_Q -->|"P2 官方书/SRD (同代际)"| S2_SRD["继承官方 Activities·Advancement·Effects (official-book / srd-reuse)"]
    S2_MECH_Q -->|"P3 本地热合集 + 5.3 安全闸门通过"| S2_HOT["继承 5.3 本地合集机制 (installed-pack)"]
    S2_MECH_Q -->|"未命中 / 闸门拦截 / 关闭"| S2_SELF["保留 P4/P5 Neptunium 配方或原生结构"]
    S2_SRD --> S2_VIS
    S2_HOT --> S2_VIS
    S2_SELF --> S2_VIS
    S2_CAT --> S2_VIS["正交视觉富化 (reuseLocalVisuals): 内置 → 官方视觉 → 热合集/512缩略图 → Cold Fish 索引"]
    S2_VIS --> S2_EXIT["dnd5e-rules 防线归一化 + 真实依赖物化 + P1 外部/跨代际探测 (skipExternalProbe 防递归)"]
    S2_EXIT --> S2_OUT["输出原生 dnd5e 文档 (flags.neptunium + correspondence + DeliverySummary)"]
```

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

#### `flags.neptunium.automationSource` 溯源枚举

| 字段值 | 生效条件 | 附带字段 |
| --- | --- | --- |
| `"official-book"` | 命中同代际已安装官方规则书合集（P2）并继承机制，且未被 P0 配方 `overrideSrd` 阻断；若桌面 `nameMode` 为中文则同步中文化活动/效果标签 | `srdSourceUuid`、`sourcePackId`、`sourcePackLabel` |
| `"srd-reuse"` | 命中同代际 `dnd5e` 官方 SRD 合集（P2）并继承机制，且未被 `overrideSrd` 阻断 | `srdSourceUuid`、`sourcePackId`、`sourcePackLabel` |
| `"installed-pack"` | 命中通过 5.3 安全闸门（`validateHotPackMechanismCandidate`）的本地热合集（P3）并继承机制，或经 Truesight 显式同组确认 | `srdSourceUuid`、`sourcePackId`、`sourcePackLabel` |
| `"recipe"` | 声明式 `RuleRecipe` 编译产物最终主导自动化且未被 P2/P3 或非配方侧载覆盖 | `recipeId`、`recipeOrigin`（`builtin` / `ours` / `inline` / `world` / `api`） |
| `"side-data"` | 由非配方的 `recordSideData`、内联 `sideData` 或 `extraSideData` 提供实质自动化 | — |
| `"english-structured"` | 无外部或配方覆盖，完全由 `record.english` 经语义提取与映射器保守推导（含怪物双语统计/动作） | — |
| `"chinese-structured"` | 无英文上游的 `zh-only` 条目，依据 `record.chinese` 结构字段与保守中文规则语义直接推导 | — |

---

### 子系统三：文档落盘、外部自动化移交与统一医疗包协同

启用 CPR / GPS / MISC 等重度自动化模组时，Neptunium 通过两条正交路径与外部生态协作，并在所有持久化更新路径上通过 `preUpdate*` 守卫保住 `flags.neptunium`（含怪物内嵌特性节段身份），保证双向切换无损与随时可干净退场。

```mermaid
flowchart TD
    S3_ENT["入口: importer.mjs 直接导入 或 拖放触发 createItem"] --> S3_SAVE[("标准原生 dnd5e 文档落盘 (flags.neptunium 就位)")]
    S3_SAVE --> S3_GUARD["metadata-guard 监听 4 类 preUpdate* Hook 防止全量覆写抹除身份"]
    S3_SAVE --> S3_HAND{"命中 preferExternalAutomationOnImport 且未在预览取消移交?"}
    S3_HAND -->|"否"| S3_STAY["保持 Neptunium 配方或原生标准结构"]
    S3_HAND -->|"是"| S3_SUP["抑制自身候选注入并调用 compendiumUtils.getAllAutomations"]
    S3_SUP --> S3_ALIAS["fvtt-zh-aliases 共享路由凭 flags.neptunium.englishName 命中 CPR/GPS/MISC"]
    S3_ALIAS --> S3_PICK{"排除 neptunium 后存在外部候选?"}
    S3_PICK -->|"是"| S3_APPLY["调用 itemUtils.itemUpdate 原地接管自动化 (保留中文名、正文、立绘与出处)"]
    S3_PICK -->|"否 / 异常回退"| S3_STAY

    S3_CPR["cprReady → cpr-medkit-bridge 安装虚拟按需提供方 (可 stop() 按链表还原)"] --> S3_WRAP["包装 getAllAutomations · getPreferredAutomation · getAppliedOrPreferredAutomation · isUpToDate"]
    S3_STAY --> S3_WRAP
    S3_APPLY --> S3_WRAP
    S3_WRAP --> S3_SCOPE["recipes-only 分级短路 (未认领类型 / 索引提示 / 记录预检) + 独立负缓存与 LRU"]
    S3_SCOPE --> S3_VER["计算纯机械指纹 {originTag}+{8hex} 驱动 isUpToDate (1 最新 / 0 橙灯可更新 / -1 失配)"]
    S3_VER --> S3_SW["玩家在统一 Medkit 内双向无损切换: CPR / GPS / MISC ↔ Neptunium 配方 ↔ None (纯原生)"]
```

> [!NOTE]
> 上图中 `computeNeptuniumMedkitVersion` 剥离客户端 `nameMode`、`descriptionLanguage`、显示名称与图标路径，仅对机械字段与配方出处计算确定性指纹 `<originTag>+<8hex>`，避免多语言客户端之间出现虚假过时提醒。

- **导入期移交与依赖抑制**：`preferExternalAutomationOnImport` 默认设为 `"player-and-standalone"`（仅对独立世界物品及导入到玩家角色卡 `character` 或持有职业项的条目自动移交，跳过批量 NPC 怪物的逐条内嵌移交以避免延时，世界未启用 CPR 时无外部开销）；设为 `"all"` 时同时对怪物内嵌法术（`schemaVersion: 1`）与怪物特性（`flags.neptunium.section`）统一尝试移交，单条失败静默保留原生落盘。合集包（`pack`）目标、托管依赖物化（[importer.mjs](module/scripts/runtime/importer.mjs) `resolveEntityDependencies`）及世界刷新内嵌物品创建（[world-refresh-service.mjs](module/scripts/runtime/world-refresh-service.mjs)）均显式携带 `neptuniumSkipExternalHandover: true`，并通过按 `key` 作用域隔离的 `withSuppressedCreateHook` 抑制重复 `createItem` 触发。
- **抗噪短路、ActorMedkit、跨代际探测与非递归约束**：[cpr-medkit-bridge.mjs](module/scripts/runtime/cpr-medkit-bridge.mjs) 在默认 `recipes-only` 且无外部接管时先查快照索引 `recipeIndexCount`/`hasRecipe` 与注册配方表（并在旧快照加载分片后通过 `hasPotentialRecipeForRecord` 二次预检），直接短路非配方常规物品，并在未显式应用 `"neptunium"` 时跳过非法术 NPC 怪物特性（`flags.neptunium.section`）以免误配；`resolveNeptuniumCandidate` 调用转换/复用管线时固定传递 `skipExternalProbe: true` 防止自包装递归调用 `getAllAutomations`；`probeExternalAutomations` 在按条目自身规则代际（`2014` / `2024`）探测外部候选的同时，额外探测姊妹代际并记录 `isolatedOtherEdition`，供浏览器在保持代际严格隔离前提下向用户提示跨代际已有自动化。生成的按需合成候选同时携带 `pack: "neptunium"` 与 `flags["chris-premades"].info`，兼容 CPR `ActorMedkit.readyData()` / `_update()` 的整卡检索与批量应用。命中与未命中分别存入 256 槽 LRU 与 2048 槽负缓存。与 `fvtt-zh-aliases` 共享路由（`Symbol.for('fvtt-zh-aliases.medkit-lookup.v1')`）互不干扰；前者优先按 `flags.neptunium.key` 或代际隔离的只读对齐函数 `matchWorldDocumentToSnapshot` 匹配当前快照，且在未携带 `flags.neptunium` 的外部世界物品候选文档上不强行认领身份。

---

### 子系统四：生态发现、存量可控刷新与离线 Babele 补缺 CLI

除即时导入与战斗自动化协同外，同一套快照索引与规范对应底座还支撑运行期的桌边检索聚合、跨快照存量刷新，以及离线 `tools/` 中的静态 Babele 补缺生成 CLI。

```mermaid
flowchart TD
    subgraph SG_FIND["A. 全局检索与按需生态发现 (ecosystem-bridge + entry-catalog + shared/)"]
        S4_IDX["index/*.json + index/sources.json"] --> S4_TR["Bifrost 桥接向 Truesight 注册出版物与 8 类虚拟合集 (delivery: fallback)"]
        S4_IDX --> S4_QI["Quick Insert 索引回注与轻量虚拟条目视图 (复用 entry-catalog 视觉配对)"]
        S4_TR --> S4_SL["Truesight / Slow Insert 聚类展示 (热合集与 Cold Fish delivery: cold 优先)"]
        S4_QI --> S4_DROP["用户预览或拖放 → drop-interceptor 拦截 (libWrapper MIXED 包装或直接替换)"]
        S4_DROP --> S4_MAT["按需拉取分片转换并复用当前快照既有世界文档 (Actor/Table/Journal)"]
    end

    subgraph SG_REF["B. 存量世界文档可控刷新 (world-refresh-service + world-refresh)"]
        S4_WDOC[("世界目录 / 角色内嵌文档 (含历史无标记条目)")] --> S4_SCAN["只读 scanWorldUpdates 对齐激活快照并分类 6 类差异状态"]
        S4_SCAN --> S4_PLAN["buildWorldDocumentRefreshPlan: 检测外部接管、定制立绘与角色已选进度"]
        S4_PLAN --> S4_APPLY["GM 执行 applyWorldUpdates (text / mechanics / full)"]
        S4_APPLY --> S4_PROT["真实 CPR/GPS/MISC 接管全量保护机械字段仅放行 text · Neptunium Medkit 条目同步指纹"]
    end

    subgraph SG_BAB["C. 离线静态 Babele 补缺 CLI (tools/babele-gap-pack.mjs + tools/lib/babele/)"]
        S4_PACK["导出合集 JSON (--packs)"] --> S4_SEED["读取 --existing / --curated / --reference 词库"]
        S4_SNAP[("快照索引 --store / --snapshot")] --> S4_MATCH["gap-matcher 对齐缺口 (严守 CPR/GPS/MISC 合集英文原名不翻译)"]
        S4_SEED --> S4_MATCH
        S4_MATCH --> S4_GEN["gap-generator 输出 <out>/<lang>/<col>.json + manifest"]
        S4_SAN["name-sanitizer 静态净化译名"] --> S4_GEN
    end

    S4_SL -.->|"Truesight 已审核同组 UUID"| S4_SCAN
    S4_MAT --> S4_WDOC
```

---

## 四、关键运行开关、Hook 与离线质量防线

核心开关由 [main.mjs](module/scripts/main.mjs) 在 `init` 阶段注册，触发状态变更时分别经由缓存失效、生态重建或运行期 Hook 驱动上述子系统：

| 维度 | 核心标识符 | 管线作用 |
| --- | --- | --- |
| **快照与检索范围** | `activeSnapshotId`、`snapshotStorePath`、`allowPlayerBrowse`、`globalSearchEntities`、`globalSearchLibraries` | 决定现役不可变快照来源及虚拟合集向 Quick Insert / Truesight 暴露的实体与书库范围 |
| **语言与多层复用** | `defaultNameMode`、`defaultDescriptionLanguage`、`localMechanicsReuseMode`（`"all"` / `"official-only"` / `"off"`）、`reuseLocalVisuals` | 控制展示名与正文语言轨、本地合集机制复用范围（全部已验证 5.3 本地合集 / 仅官方规则书与 SRD / 关闭）及正交的本地视觉素材（官方合集、本地热合集、`512` 缩略图与 Cold Fish 元数据）富化 |
| **配方与外部协同** | `customRecipesJson`、`preferExternalAutomationOnImport`、`medkitProviderScope`、`medkitPriority` | 控制世界级自定义配方注入、导入期 CPR/GPS 优先移交策略及统一 Medkit 的暴露防噪范围与优先级 |
| **状态与迁移除噪设置** | `spellReviewRecordsJson`（世界隐藏）、`browserUiStateJson`（客户端隐藏）、`reuseSettingsMigratedV2`（世界隐藏） | 持久化 GM 法术审核记录、客户端浏览器视图状态，以及首次 GM 就绪时对旧版 `reuseOfficialSrd`/`reuseInstalledPackIcons` 的一次性无感迁移标记 |
| **发布与监听 Hook** | 发布 `neptuniumSnapshotChanged`、`neptuniumRecipesChanged`；监听 `cprReady`、`createItem`、合集文档 `create*/update*/delete*`、`preUpdate*`、`QuickInsert:IndexCompleted`、`renderSidebar`、`sidebarLayoutApplied`、`render{Item,Actor,Journal,RollTable}Directory`、`babele.ready`/`dataLoaded`/`reinitialized` | 协调快照/配方变更通知、自动移交、写保护守卫、合集/Babele 缓存失效、检索索引回注、侧栏启动按钮与目录入口按钮同步；详细载荷见 [ECOSYSTEM_CONTRACT.md](ECOSYSTEM_CONTRACT.md#2-生命周期-hook) |
| **离线质量与工具** | `pnpm test`、`pnpm run check`、`pnpm run check:terminology`、`tools/lint-corpus.mjs`、`tools/audit-spells.mjs`、`tools/verify-foundry.mjs`、`tools/babele-gap-pack.mjs` | 独立于转换器语义提取验证全量 14 类语料结构、L0–L3 分级法术语义准确率与官方参考集差分、官方术语一致性、真实 Foundry 升降级行为与离线静态 Babele 补缺生成；命令用法见 [README.md](README.md) |
