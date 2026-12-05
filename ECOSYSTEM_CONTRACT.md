# Neptunium 生态只读协作契约

本文定义 Neptunium（Foundry V13 + `dnd5e` `5.3.x`）向工作区生态模组暴露的稳定契约，涵盖单向证据边界、`flags.neptunium` 文档身份与写保护、虚拟合集与 [Bifrost](../bifrost/README.md) 桥接协议、公开模块 API（`apiVersion: 1`）、生命周期 Hook 与无损退场保证。产品愿景见 [DESIGN.md](DESIGN.md)。

## 一、协作拓扑与单向证据边界

Foundry 桌面生态中，检索聚合、成品冷封存、别名查询、战斗自动化与规则源按需转换属于彼此独立的问题域。Neptunium 仅负责 5etools 规则源的本地不可变双语快照与按需规范化转换，通过**只读证据**和**标准原生 `dnd5e` 文档**与相邻模组解耦协作：

| 协作方 | 职责分工 | 与 Neptunium 的交互方向与边界 |
| --- | --- | --- |
| **Neptunium** | 5etools 离线双语快照、按需转换与按维度组装、世界文档可控刷新 | 产出标准原生 `dnd5e` 文档与 `flags.neptunium`（持久化文档绝不伪造 `flags.babele.originalName`）；向检索层提供携带确定性对应证据的 `delivery: "fallback"` 虚拟合集与出版物目录；提供公开 `api` 与 `neptuniumSnapshotChanged` Hook（静态 Babele 补缺导出由同仓离线 `tools/babele-gap-pack.mjs` CLI 独立承担）。 |
| **[Truesight](../truesight/DESIGN.md)** | 跨来源规则身份聚类、出版物归一化、确定性对应与人工审核 | Neptunium 经 Bifrost 只读注册 `registerPublications` 与 `registerPackProvider`；组装的外部成员只来自当前客户端 [catalog API v1](../truesight/module/README.md#目录与状态) 的有效成员投影（确定性对应 + 已审核关系）；不发布审核、不改组。未标记世界文档仅凭有效组中唯一的 Neptunium 虚拟条目参与规则刷新。Truesight 名称层默认跳过 `delivery: "fallback"` 虚拟合集而直接在 `resolveItemAlias` 中读取条目自身原名出处。 |
| **[Slow Insert](../slow-insert/DESIGN.md)** / **Quick Insert** | 桌边全局检索、同屏对比、预览与拖放入口 | 通过 Quick Insert 搜索索引和 Truesight 聚合视图发现 Neptunium 条目；点击打开预览，拖放由 Neptunium 拦截并即时物化为原生文档。 |
| **[Cold Fish](../cold-fish/DESIGN.md)** | 已安装第三方静态 Foundry 合集的冷热封存与按需解冻 | 以 `delivery: "cold"` 提供已封存成品合集；Neptunium 通过 Bifrost `delivery: "fallback"` 让位给冷库与热合集，并通过 `libWrapper` 声明互跳各自拖放载荷，绝不直接调用 Cold Fish API、索引或读取冷库分片正文。 |
| **[fvtt-zh-aliases](../fvtt-zh-aliases/DESIGN.md)** | 中文别名索引与搜索辅助 | 无需直接依赖 Neptunium，经 Truesight `api.names` 只读消费已导入世界文档及怪物内嵌条目上的 `flags.neptunium.englishName`，在保留中文显示名下即时核对提供方英文目录。 |
| **CPR / GPS / MISC / Midi-QOL / DAE** | 重度战斗宏与自动化实现 | Neptunium 是导入期消费者：同代际查询和创建后移交走 CPR 公开入口，不改写 CPR 函数、不提供 Medkit 候选。普通刷新保护外部机制；回到不移交时的机制须由 GM 逐文档确认。Babele 补缺继续保护外部合集的英文名。 |

**预览与导入怎样消费成员**：以条目的虚拟 UUID 及 `flags.neptunium` 中 `(prop, key, snapshotId)` 一致的可见世界副本为种子，在启用的 `game.modules.get("truesight").api`（`apiVersion === 1`）上调用 `catalog.read(seeds)`。只消费状态为 `member` 的种子所指向的 `groups.get(key).members`；`ready` 和 `unreviewed` 均可读，后者无需等待首次审核。按 UUID 去重，按当前玩家的可见性筛选（角色内嵌 Item 要求对角色至少有 `OBSERVER` 权限），只加载真实热合集和世界文档；正文未声明规则代际时，可读该成员自己的 `catalog.getMember(uuid).rules`。CPR / GPS / MISC 等自动化包即使在组中也不为原生组装供材；仅在导入期走独立的外部移交通道。

**目录不可用时**：未启用、接口不兼容、未就绪或读取失败时，不等待索引、不自行扫描合集。Neptunium 只凭自己的 flags 报告可见世界副本；未成组的自身副本只供“已存在”标记，预览和导入的文本、机制与视觉仍取自身转换。Quick Insert 使用条目自身的索引图标，不依赖目录就绪，也不代表组装后的立绘。

所有共享的零依赖跨模组适配层（`truesight-pack-bridge.mjs`、`quick-insert-bridge.mjs`、`drop-interceptor.mjs`、`lru-cache.mjs`）均由 [Bifrost](../bifrost/README.md) 统一维护并同步至 `module/scripts/shared/`，消费方只需依赖稳定契约结构而无需硬编码模块内部实现。

## 二、文档身份契约：`flags.neptunium`（`schemaVersion: 1`）

### 1. 字段结构

Neptunium 生成的每一份持久化 `Item`、`Actor`、`RollTable` 与 `JournalEntry`（以及经认领并刷新的既有世界文档）都在 `flags.neptunium` 下写入结构化身份元数据（类型定义见 [types/foundry-dnd5e.d.ts](types/foundry-dnd5e.d.ts) 中的 `NeptuniumFlags`）：

| 字段 | 类型 | 语义说明 |
| --- | --- | --- |
| `schemaVersion` | `1` | 元数据结构主版本；外部消费方在读取前应校验 `schemaVersion === 1`。 |
| `snapshotId` | `string` | 最近导入或完整刷新采用的不可变快照标识（如 `2026-04`）；单维度刷新只更新实际采用维度的出处。 |
| `key` | `string` | 规范复合身份键，格式为 `<prop>\|<source>\|<name>` 或 `<prop>\|<source>\|<qualifier>\|<name>`（如 `spell\|phb\|fireball`、`classFeature\|phb\|fighter:phb:2\|action surge`；仅中文条目以 `zh:` 为名称前缀，不含 `library` 段）。 |
| `prop` | `EntityType` | 5etools 源实体类别（`spell`、`monster`、`item`、`feat`、`class`、`subclass`、`classFeature`、`subclassFeature`、`race`、`background`、`optionalfeature`、`action`、`condition`、`table` 等）。 |
| `source` | `string` | 出版物或自家扩充来源代号（如 `PHB`、`XPHB`、`MM`、`XMM`）。 |
| `rulesEdition` | `"2014" \| "2024" \| "unknown"` | 严格隔离的规则代际标记，避免 2014 与 2024 同名条目串台。 |
| `library` | `"official" \| "third-party" \| "ours"` | 资料库归属层级。 |
| `pairingStatus` | `"bilingual" \| "en-only" \| "zh-only"` | 离线双语配对三态。 |
| `englishName` | `string \| null` | 规范英文原名；供 Truesight、`fvtt-zh-aliases` 与外部自动化工具在纯中文展示名下准确溯源。 |
| `chineseName` | `string \| null` | 规范中文译名（仅英文条目为 `null`）。 |
| `conversionHash` | `string` | 最近导入或完整刷新的目标结构指纹；单维度刷新不据此断言其余维度已同步。 |
| `textLanguage` | `"zh" \| "en" \| "bilingual"` | 文档生成或文本刷新时选用的说明语言策略。 |
| `automationSource` | `"official-book" \| "srd-reuse" \| "installed-pack" \| "recipe" \| "side-data" \| "english-structured" \| "chinese-structured"` | 组装文档实际采用的本地规则机制来源，不含单次外部移交意向或图标来源。标明是否复用已安装官方规则书、官方 SRD、通过 5.3 安全校验的本地热合集、声明式规则配方、声明式侧载、英文结构推导或中文结构与规则文本推导。 |
| `recipeId` | `string \| null \| undefined` | 当 `automationSource === "recipe"` 时记录命中的规则配方 ID；被更高或已让位复用取代时自动清理。 |
| `recipeOrigin` | `"builtin" \| "ours" \| "inline" \| "world" \| "api" \| null \| undefined` | 当 `automationSource === "recipe"` 时记录最终生效的配方登记来源层。 |
| `missingSourceFields` | `string[]`（可缺） | 这次转换未能从来源取得的字段，例如 `level`、`size` 或 `englishBiography`；供交付摘要使用，不参与配对、分组或写保护身份判定。 |
| `degraded` | `boolean` | 是否发生实际结构截断或必要机制缺失（如超九环法术截断，而非仅因缺少英文上游）。 |
| `degradationReasons` | `string[]` | 降级原因代码列表（无降级时为空数组）。 |
| `srdSourceUuid` | `string \| null \| undefined` | Item 记录实际提供同代际机制的真实合集 UUID，仅借图时不填；Actor / RollTable 保留兼容语义，记录实际提供美术的一份合集文档。不写入世界副本或虚拟合集 UUID。 |
| `sourcePackId` | `string \| null \| undefined` | 当继承本地合集机制（`official-book` / `srd-reuse` / `installed-pack`）时记录来源合集的 `collection` ID。 |
| `sourcePackLabel` | `string \| null \| undefined` | 提供机制的合集可读名称，不随独立挑选的图标改变。 |
| `appliedVisuals` | `{ img?, token? }` | 逐槽记录实际交付的 `{path, source, uuid, recipeId}`；后两项无对应来源时为 `null`。美术与机制来源互不替代。旧文档可无此字段；未认领文档的视觉刷新也可单独写入该字段，它不是身份证据。 |

怪物 NPC 的内嵌特性／动作（`Dnd5eNpcEmbeddedItemFlags.neptunium`）采用轻量的节段身份结构（不带 `schemaVersion` 与 `key`）：`{ section: NpcFeatureSection, englishName: string | null, rawEnglishName?: string, chineseName: string | null, appliedVisuals? }`，同样作为纯中文显示下的英文原名溯源依据。

### 2. `preUpdate*` 写保护保证

外部自动化医疗包（如 CPR Medkit）在接管物品或怪物时，常以 `{ diff: false, recursive: false }` 执行全量覆盖更新，容易无意抹除原有来源身份。Neptunium 在 `preUpdateItem`、`preUpdateActor`、`preUpdateRollTable` 与 `preUpdateJournalEntry` 四个 Hook 中运行纯函数守卫 `preserveNeptuniumFlagsOnUpdate`：

- 当目标文档已有合法顶层 `flags.neptunium`（`schemaVersion === 1` 且 `key` 非空）或合法怪物内嵌特性 `flags.neptunium`（`section` 非空且携带 `englishName` 或 `chineseName`）时，守卫自动拦截 `flags.-=neptunium`、`flags.neptunium = null`、全量覆盖缺失 `flags.neptunium` 及单个必填身份字段（含内嵌条目的已有 `rawEnglishName`）被置空或删除的操作，并将其恢复为既有值。
- 守卫仅操作 `flags.neptunium` 命名空间，绝不修改或删除任何同级模块标志（如 `flags["chris-premades"]`、`flags["gambits-premades"]`、`flags["midi-item-showcase-community"]`、`flags["midi-qol"]`、`flags.dae`、`flags.babele`、`flags.dnd5e`）。
- 仅当调用方在更新选项中显式传入 `{ neptuniumAllowClear: true }` 时，守卫放行主动清除。

## 三、虚拟合集与 Bifrost 桥接契约

### 1. 虚拟合集集合与交付层级

启用全局检索且用户具备浏览权限时，Neptunium 通过 Bifrost 的 `createTruesightPackBridge` 以提供者 ID `"neptunium"` 先注册出版物目录（`registerPublications`），再注册以下 8 个只读虚拟合集（`registerPackProvider`）：

| 虚拟合集 ID | Foundry 文档类型 | 涵盖 `EntityType` | Truesight 交付层级 |
| --- | --- | --- | --- |
| `neptunium.spells` | `Item` | `spell` | `fallback` |
| `neptunium.monsters` | `Actor` | `monster` | `fallback` |
| `neptunium.items` | `Item` | `item` | `fallback` |
| `neptunium.classes` | `Item` | `class`、`subclass` | `fallback` |
| `neptunium.features` | `Item` | `feat`、`optionalfeature`、`classFeature`、`subclassFeature` | `fallback` |
| `neptunium.origins` | `Item` | `race`、`background` | `fallback` |
| `neptunium.tables` | `RollTable` | `table` | `fallback` |
| `neptunium.rules` | `JournalEntry` | `action`、`condition` | `fallback` |

Bifrost 会将 `delivery: "fallback"` 写入各虚拟合集的 `metadata.flags.truesight.delivery`。该标记向 Truesight 与 Slow Insert 明确表达优先级与隔离边界：当已安装热合集或 Cold Fish 冷库（`delivery: "cold"`）存在同源成品资产时，规则源按需转换的 Neptunium 虚拟条目仅作为目录聚类与对比的兜底候选共存，不抢占热合集与成品冷库的首选排序，且会被 Truesight `names` 名称别名语料读取排除在外（`cold` 与已安装合集保留）。

在已激活状态下切换快照或存储路径时，Neptunium 通过 `invalidateCache()` 与 `syncEcosystem()` 以新快照索引原地原子替换 `registerPackProvider`／`registerPublications`（不再在中途触发无谓的 `unregisterPackProvider` 抖动，仅在拉取失败或未进入世界权限范围／设为 `globalSearchEntities = "none"` 时通过 `clearState()` 或 `unregisterPackProvider("neptunium")`／`unregisterPublications("neptunium")` 清理注册）。所有虚拟合集的 `visible` 仍随 `allowPlayerBrowse` 与当前用户权限动态计算。

### 2. 虚拟索引行如何证明对应

Bifrost 注册的是可见合集；身份由 Truesight 根据 `pack.index` 判定，Neptunium 不指定组或首选成员。[索引行构造器](module/scripts/domain/ecosystem.mjs) 提供以下共同证据：

- **文档与原名**：合集的 `documentName` 和行的 `type` 给出 Foundry 文档类与原生条目类型。Item 的 `system.identifier` 由声明的英文原名按 dnd5e 的严格 slug 生成（如 `Dark One's Blessing → dark-ones-blessing`）。`flags.neptunium.englishName` 保留原名或为 `null`；有原名时，行的 `originalName` 与仅存在于虚拟行的 `flags.babele.originalName` 与之一致。切换中文显示不改变证据，不用译名或快照键代替英文原名。
- **书目与规则代际**：`flags.neptunium.source` 原样保留 5etools 代号。`system.source.book` 将 `PHB / XPHB`、`DMG / XDMG`、`MM / XMM` 分别映射为 `phb14 / phb24`、`dmg14 / dmg24`、`mm14 / mm25`；其他代号交给 Truesight 出版物目录解析。只有来源目录提供书名或独立简称时，才补充 Truesight 尚未识别的书目；一个裸代号出现两次不能证明是同一本书。`system.source.rules` 取快照的 `2014` 或 `2024`，未知留空；不因出版年份、库别或对方的代际改写本方证据。`mm25` 属于 2024 规则。
- **类型上下文**：双语行从英文结构提取；`zh-only` 行可用自身结构与显式 `ENG_name`。完整规则与说明仍留在分片，不用于虚拟索引分组。

| 实体 | 用于区分同名实现的原生字段 |
| --- | --- |
| 法术 | `system.level` 与标准三字母 `system.school`（如 3 / `evo`）。新快照区分环阶缺失与确为戏法的 0。 |
| 职业／子职 | 职业使用自身标识；子职另给出所属职业的 `system.classIdentifier`。 |
| 职业特性／子职特性 | `system.type.value = "class"`、`system.classIdentifier`、`system.prerequisites.level` 与 `system.requirements`。子职特性用来源与母职业下唯一的子职全名，并以 `prerequisites.items = ["subclass:<标识>"]` 区分子职；不能只用母职业替代子职。Truesight 还要能在可见索引中印证所属对象。 |
| 专长／可选特性 | `system.type.value/subtype` 区分普通专长、起源专长、战斗风格等；`prerequisites.level/items` 保留可表达的前置条件。可选特性只用明确的职业等级条件提供所属职业，不将自由文本、特性类别或备选列表当作归属。 |
| 物品 | 行的原生 `type`（如 `weapon`、`container`）加上有据的 `system.type.value/subtype/baseItem`、`system.rarity`、`system.magicalBonus`。例如轻弩为 `simpleR / lightcrossbow`；不会把武器类别缺失默认为简易武器。 |
| 种族／背景 | 种族另提供可识别的生物类型与种族细类（`system.type.value/subtype`）；背景使用自身原生类型与标识。 |
| 怪物、随机表、动作／状态日志 | 同样提供书目、代际与原名。非 Item 按真实来源 UUID 判定同源；虚拟行不冒用已安装文档的 `_stats.compendiumSource`，同名本身不成组。 |

Truesight 在同一身份桶内核对英文键、规则代际和已解析书目交集：例如 SRD 5.1 可印证 `phb14`，SRD 5.2 可印证 `phb24`，两代不互通。没有警告且跨合集的兼容组合唯一时才能免审成组；同一合集的两个等价实现造成并列解时，保留两行等待审核。未解析书目、冲突或缺失的证据不由 Neptunium 补猜。已有不可变快照仍按原索引可用字段读取；新增的结构证据随用户显式构建新快照生效，不回写旧快照。

**缺字段不构成证据。** 轻量虚拟行保持原 UUID、`prop/key` 与 `pairingStatus`。未知环阶无 `system.level`，0 只代表有来源的戏法。材料价与耗材标记各自可缺；传奇动作的存在不推出次数 3（或无动作即 0），只有显式数值才有 `system.resources.legact.max`。未知 CR/体型/类型为无值；种族不默认 humanoid。中文内部关联用的哈希不是英文名，不入原名 flags 或检索证据。Quick Insert 副标题标示配对状态；它仅发布受当前权限和显式范围允许且支持拖放的条目，不是完整快照目录。

新快照用可选的 `indexFactsVersion: 1` 区分来源值。兼容旧快照时，读取器仅就未标记零环、可疑的材料默认值、中型、空 CR、默认 humanoid 在同快照分片核实；分片不可读不把未知变为肯定，也不移除该行。按类型读索引失败时，状态可附带 `failedIndexes`；其他已读类型仍发布，下次同步可重试。交付文档内的 `missingSourceFields` 是诊断，不是 Truesight 身份字段；不能用 Foundry 初始化后的默认值反填快照。


### 3. 瞬态虚拟 UUID 与持久化剥离规则

运行期检索索引在内存中为每条未导入条目分配确定性虚拟 UUID：`Compendium.neptunium.<packName>.<DocumentName>.<16位ID>`。该 UUID **严禁落盘到任何持久化世界文档**：

- **拖放与按需物化**：`installDocumentDropInterceptor` 在 `Item`、`Actor`、`RollTable`、`JournalEntry` 的 `fromDropData` 上拦截 Neptunium 拖放载荷，按需拉取分片并转换为原生文档；对 `Actor`、`RollTable`、`JournalEntry` 先按 `flags.neptunium.key` 复用当前快照已存在的世界文档，避免重复创建。世界启用 libWrapper 时，拦截以 `neptunium` 名义注册为 `MIXED` 包装（目标为 `CONFIG.<type>.documentClass.fromDropData`，系统子类替换核心类时另加核心基类），只认领 Neptunium 载荷，其余载荷交给链上其他包装；Neptunium 与 Cold Fish 互相声明认领自身载荷时跳过对方属于预期，不触发 libWrapper 冲突提示。未启用 libWrapper 时直接替换 `fromDropData`，多提供方逐层透传。
- **来源指针剥离**：在 `getDocument`、`fromDropData` 与所有 `import*Data` 写入路径之前，均强制执行 `Compendium.neptunium.*` 剥离（清除 `_stats.compendiumSource` 中的虚拟前缀）。
- **日志链接边界**：Quick Insert 的 `getJournalLink()` 仅在世界内已存在真实持久化文档时返回 `@UUID[<真实UUID>]{<名称>}`；未导入条目仅返回纯文本名称，不向日志正文注入失效虚拟链接。
- **依赖物化边界**：职业、子职、背景与种族的 `Advancement`（`ItemGrant` / `ItemChoice`）在导入或刷新规则机制时，先解析快照内引用。允许机制复用时，优先绑定该快照条目的可见、同代际官方同组成员 UUID；否则复用已存在的可见自身文档，或在显式物化时于托管世界文件夹内幂等创建依赖 `Item` 并写入真实 `Item.<id>`，绝不残留虚拟或伪 UUID。

## 四、公开模块 API（`apiVersion: 1`）与生命周期 Hook

### 1. 模块 API 清单

消费方通过 `game.modules.get("neptunium")?.api` 访问公开接口，并在调用前检查 `api?.apiVersion === 1`（完整 TypeScript 契约见 [types/foundry-dnd5e.d.ts](types/foundry-dnd5e.d.ts) 中的 `NeptuniumModuleApi`）：

| 接口 | 性质 | 权限与用途 |
| --- | --- | --- |
| `getStatus()` | 只读 | 返回模块版本、就绪状态、激活快照 ID、存储路径及 `localMechanicsReuseMode`、`allowPlayerBrowse` 等核心开关摘要。 |
| `getEcosystemStatus()` | 只读 | 返回最近一次 Quick Insert / Truesight 同步结果与已注册出版物计数；部分索引不可读时包含 `failedIndexes`。 |
| `listSnapshots()` | 只读 | 读取快照存储目录的 `registry.json` 与本地快照列表。 |
| `inspectSnapshotAudit(snapshotId)` | 只读 | 读取指定快照的 `audit/skipped.csv` 并返回按状态、实体与原因聚合的审计摘要。 |
| `searchSpells` / `searchMonsters` / `searchEntities` | 只读 | 基于轻量索引离线检索；旧快照歧义值仅按本节兼容规则核实。 |
| `previewSpell` / `previewMonster` / `previewEntity` | 只读 | 只读组装单条原生文档，同时返回逐维度出处 `provenance`（文本、机制、视觉、外部移交及拒绝原因）与投影 `delivery`（含 `visualSources`）；原单一候选诊断 `correspondence` 不再返回。Item 预览可传 `externalAutomation: "excluded"` 排除外部自动化；不探测，移交状态为 `not-applicable`。完整出处不写入 flags，预览不创建文档或移交。 |
| `convert*Record` | 纯函数 | 暴露法术、怪物、物品、职业、子职、特性、种族、背景、随机表与日志的纯领域转换器。 |
| `resolveSnapshotEntryForDocument(doc, {snapshotId?, includeUnclaimed?}?)` | 只读 | 用自身 `flags.neptunium` 或 Truesight 有效组内唯一的 Neptunium 虚拟 UUID 查快照。成功返回 `{resolved:true, via:"provenance"或"truesight", snapshotId, prop, key, entry}`；失败返回 `{resolved:false, reason, memberStatus?}`。未标记文档需传实时文档或含真实 `uuid` 的对象；此入口默认允许识别它们。 |
| `scanWorldUpdates(options?)` | 只读 | 默认识别已标记文档；未标记但带接管凭据或遗留来源的文档也可列出（不自动认领），可选 `includeActorItems`、`includeUnclaimed`。每项返回 `identifiedBy`、`externalTakeover`、独立的 `recovery`（或 null）、目标 `provenance` 与 `delivery`、三个维度的变更标记与 `changes[].category`；机制出处变化附 `sourceChange: {from,to}`。状态为 `up-to-date`、`text-changed`、`mechanics-changed`、`visual-changed`、`multiple-changed`、`missing-in-snapshot`、`unidentified` 或 `error`，各文档只计一次。无法识别时由 `skippedReasons` 解释，目录的非成员状态可见于 `memberStatus`，不再列本地候选。 |
| `openBrowser(options?)` / `syncEcosystem()` | 客户端交互 | 打开并聚焦指定标签页/条目，或显式刷新检索生态同步状态。 |
| `applyWorldUpdates(options)` | GM 显式写入 | 对选定世界 UUID 重新认定、组装，并按 `text` / `mechanics` / `visual` / `full` 更新；另有两种仅允许单文档的操作，见下。未标记文档须显式启用 `includeUnclaimed`；单维度不认领，未被外部接管的文档可经完整刷新认领。保留自定义立绘、Token、GM 笔记、同级 flags、角色运行期进度与外部自动化接管状态，单条失败不影响同批其余文档。 |
| `activateSnapshot` / `buildSnapshot` / `archiveSnapshot` / `unarchiveSnapshot` | GM 显式写入 | 管理本地不可变快照生命周期。 |
| `importSpell` / `importMonster` / `importEntity` | 显式写入 | 按权限将单条转换产物导入世界/合集/角色卡。Item 导入接受与预览相同的外部自动化排除选项。 |
| `validateRecipe` / `compileRecipe` / `listRecipes` | 只读 / 纯函数 | 校验单条声明式规则配方（`RuleRecipe`）、将其编译为原生 `sideData` 载荷或列举当前已加载配方（`builtin` / `world` / `api`）。 |
| `registerRecipes` / `unregisterRecipes` | 运行期注册 | 动态登记或注销 API 层规则配方（默认 `priority: "errata"`、`overrideSrd: true`，单条校验容错），配合世界可控刷新或按需转换免重建快照生效，可通过世界设置 `customRecipesJson` 配置持久化的世界级配方。 |

规则恢复与普通刷新共用 `resolveSnapshotEntryForDocument`，拒绝时不会退回名称匹配。快照或出处问题分别返回 `no-active-snapshot`、`snapshot-index-failed`、`missing-in-snapshot`、`invalid-identity` 或 `document-type-mismatch`。未标记文档可能返回 `unclaimed-disabled`、`missing-document-uuid`、`truesight-unavailable`、`truesight-not-ready`、`truesight-failed`、`not-grouped`（可附 `memberStatus`）、`no-neptunium-member` 或 `multiple-neptunium-members`。

**接管与恢复**：世界设置 `preferExternalAutomationOnImport` 和单次 `preferExternalAutomation` 只控制导入。Medkit 不再列 Neptunium，不能在那里检查或切换它的配方版本。替代入口是「世界刷新」。不要把普通 `mechanics` / `full` 当成恢复同意。

- 接管标识位于扫描项的 `externalTakeover.providers`（真实来源 ID）；`modules` 也可含父 NPC 或保守保护的第三方数据，不足以单独授权恢复。`provenance.externalHandover.status` 与 `delivery.externalHandoverStatus` 可为 `applied` 或 `legacy-source`，来源分别见 `appliedSource` 与 `appliedExternalSource`。恢复后重新投影为 `not-applicable`，不改写导入身份。
- GM 从一次扫描中取**一行**的 `recovery`，预览 `paths` 与 `differences`（简短前后值），确认后调用 `applyWorldUpdates({uuids: [row.uuid], snapshotId, mode: row.recovery.mode, selection: row.recovery.selection, includeUnclaimed})`。按原扫描传回凭据和识别范围；世界 UUID、快照条目、身份路径或提供方证据变化须重新扫描。服务不重放旧补丁，也不调用 CPR 执行恢复。
- `restore-mechanics` 仅适用于已识别且有自身 CPR / GPS / MISC 接管证据的文档；不覆盖文本、视觉、`flags.neptunium`、GM 笔记或已选成长。来自父 NPC 的普通保护不会授权重置其每个子项。`clear-legacy-source` 只在旧来源仍为 `neptunium` 时删除 CPR 的 `info.source/version/rules`，不改规则；没有快照对应也可确认清理，不认领。扫描、启动和切换快照均不写世界文档。

### 2. 生命周期 Hook

| Hook 名称 | 方向 | 载荷与语义 |
| --- | --- | --- |
| `neptuniumSnapshotChanged` | Neptunium 触发 | 载荷为 `{ snapshotId: string \| null, storePath: string }`。在 GM 显式切换激活快照或修改快照存储路径后单次触发；本地缓存已先失效并安排 `syncEcosystem()` 原地原子替换虚拟合集注册（失败时回退清理），外部只读监听方可据此刷新派生缓存。 |
| `neptuniumRecipesChanged` | Neptunium 触发 | 载荷为 `{ origin: "world" \| "api", registeredIds?: string[], removedCount?: number, invalidCount?: number }`。在修改 `customRecipesJson` 世界设置或调用 `registerRecipes` / `unregisterRecipes` 成功变更运行期配方后触发，外部只读监听方可据此提示或刷新派生 preview。 |
| `QuickInsert:IndexCompleted` | Neptunium 监听 | 在 Quick Insert 索引重建完成后同步回注 Neptunium 虚拟检索条目。 |
| `sidebarLayoutApplied` | Neptunium 监听 | 与 `sidebar-layout` 协作同步右侧边栏入口按钮。 |
| `createItem` | Neptunium 监听 | 仅在创建者客户端对符合策略的带标记 Item 尝试导入后移交；显式导入抑制重复触发。不注册 CPR 就绪回调。 |

## 五、干净退场保证

停用或卸载 Neptunium 后，世界与生态保持完整自洽：

1. **已导入文档完全独立**：世界目录、角色卡与自建合集中的 `Item`、`Actor`、`RollTable`、`JournalEntry` 均为标准原生 `dnd5e` `5.3.x` 数据模型；全部 `Activities`、`Advancement`、`ActiveEffect` 与依赖 UUID 均指向真实官方合集或真实世界文档，不含任何 `Compendium.neptunium.*` 或私有脚本依赖。
2. **角色成长不受影响**：1–20 级职业与子职文档使用原生 `Advancement` 与已落盘的真实特性/法术 UUID，卸载 Neptunium 后仍可正常升级、降级与掷骰结算。
3. **Babele 静态翻译包独立存续**：由离线 CLI `tools/babele-gap-pack.mjs` 导出的标准静态 JSON 不依赖 Neptunium 运行时，卸载模组后 Babele 继续照常加载。
4. **零服务端与核心补丁**：Neptunium 不修改 Foundry 服务端代码、不篡改 `CONST` 或全局 `fromUuid`，停用后所有内存虚拟合集与 `fromDropData` 拦截随刷新自动消失，不残留运行时副作用。
