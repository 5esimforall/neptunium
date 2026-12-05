# Neptunium 开发路线图（规则自动化精确度治理、生态协同与浏览器体验）

Neptunium 已具备完整的基础内容平台能力（离线双语快照、全局检索、19 类实体转换、官方 SRD 同代际复用、Babele 补缺包、世界可控刷新与独立审计工具链），并已完成前两阶段规则自动化治理底座。当前路线一方面围绕“免费 SRD 直接复用 + 保守直白推导 + 跨实体纯数据配方与模板编译器”继续扩充核心法术配方与回归基线，另一方面进一步打通与 CPR / GPS / MISC 及统一医疗包（Medkit）流程的优先协同与双向管理。浏览器界面的体验打磨另列于第四节。产品长期愿景见 [DESIGN.md](DESIGN.md)，当前管线架构与模块映射见 [IMPLEMENTATION.md](IMPLEMENTATION.md)，跨模组契约见 [ECOSYSTEM_CONTRACT.md](ECOSYSTEM_CONTRACT.md)。

---

## 一、路线动机与治理原则

离线全量审计显示，规则自动化的核心误差主要来自两类旧路径：一是对复合效果、多选一分支与跨回合节奏强行拼装的自然语言正则；二是上游 Plutonium 法术 `sideData` 自身缺失主活动、遗漏次级 `spellSlot: false`、夹带外部标志与伪 UUID，且其中约 80% 的官方条目已由免费 SRD 完整覆盖。同时，在已启用 CPR / GPS 等重度战斗自动化的世界中，桌边仍存在两段衔接断点：导入阶段仍需玩家逐条手动点击 Medkit 移交，而 Neptunium 自身逐步完善的声明式规则配方也尚无法在 Medkit 内被统一选择、切换与感知更新。

因此，本路线确立四项治理边界：

1. **免费 SRD 与已安装官方合集优先**：运行期默认复用同代际官方合集产物，避免用手工或启发式结构重造权威轮子，仅在显式标记 `overrideSrd: true` 的勘误或用户配方下阻断覆写。
2. **直白推导保守留白**：文本推导与通用映射只负责单段、无歧义的攻击、豁免、伤害、治疗与静态单段增益；遇互斥分支或多阶段节奏即停止猜测、保留基础可用结构。
3. **声明式模板 + 纯数据配方**：跨实体复杂机制、勘误与用户扩展统一采用纯 JSON 可序列化配方与两层规则模板表达，同时提供免重建快照的本地包、`ours/recipes(.json)`、内联字段、模块 API 与世界级自定义设置。
4. **外部重度自动化优先与统一医疗包双向协同**：在保持对 CPR / GPS / Midi-QOL 零强依赖、可随时干净退场的前提下，支持主持人按需开启导入期自动优先移交 CPR / GPS（同时完整保留 Neptunium 的中文展示名、说明文本、立绘与出处元数据），并以按需虚拟提供方形态将 Neptunium 声明式配方接入统一 Medkit，支持版本追踪与双向无损切换。

---

## 二、阶段规划

| 阶段 | 状态 | 核心交付与清理边界 |
| --- | --- | --- |
| **阶段 1：共性修复与审计基线** | **已完成**（`6f19315`、`35ad881`） | 修复无伤害 `onSave` 误标减半、侧载无类型全量回落、次级活动误扣法术位、`@mod` 漏提、条件自伤误抽与专注维持豁免误并等问题；升级离线语义审计（7 项高精度检查与模板候选分诊队列）；更新 [DESIGN.md](DESIGN.md) 并确立规则自动化治理新路线。 |
| **阶段 2：跨实体模板编译器与纯数据配方登记表** | **已完成**（`9c60c79`） | 建立 `types/recipes.d.ts`、`validator.mjs`、`compiler.mjs`、`registry.mjs` 与共享语义原语；实现 `composite` / `patch` 双引擎及 6 类法术原型（`exclusive-modes`、`zone-hazard`、`phased-state`、`mark-rider`、`smite`、`enchant-item`）+ 2 类跨实体模板（`resource-pool`、`ability-cap-asi`）；彻底移除 `curated-side-data.mjs`（迁移全部 17 条核心条目）、单法术/多分支 buff 正则、`ongoingRepeat` 克隆及注水层英文活动名/图标 `spellSlot` 猜测；法术默认跳过上游 Plutonium `record.sideData` 机制（保留安全 `img`、`ours` 本地侧载与内联覆写）；接入 `ours/recipes(.json)`、内联 `neptuniumRecipe`、公开 API（`registerRecipes` 等）与世界自定义 JSON（默认最高优先级与 `overrideSrd: true`，免重建快照配合世界可控刷新）；`flags.neptunium.automationSource` 新增 `"recipe"`（附 `recipeId`/`recipeOrigin`），审计分诊按免费 SRD 覆盖率分流。 |
| **阶段 3：CPR / GPS 优先协同与 Medkit 双向管理** | **已完成** | 先行加固 `world-refresh.mjs` 对外部自动化的完整机制保护与配方 `midiProperties` / 跨实体 `flags` 透传对称性；落地导入期可选优先移交 CPR / GPS 管线与预览单次让位开关；通过 `cprReady` 可选桥接将 Neptunium 作为虚拟按需低优先级来源接入统一 Medkit（防普通条目黄灯噪音、支持配方哈希版本追踪与双向切换）。 |
| **阶段 4：非 SRD 核心法术配方库与金标准回归** | **规划中** | 依据审计报告的 `officialNonSrd` 分诊队列，按书目与原型模板批量补充 `XGE`、`TCE`、`FTD`、`FRHoF` 与非 SRD `PHB`/`XPHB` 高频复杂法术纯数据配方；建立分层金标准对照测试集，并与同代际官方参考包执行批量字段差分回归。 |
| **阶段 5：扩展语料分诊与实机联调** | **规划中** | 按需分诊并清理第三方与本地 `ours` 语料残留缺陷；在 Foundry V13 隔离实例中与 Midi-QOL、DAE、CPR 完成多阶段状态机边界实机联调；结合实际使用反馈评估是否在浏览器窗口内补充图形化配方编辑器。 |
| **架构收敛：收集、认定与组装** | **已完成**（C8：Medkit 候选也已统一组装） | 身份认定交给 Truesight，Neptunium 按维度组装并以同一结果交付；各项差距的闭合情况见下节。 |

### 架构收敛：收集、认定与组装

[DESIGN.md](DESIGN.md) 已改为“Truesight 收集与认定 → Neptunium 按维度组装 → 同一结果交付”的结构，其中确定性对应免 GM 审核。各项差距已按下表闭合：

| 已落地的实现 | 对应目标 |
| --- | --- |
| [entry-catalog.mjs](module/scripts/runtime/entry-catalog.mjs) 的 `resolveComposeMembers` 已只从 Truesight 有效组取外部成员；目录不可用时只识别自身世界副本，交付自身转换。检索虚拟行使用自身图标 | 外部条目的同一性只来自 Truesight 有效成员关系；Neptunium 保留快照内部的中英配对，并为自身条目提供身份证据 |
| Truesight 已提供确定性与已审核成员投影；Neptunium 的 fallback 索引提供[逐类型身份证据](ECOSYSTEM_CONTRACT.md#2-虚拟索引行如何证明对应)，导入、预览、存量刷新与 Medkit 已消费该投影 | 组装与刷新统一消费该投影；证据不足或同一侧的实现不唯一时不自行认定 |
| 导入与预览已接入 [compose.mjs](module/scripts/domain/compose.mjs)：文本、机制与视觉分开记账；`automationSource` 和 `DeliverySummary` 均投影自出处。配方阶梯只在原生底座内生效 | 纯领域组装函数按文本、规则机制、视觉三个维度独立挑选，输出文档与逐维度出处表；配方是规则机制维度的候选，交付摘要只渲染出处表 |
| **C7 已完成**：[世界刷新](module/scripts/runtime/world-refresh-service.mjs) 凭自身出处或同组唯一的 Neptunium 虚拟条目识别，重新组装后比较文本、机制、视觉；不采用被刷新文档自己的素材 | 刷新即对 Truesight 认定的成员重新组装，再逐维度比较 |
| **C8 已完成**：[Medkit](module/scripts/runtime/cpr-medkit-bridge.mjs) 通过统一入口认定条目，以 `externalAutomation: "excluded"` 组装候选并对实际机制取指纹；未识别原因在「本地快照」页可查 | 候选提供 Neptunium 不移交时的文本、机制和视觉，组装不回调 Medkit |

迁移已按以下顺序完成，实现与协作边界分别见 [IMPLEMENTATION.md](IMPLEMENTATION.md) 与 [ECOSYSTEM_CONTRACT.md](ECOSYSTEM_CONTRACT.md)：

1. **Truesight 确定性对应层**：成员关系加入免审核层，处理身份在任一侧不唯一、GM 分开决定与证据变化；Slow Insert 与 fvtt-zh-aliases 消费同一份有效投影并回归验证。
2. **补齐身份证据（已完成）**：经 Bifrost 注册的按需条目携带出版来源、英文原名、规则代际与可证实的类型上下文；[消费者测试](tests/truesight-identity.test.mjs) 覆盖免审对应及保持独立的边界。
3. **组装函数**：在 `module/scripts/domain/` 实现逐维度组装与出处表，取代 L1–L4 与 `srd-reuse` 的裁决；浏览器交付摘要改为渲染出处表。
4. **移除自有对应（C6–C8 已完成）**：已删除快照到外部合集的本地匹配、合集索引池及检索列表的视觉配对。组装改读 Truesight；无可读目录时只交付自身转换。未标记世界文档只按 Truesight 认定刷新，Medkit 也已在 C8 移除本地反查。
5. **统一交付**：导入、拖放、刷新和 Medkit 使用同一组装入口。Medkit 固定排除外部自动化，仍可采用同组官方书机制与其他成员的立绘。

验收覆盖：

- **确定性对应**：完整一致的身份直接成组；身份在一侧不唯一、GM 已记录分开或证据变化时不成组或自动解除。
- **组装**：各维度独立挑选（如机制取自官方合集、立绘取自第三方合集）；跨代际与结构不合格的候选被拒；出处表与落盘结果一致。
- **降级与权限**：停用 Truesight 时只交付自身转换；玩家与 GM 各按自身可见成员组装。
- **刷新**：Neptunium 导入的文档与 Truesight 认定的外部文档都能逐维度比较，主持人改过的维度保持不变；隔离世界中未被索引的无标记角色内嵌物品返回 `not-indexed`，不能认领；有自身出处的内嵌物品不依赖索引。
- **Medkit**：排除外部自动化时不探测提供方。对同一条目和偏好，候选与不移交时的导入结果逐维度一致；识别失败不产生可应用的占位项。

待定：Medkit 提供方的长期归属见下节；Slow Insert 的默认成员是否直接采用组装结果。目前它按首选、自动化能力、完整度与语言自行挑选。

### 核心职责与减负（待决）

“Babele 静态补译”（迁移至 [tools/babele-gap-pack.mjs](tools/babele-gap-pack.mjs)）与“DOM 测试夹具”（抽取至 [tests/helpers/dom-stub.mjs](tests/helpers/dom-stub.mjs)）已完成收敛。
原先待决的“世界刷新范围”与“全局搜索图标”纳入架构收敛：未标记世界文档的刷新已在 C7 改读 Truesight；检索列表已直接使用条目自身的索引图标，同组立绘在预览和导入时选择。剩余待决事项如下：

| 待决事项 | 建议归属 | 可删除的维护责任 | 采纳后用户失去的能力 |
| --- | --- | --- | --- |
| CPR / GPS 与 Medkit | 导入时向 CPR / GPS 单向移交的能力归核心。若保留在 Medkit 中选用 Neptunium 配方的能力，由 CPR 适配层维护。 | 若撤掉 Neptunium 的 Medkit 提供方，可删除为它包装的候选枚举、首选来源和版本检查逻辑，以及相应的 CPR 版本适配测试。 | 若撤掉提供方，用户将失去在 Medkit 中切回 Neptunium 配方和查看该配方更新提示的能力。 |

---

## 三、阶段 3 详细设计：CPR / GPS 优先协同与 Medkit 双向管理

### 1. 架构路线选型：虚拟按需 Provider vs 导出真实世界合集

对照 CPR `1.5.49` 的初次核验与 `1.5.53` 的安装源码回放（`compendiumUtils.js`、`medkit-item.js`、`itemUtils.js`）及 [fvtt-zh-aliases](../fvtt-zh-aliases/docs/architecture.md) 共享查询路由的实际源码行为，两种潜在接法的能力边界如下：

| 对比维度 | 路线 A：虚拟按需 Provider 接入 Medkit（采用） | 路线 B：同步导出真实合集接入 `additionalCompendiums` |
| --- | --- | --- |
| **运行机制** | 通过可选 `cprReady` 桥接注册内存级查询与更新校验，仅在查询或应用时从当前快照与配方表按需编译完整 `Item` 文档，不写入真实世界合集 | 将已定义配方定期导出并维护到世界 Compendium，加入 CPR 的 `additionalCompendiums` 设置 |
| **CPR `_apply` 兼容性** | **原生兼容**：核实 `ItemMedkit._apply` 直接将 `availableAutomations` 中选中项的 `source.document` 交给 `ItemMedkit.update`（调用 `.toObject()` 复制数据，不依赖 `fromUuid` 拉取磁盘合集） | 原生兼容 |
| **中文条目与 2014 / 2024 代际隔离** | 按自身出处或 Truesight 同组唯一的 Neptunium 条目认定，再校验查询代际；证据缺失时不提供候选 | **存在硬伤**：CPR `default:` 合集分支按 `item.name` 字面匹配（纯中文易失配），且 `itemUtils.isUpToDate` 的 `default:` 分支调用 `getItemFromCompendium` 时不传 `rules` 参数，混放 2014 / 2024 条目会版本串台 |
| **配方变更同步与世界轻盈度** | 修改 `ours/recipes(.json)`、`customRecipesJson` 或调用 `registerRecipes` 后**即时生效**，零合集膨胀，契合按需物化设计原则 | 每次修订配方都需重跑批量导出才能更新合集，偏离零预装、按需到达的设计 |
| **退场与无副作用保证** | 采用[纯领域模块](module/scripts/domain/cpr-medkit.mjs)与[运行期可选桥接](module/scripts/runtime/cpr-medkit-bridge.mjs)；世界未启用 CPR 时完全休眠，停用或卸载即时 `stop()` 还原入口 | 卸载后残留静态世界合集文档，需要额外手动清理 |

因此，阶段 3 确立采用 **路线 A（虚拟按需 Provider + `cprReady` 可选桥接）**。

### 2. 目标一设计：导入期默认优先 CPR / GPS（Neptunium 作为可选替换）

1. **世界设置与作用范围**
   - 新增世界设置 `preferExternalAutomationOnImport`，可选值：
     - `"off"`（显式关闭，保持全量 Neptunium 原生转换）
     - `"player-and-standalone"`（**默认开启**：当世界未启用 CPR 时无开销空操作；启用 CPR 时，对法术、特性、物品等独立条目及导入至玩家角色卡的条目自动启用优先移交；批量生成 NPC 怪物时默认跳过内嵌条目的逐条移交，避免批量导入延时抖动）
     - `"all"`（包含 NPC 内嵌法术与怪物特性在内统一尝试移交，单条失败静默保留原生落盘）
2. **导入后无缝交接管线**
   - `importer.mjs` 先按既有转换器完成标准原生文档创建与落盘（确保 `name`、`system.description.value`、`img`、`system.identifier`、`system.source.rules` 与 `flags.neptunium` 完整就位）。
   - 若命中开启范围且世界已加载可用的 `chrisPremades.utils.compendiumUtils` 与 `chrisPremades.utils.itemUtils`：
     1. 调用 `compendiumUtils.getAllAutomations(importedItem, { rules })`（当世界同时安装 `cpr-zh-aliases` / `gps-zh-aliases` / `misc-zh-aliases` 时会自动凭 `flags.neptunium.englishName` 命中英文候选，并严格遵循主持人在 CPR `additionalCompendiums` 中排列的 CPR / GPS / MISC 优先级），并在查询与移交期间通过对象引用与标识令牌双重抑制自身注入（兼容 `fvtt-zh-aliases` `lookupView` 代理）。
     2. 显式排除 `entry.source === "neptunium"` 自身候选确认外部最佳候选后，调用 CPR 公开入口 `itemUtils.itemUpdate(importedItem)` 原地完成自动化接管。已对照 CPR `1.5.49` `ItemMedkit.update` 源码核实其 `keepPaths` 会保留目标物品的 `name`、`system.description.value`、`system.source`、`system.prepared`、`system.method`、法术 `system.uses` 与非默认 `img`，同时 Neptunium 的 `preUpdateItem` 守卫（[metadata-guard.mjs](module/scripts/domain/metadata-guard.mjs)）会在其 `{ diff: false, recursive: false }` 全量覆盖中完整保住 `flags.neptunium`。
     3. 若 `getAllAutomations` 或 `itemUtils.itemUpdate` 抛出异常或返回空候选，记录诊断日志并静默回退，使完整可用的 Neptunium 配方或原生文档保留原样。
3. **预览探测与单次控制**
   - 在条目预览面板提供轻量的只读外部可用性探测（仅查询当前激活外部来源是否命中候选，如标记 `CPR` / `GPS` / `MISC`），并提供单次导入覆写开关（“本次保留 Neptunium 版本，不移交 CPR / GPS”）。
   - 已移交给 CPR / GPS 的条目进入世界或角色卡后，随时可通过目标二的统一 Medkit 流程一键切回 Neptunium 配方或原生兜底。

### 3. 目标二设计：以 CPR Medkit 应用与管理 Neptunium 自动化

1. **统一查询入口接管与 `fvtt-zh-aliases` 加载顺序对称性**
   - 在 `cprReady` 后，可选桥接按最小侵入原则包装公开入口，并在停用或调用 `stop()` 时严格按链表条件还原原函数（与 [fvtt-zh-aliases/shared/medkit-lookup.mjs](../fvtt-zh-aliases/shared/medkit-lookup.mjs) 采用同款保守还原逻辑）：
     - `compendiumUtils.getAllAutomations`：先执行前置原生或上游路由查询，再由纯函数裁剪器决定是否追加 `source: "neptunium"` 的按需编译候选，并按配置的优先级权重重新排序。
     - `compendiumUtils.getPreferredAutomation`：在调用时刻读取公开的 `compendiumUtils.getAllAutomations` 返回首项文档，确保外部状态提示、标题栏图标与 Medkit 首选结果严格一致。
     - `compendiumUtils.getAppliedOrPreferredAutomation`：当 `itemUtils.getSource(item)` 已为 `"neptunium"` 时，直接通过自身解析器返回最新按需构造的 Neptunium 文档而不切换到其他提供方；为其他来源时保持原有委托。
     - `itemUtils.isUpToDate`：拦截 `source === "neptunium"`，改由版本指纹对比返回状态码，避免落入 CPR 原生的 `game.packs.get(source)` 合集查找而恒返回 `-1`。
   - **加载顺序对称性分析**：无论 Neptunium 先加载还是 `fvtt-zh-aliases` 先加载（共享路由使用 `Symbol.for('fvtt-zh-aliases.medkit-lookup.v1')`），两者均完全正交：
     - `fvtt-zh-aliases` 的 `getAllAutomations` 重试逻辑仅收取 `entry.source === provider.source`（即 `chris-premades` / `gambits-premades` / `midi-item-showcase-community`），天然忽略其他来源，不会对 `"neptunium"` 产生重复重试或错归源；
     - `fvtt-zh-aliases` 的 `getAppliedOrPreferredAutomation` 遇到非己方注册的已应用来源 `"neptunium"` 时，先透传 `originals.getAppliedOrPreferredAutomation`（命中 Neptunium 包装即直接返回，绝不错误切换提供方）；
     - 两者对最终候选均按 `a.priority - b.priority` 稳定排序。
2. **候选暴露策略与防黄灯噪音（`medkitProviderScope`）**
   - 新增世界设置 `medkitProviderScope`，可选值 `"recipes-only"`（默认）、`"all"` 与 `"off"`，以及低优先级数值设置（CPR `getAllAutomations` 按数值升序排列，默认设为低于 CPR / GPS / MISC 的较大值如 `priority: 100`）：
     - **未接管条目（`isUpToDate === -1` 且无外部自动化标志）**：在默认 `"recipes-only"` 模式下，**仅当**当前快照命中声明式 `recipe`（`automationSource === "recipe"`）时才向上暴露 Neptunium 候选，避免普通直观推导法术使角色卡上满屏 Medkit 图标泛黄。
     - **已被 CPR / GPS / MISC 接管（或当前 `source === "neptunium"`）的条目**：在 `getAllAutomations` 中允许暴露匹配的 Neptunium `recipe`（若无配方且已有外部接管时可暴露原生兜底候选），供用户在已打开的 Medkit 下拉列表内作为可选替换一键切回；由于该条目已有明确 `source`，其外部状态色仍由现有已应用版本判断主导，不增加额外视觉噪音。
     - **非 Neptunium 导入的世界既有条目**：经只读 `resolveSnapshotEntryForDocument` 查询实时 UUID，只接受 Truesight 有效组中唯一的 Neptunium 条目。识别失败时保留原 Medkit 列表，将原因列在 Neptunium「本地快照」页，不猜测、不认领。
3. **内存文档构造、配方版本追踪与状态徽章**
   - 根据当前激活快照、生效配方登记表与世界语言策略实时构造标准原生 `Item` 数据结构作为候选 `document`（对原本不带 `flags.neptunium` 的外部世界物品，避免强行写入 `flags.neptunium` 认领身份），并仅依据机械结构与配方来源生成确定性版本字符串 `<originTag>+<8hex>`（剥离显示名、说明文本等客户端语言偏好字段，避免不同语言客户端间出现伪过时翻跳）。
   - `itemUtils.isUpToDate` 对 `source === "neptunium"` 的语义如下：
     - 指纹与当前按需构造产物的版本一致 → 返回 `1`（匹配 / Up to Date）；
     - 主持人在 `customRecipesJson`、`ours/recipes.json` 或 API 中修订了配方，或切换快照导致实际交付的机制字段或机制来源变化 → 返回 `0`（过时 / Out of Date，Medkit 状态变为橙色，点击一键更新即可原地升级至最新配方）；
     - 当前快照中找不到无歧义对应条目，或该条目已被删去对应配方且作用域不允许普通原生项 → 返回 `-1`。
4. **下拉菜单本地化与双向切换清理**
   - 注册 CPR 约定的本地化键 `CHRISPREMADES.Medkit.ModuleIds.neptunium`（如英文 `Neptunium Recipe` / 中文 `Neptunium 规则配方`），使 Medkit 下拉菜单直接显示清晰名称。
   - 从 CPR / GPS 切换至 Neptunium 时，CPR `ItemMedkit.update` 以 `{ diff: false, recursive: false }` 覆写文档、清除 `item.effects` 与缺失的 `flags.midi-qol.onUseMacroName` / `flags.chris-premades.macros`，而由于 Neptunium 构造文档本身仅携带原生 `Activities` / `ActiveEffect` / `flags.neptunium`（及配方自身的 `flags`），外部模块残留 `flags` 被一并清零，同时保留物品显示名、正文、立绘、`system.source` 与受 `preUpdateItem` 守卫保护的 `flags.neptunium`。当用户在 Medkit 中选择 `None` 时，`ItemMedkit._apply` 清除 `flags.chris-premades`，文档立即回归纯原生 `dnd5e` 状态。

### 4. 协同基础加固（同阶段前置必做项）

1. **`world-refresh.mjs` 外部接管语义区分与全量机制保护**
   - 在 [world-refresh.mjs](module/scripts/domain/world-refresh.mjs) 的 `detectExternalAutomationTakeover` 中，当文档仅携带 `flags["chris-premades"].info.source === "neptunium"`（且无外部 `macros`、其他 `chris-premades` 运行标识或 `gambits-premades` / `midi-item-showcase-community` 接管标志）时，**不判定为外部自动化接管**：
     - 允许 `scanWorldUpdates` / `applyWorldUpdates` 正常随快照和配方变更刷新机制与版本指纹；
     - 在刷新计划中同步保持 `flags["chris-premades"].info.version` 为最新指纹，避免 Medkit 误报过时。
   - 当存在真实外部自动化接管（`chris-premades`、`gambits-premades`、`midi-item-showcase-community`）时，将 `evaluateItemRefresh` 中 `externalTakeover.protectMechanics` 的保护边界从现有的 `activities` / `effects` / `riders` 扩展到完整覆盖顶层机械 `system.*` 字段（包括 `activation`、`target`、`range`、`duration`、`uses`、`damage`、`properties`、`advancement` 等），彻底消除执行 `mechanics` 或 `full` 刷新时“外层系统属性被回写、内层活动与效果停在 CPR/GPS”的半覆写损坏风险；`text` 仅文本刷新继续保持安全放行。
2. **配方编译器与跨实体 `flags` 透传对称性**
   - 在 [compiler.mjs](module/scripts/domain/recipes/compiler.mjs) 的 `compileActivitySpec` 扩展属性白名单中补入 `"midiProperties"`，与 [activities.mjs](module/scripts/domain/side-data/activities.mjs) 保持一致，使自定义配方可直接携带 Midi-QOL 活动属性。
   - 在 [origin-converter.mjs](module/scripts/domain/origin-converter.mjs)（`race` 与 `background`）中补齐文档级 `effectiveSideData.flags` 合入逻辑，与 `spell`、`class`、`item` 及已由 `applyMonsterSideData` 合入 `flags` 的 [monster-converter.mjs](module/scripts/domain/monster-converter.mjs) 对齐。

### 5. 明确非目标与跨项目边界

- **零强依赖与无源码补丁**：Neptunium 的 `module.json` 不增加对 CPR、GPS 或 Midi-QOL 的必选或硬性推荐依赖，不修补第三方模组源文件，也不在世界持久化文档中残留 `Compendium.neptunium.*` 虚拟 UUID。
- **不越界接管怪物主卡与战斗事件字面比较**：NPC 怪物主体 Actor 级 Monster Medkit 以及 GPS 在战斗事件钩子中直接按字面 `item.name` 比较旁观者物品的路径，继续属于 [fvtt-zh-aliases](../fvtt-zh-aliases/DESIGN.md) 与 [Truesight](../truesight/DESIGN.md) 的协作边界；Neptunium 持续通过受 `preUpdateActor` / `preUpdateItem` 写保护的 `flags.neptunium.englishName` 向上游提供可靠原名证据。

### 6. 阶段 3 验收与测试方案

1. **纯领域单元测试**
   - `world-refresh` 覆盖：真实外部接管下执行 `mechanics` / `full` 刷新时完整保留顶层 `system.*` 机械字段、`activities` 与 `effects`，以及 `info.source === "neptunium"` 不被误判为外部接管且同步刷新版本指纹。
   - `recipes` 覆盖：`compileActivitySpec` 保留 `midiProperties`，`origin` 与 `monster` 转换器合入配方 `flags`。
   - `cpr-medkit` 纯领域逻辑覆盖：未接管普通法术在 `"recipes-only"` 下不暴露候选、配方条目暴露低优先级候选、已外部接管条目允许暴露切换候选、严格代际隔离对应、指纹变更驱动 `isUpToDate`（`1` / `0` / `-1`）判断。
2. **CPR 源码回放集成测试**
   - 在隔离 VM 环境中复用本机 CPR 源码（`compendiumUtils`、`itemUtils`、`ItemMedkit`）与 `fvtt-zh-aliases` 共享路由，双向验证两种插件加载顺序下 `getAllAutomations`、`getPreferredAutomation`、`getAppliedOrPreferredAutomation`、`ItemMedkit.update`（`CPR ↔ GPS ↔ Neptunium` 双向切换保留中文展示名/正文与 `flags.neptunium`）、`isUpToDate` 状态迁移及 `stop()` 完全还原。
3. **Foundry V13 隔离实例实机验收清单**
   - 在 `node ../../tools/fvtt-dev.mjs` 隔离世界中实机检查：开启导入优先移交后的即拖即用结果、预览取消移交按钮、角色卡法术标题栏/Medkit 状态灯（普通法术不误亮黄灯，配方条目与已接管条目可切换）、修订配方后橙灯升级，以及停用 CPR 或 Neptunium 后已导入文档的无损运行状态。

---

## 四、浏览器体验打磨

2026-12-04 在隔离实例（`arenae` 世界、GM、界面语言 `cn`、窗口 960×680 与 640×560）中走查浏览器四个标签页，并对照运行壳层源码，发现主要问题集中在三处：中文桌面仍露出原始英文键与 5etools 代码；筛选与导入控件挤占详情空间；三个条目标签页各自重复实现筛选、详情状态与导入流程。本节为每项问题记录观察证据、方案与状态，按“编号”顺序实施；后项可依赖前项产出的共享结构。

各项方案遵循同一组约束：界面文案经本地化资源提供并同步中英文；`dnd5e` 枚举标签取自系统 `CONFIG.DND5E` 与 `game.i18n`，缺失时回落原键；筛选、详情状态与导入流程沉淀到 [entity-tab-shell.mjs](module/scripts/runtime/entity-tab-shell.mjs)，标签页只描述自身差异；调整模块分工时同步 [IMPLEMENTATION.md](IMPLEMENTATION.md)。

### B1 详情与筛选的 `dnd5e` 枚举本地化

- **现象**：法术详情显示 `action`、`60 ft`、`24 hour`、`somatic`；怪物详情显示 `walk 30 ft.`、`darkvision 60 ft.`、`Immune: fire`、大写技能键与 `Legendary Actions`；物品稀有度显示 `uncommon`，文档类型药丸显示 `Item`；“物品类别”筛选列出 60 个 5etools 代码（`$`、`$A`、`ADVEQ` 等）。同一实例中 `CONFIG.DND5E` 已能给出“动作 / 尺 / 小时 / 姿势 / 非普通 / 药水 / 黑暗视觉”。
- **方案**：新增运行壳层标签解析器，按 `CONFIG.DND5E` 解析激活类型、距离与时间单位、法术成分、移动与感官、伤害与状态、语言、技能、属性、稀有度及文档类型与子类型，经共享上下文注入三个详情渲染器；CR、等级、免疫 / 抗性 / 易伤、传奇动作、悬浮等 Neptunium 自有片段进入本地化资源。5etools 标准物品类别代码由 `NEPTUNIUM.ItemTypeCode.*` 中英表翻译，选项以 `title` 保留原代码，未收录的自制代码回落原码。
- **状态**：已完成。解析器为 [dnd5e-labels.mjs](module/scripts/runtime/dnd5e-labels.mjs)；可选特性类别（`NEPTUNIUM.OptionalFeatureType.*`）与 5etools 子类型（`NEPTUNIUM.Subprop.*`）筛选沿用同一“译名 + 原码回落”规则。

### B2 转换说明结构化

- **现象**：详情页“转换说明”在中文界面输出英文句子；约 50 处转换器直接拼接英文 `warnings` 字符串，界面与审计工具只能整句透传。
- **方案**：转换器改为产出稳定的 `{ code, params }` 说明，由共享格式化函数按代码查本地化资源生成文本，未登记代码回落英文模板；离线审计与语料检查按代码统计。迁移时同步更新调用方并移除字符串路径。
- **状态**：已完成。代码表与格式化函数位于 [conversion-notice.mjs](module/scripts/domain/conversion-notice.mjs)；降级原因 `degradationReasons` 仍为持久化代码列表，未被转换说明覆盖的原因按代码经同一格式化函数显示。快照构建期的源文件警告不属于转换说明，B10 起以独立代码表编码（见 B10）。

### B3 反馈横幅、按钮层级与主题色

- **现象**：导入成功后的状态横幅只有“刷新”按钮会清除，切换标签与后续操作后仍停留，并与同一条 toast 重复；`np-btn`、`np-btn-primary`、`np-btn-secondary`、`np-empty-state` 没有样式，主操作“导入法术”与“上一页”外观相同；状态色硬编码为暗色调色板（`#e06c75`、`#61afef` 等）。
- **方案**：成功反馈只走 Foundry toast；失败保留 `role="alert"` 横幅，提供关闭按钮，并在切换标签或下一次操作时清除。补齐按钮层级与空状态样式，状态色改用 Foundry V13 的 `--color-level-*` 主题变量，并在亮、暗主题下校对对比度。
- **状态**：已完成。浏览窗口经共享的 `BrowserFeedback` 汇报操作结果：成功与部分成功（如世界刷新有失败条目）走 toast，失败只进入一条横幅。横幅在点击关闭、切换标签页或合集类别，以及开始下一次操作（导入、快照构建 / 切换 / 归档 / 恢复、审计检查、世界刷新扫描 / 应用、复制审核报告、页眉刷新）时清除；选择条目、筛选与翻页不清除。后台重载只撤回自己先前报告的加载失败，操作失败保留到用户处理。颜色令牌集中在 [neptunium.css](module/styles/neptunium.css) 顶部，由 `--color-level-*`、`--color-text-primary`、`--color-warm-*` 混合得出：状态文字取等级色 45% 混入主题文字色，在羊皮纸与暗色窗口背景上均保持 4.5:1 以上对比度。

### B4 浏览器壳层去重

- **现象**：[browser-app.mjs](module/scripts/runtime/browser-app.mjs) 在构造、渲染与关闭三处分别定义 `_setTabFn` / `_focusEntryFn` 的同款回落逻辑，`focusEntry` 先写入待聚焦意图再调用同样写入的函数；`sharedEntityCtx` 的三个 setter 先定义后覆盖。导入控件借用 `fillSelect` 的“全部”选项再把值改成 `zh`。全局 `busy` 变化不会同步禁用其他标签页的导入按钮。
- **方案**：以单一导航方法记录或执行“标签 + 条目”意图，未渲染时挂起、渲染后应用；setter 一次定义。导入控件直接按选项表构建下拉框。`busy` 变化通过订阅同步所有导入按钮的禁用状态。
- **状态**：已完成。`setTab` / `focusEntry` 合并为 `navigate({ tab, key })`：窗口挂载时立即切换标签，快照加载完成后再聚焦条目；未渲染、已关闭或首次加载失败时意图保留到下一次渲染。条目键不存在时回落为激活该标签页。渲染期以一个挂载句柄提供导航、状态持久化与滚动恢复，关闭时移除。导入控件的名称与正文下拉框按固定选项表构建并拒绝表外值；忙碌状态由 `createBusyState` 提供，每个条目标签页的导入按钮经订阅同步禁用；B10 起快照卡片与世界刷新控件同样订阅（见 B10）。

### B5 详情状态与筛选描述表收敛到壳层

- **现象**：法术、怪物、综合条目三个标签页各自声明下拉框、`aria-label`、`fillSelect` 回填、`resetFilters` 与 `onchange`，其中规则代际、来源、资料库、配对四个维度完全相同；“无快照 / 索引加载 / 快照为空 / 预览加载 / 错误 / 未选择”的详情状态在三处重复，怪物页无快照时还给出与法术页不同的 CLI 命令提示。
- **方案**：壳层接收声明式筛选描述（键、控件类型、“全部”文案、选项生成、值解析），统一生成控件、无障碍标签、回填、重置与事件；四个通用维度作为共享描述导出。详情状态阶梯由壳层渲染，标签页只提供文档详情渲染；无快照时统一为 GM 跳转快照页、玩家显示说明。
- **状态**：已完成。筛选描述类型位于 `types/foundry-dnd5e.d.ts`（`FacetDescriptor`），共享维度由 `createCommonFacets` 导出；壳层持有筛选状态，持久化的 `filters` 形状不变，恢复时经描述的值解析拒绝非法值，快照载入条目后回落已不存在的选项。列表空状态与详情状态阶梯由壳层渲染，综合条目的索引载入失败不再显示为“类别为空”。B1 遗留的职业 / 子职业筛选选项与行元数据取 `class` / `subclass` 索引的中文名（仅英文名精确匹配，冲突或缺失时显示原值），进阶类型取 `CONFIG.DND5E.advancementTypes` 标题。

### B6 筛选栏与导入栏布局

- **现象**：960px 宽时筛选栏折成 3 行，640px 时 4 行，正文被挤出首屏；导入控件标签逐字换行（“名/称”“正/文”“导入目/标”）；没有“清除筛选”入口。
- **方案**：常显搜索、实体专属维度与排序，规则代际、来源、资料库、配对收进“更多筛选”折叠区，按钮显示已启用数量；新增“清除筛选”。导入控件标签不换行，导入栏吸附在详情区底部。基于 B5 的描述表实现。
- **状态**：已完成（夹具测试；窗口实测待隔离实例走查）。筛选描述以 `group: "more"` 标记折叠维度，四个通用维度默认折叠；折叠按钮以 `aria-expanded` 表达展开状态，计数只统计当前可见且已启用的折叠维度。“清除筛选”重置搜索与全部维度、保留排序，无可清除内容时禁用并把焦点交回搜索框。导入栏由 `renderDocument` 返回、壳层追加到详情末尾并以 `position: sticky` 吸附底部，标签文字独立成不换行的 `span`；列表栏宽随窗口在 220–310px 间收缩。折叠区展开状态自 B11 起随各标签页视图状态持久化。

### B7 搜索相关度与陈旧详情

- **现象**：搜索“火球”或 `fireball` 时，第三方“幻象火球术（KCC）”排第一，PHB'24“火球术”排在 7 条结果末位；法术与综合条目行不显示英文名，英文命中无从确认；筛选后原选中条目已不在列表，详情仍显示它。
- **方案**：有搜索词且排序为默认时按相关度排序：名称精确匹配 > 前缀 > 包含 > 其他字段，同级按官方资料库优先、世界 `dnd5e` 规则版本对应的代际优先，再按原排序。行标题由壳层统一为“中文名 · 英文名”。筛选后选中条目落选时自动选中首条结果，结果为空时显示未选择状态。
- **状态**：已完成（夹具测试；实机走查待隔离实例）。相关度排序器为 [index-sort.mjs](module/scripts/domain/index-sort.mjs) 的 `rankEntriesByRelevance`：中英文名各自比对，所有搜索词都落在同一名称内也算“包含”；同级按官方 > 本地自制 > 第三方，再按偏好代际。偏好代际由运行壳层读取 `dnd5e.rulesVersion`（`modern` → 2024，`legacy` → 2014）传入。显式排序方式（环阶、名称、来源等）是用户的明确选择，搜索时保持原排序；默认排序文案改为“快照原序（搜索时按相关度）”。列表行由壳层统一构建（标题、来源徽章、拖放载荷），标签页只提供元数据行与额外徽章。筛选变化或激活标签页时，选中条目落选会改选首条结果，结果为空则清空选中并丢弃仍在载入的预览。

### B8 键盘与读屏

- **现象**：标签按钮使用 `aria-selected` 却没有 `tablist` / `tab` 角色；列表不支持方向键，每页 50 个 Tab 停靠点；综合条目的类别下拉框缺少 `aria-label`；中文输入法组字期间按拼音中间态逐键筛选。
- **方案**：标签栏采用 `tablist` / `tab` / `tabpanel` 语义与方向键切换；列表采用单一 Tab 停靠点（roving tabindex），支持上下、Home / End、PageUp / PageDown 并跨页；搜索在 `isComposing` 期间暂缓，`compositionend` 后筛选。
- **状态**：已完成（夹具测试；读屏与实机键盘走查待隔离实例）。页眉标签栏为带 `aria-label` 的 `tablist`，标签以 `aria-controls` / `aria-labelledby` 与面板互联，左右键循环切换、Home / End 跳到首尾，焦点随之移动。列表为带 `aria-label` 的单选 `listbox`，行为 `option`（`aria-selected` 取代 `aria-pressed`，`aria-posinset` / `aria-setsize` 给出在全部筛选结果中的位置）；Tab 停靠点在本页的选中行，选中行不在本页时落在首行。上下键一次一行、PageUp / PageDown 一次 50 行（每页条数）、Home / End 到首尾，跨页时自动翻页并聚焦新行；修饰键组合与其他按键不处理，已处理的按键停止冒泡以免 Foundry 画布快捷键平移视图。点击与拖放不变。搜索框以 `compositionstart` / `compositionend` 与 `isComposing` 判断组字，组字结束后筛选一次，随后同文本的 `input` 不重复筛选。综合条目的类别筛选下拉框已在 B5 获得 `aria-label`，类别切换栏补充 `aria-label`。

### B9 标签命名与入口

- **现象**：“规则与职业”标签默认打开“物品装备”并包含 12 个类别；物品目录按钮标为“Neptunium 法术”，日志与随机表目录没有入口；审核模式与复制报告位于全局页眉，却只作用于法术页；页眉“刷新”与世界刷新同名易混；世界刷新面板埋在快照卡片之后。
- **方案**：标签改为覆盖全部类别的名称；物品目录按钮按条目类入口命名，日志与随机表目录增加直达对应类别的按钮；审核控件移入法术页工具栏（仅 GM）；页眉按钮改称“重新载入”，快照药丸可点击跳转快照页；世界刷新独立为 GM 标签页。
- **状态**：已完成（夹具测试；侧栏目录按钮与窗口布局待隔离实例走查）。标签改称“综合条目 / Other Entries”，内部标识仍为 `compendium`。侧栏目录入口按条目导入后的文档类定义于 [sidebar-button.mjs](module/scripts/runtime/sidebar-button.mjs)：物品目录“Neptunium 法术与物品”对应法术与 10 个 `Item` 类别，角色目录对应怪物，日志目录“Neptunium 动作与状态”对应动作与状态，随机表目录对应随机表；浏览器当前（或持久化状态中）停留的目标属于该目录时保持不动，否则打开该目录的首个目标。审核模式开关与复制报告归法术页所有，位于其筛选行，玩家不可见且不会恢复为审核模式。页眉为标签栏、可点击的快照药丸与“重新载入”。世界刷新成为第五个标签页 `worldRefresh`：仅 GM 且存在刷新服务时可见，玩家的导航请求与持久化状态中的该标签均回落法术页，方向键跳过不可用标签；持久化状态形状不变，`version` 保持 1。

### B10 快照卡片可读性与异常提示

- **现象**：快照卡片显示原始 ISO 时间戳；`snap-2026-11-30` 的法术统计为“双语 0 · 仅英文 0 · 仅中文 4021”，界面没有任何提示。推断该快照构建时缺少英文结构源。
- **方案**：时间按界面语言本地化显示，原始 ISO 放入悬停提示。纯领域函数按清单统计判定快照健康度（某实体有条目但双语与仅英文均为 0 → 缺少英文结构源；仅英文与仅中文均非 0 而双语为 0 → 配对失败），卡片显示警示药丸与说明。
- **状态**：已完成（夹具测试；卡片布局待隔离实例走查）。判定函数为 [snapshot-health.mjs](module/scripts/domain/snapshot-health.mjs) 的 `assessSnapshotHealth`：逐实体检查清单统计，每条失败规则产出一条结果并列出受影响实体（按快照实体顺序）；没有逐实体统计的旧快照按总计视为法术。卡片对每条结果显示警示药丸与说明，说明中注明仅中文离线模式下“缺少英文结构源”属预期。全为仅英文的实体不在两条规则之内，不提示。创建时间以 `<time>` 显示为界面语言的中等日期与短时间（`cn` 映射为 `zh-CN`），`datetime` 与悬停提示保留原始 ISO；哈希行不再重复时间。同批完成两项遗留：
  - 快照卡片按钮、构建器控件与世界刷新控件改由 `createBusyControls`（[runtime-utils.mjs](module/scripts/runtime/runtime-utils.mjs)）绑定共享忙碌状态，任一标签页开始操作即同步禁用，不再依赖重绘；导入按钮槽位并入同一机制。审计载入期间“查看审计”按钮保持禁用。
  - 构建器卡片中的数据源警告原为英文句子，现由加载器产出 `{ code, params: { path, error } }`（[source-warning.mjs](module/scripts/domain/builder/source-warning.mjs)），按 `NEPTUNIUM.SourceWarning.<code>` 本地化，与转换说明共用 `formatCodedNotice`；`error` 为解析器或配方校验器原文，保持未翻译。

### B11 分页跳转

- **现象**：法术 90 页、怪物 225 页、物品 361 页，只能逐页前后翻。
- **方案**：页码改为可输入的跳页控件，保持每页 50 条；B7 改善搜索后，跳页覆盖剩余的顺序浏览需求。
- **状态**：已完成（夹具测试；输入法与读屏走查待隔离实例）。分页器为 [page-navigator.mjs](module/scripts/runtime/page-navigator.mjs)，三个条目标签页与审计表共用：“上一页 / 页码框 / 共 N 页 / 下一页”。页码框为 `spinbutton`（带 `aria-valuenow` / `aria-valuemax` 与含总页数的标签），回车或失焦跳页，上下键加减一页，Esc 撤回未提交的输入；输入经 `parsePageJump` 解析，接受全角数字与正负号，越界夹到首末页，小数、文字与空值保留当前页；输入法组字中的回车不提交。跳页与翻页一样只换页、不改选中，Tab 停靠点按 B8 规则落在本页选中行或首行；列表 PageUp / PageDown 跨页时页码框同步。页码随视图状态持久化；只有一页时页码框与两个按钮禁用。B6 遗留的“更多筛选”展开状态并入各标签页视图状态（`moreFiltersOpen`），持久化状态为增量字段，`version` 保持 1，缺失或非布尔值按关闭处理。

### B12 拖放拦截与 libWrapper 共存

- **现象**：每次 GM 载入都弹出 libWrapper 冲突警告，称 Neptunium 与 Moulinette 修改了同一函数。实机确认 `CONFIG.Item.documentClass.fromDropData` 为共享拦截器直接赋值的 `bifrostFromDropData`，其上另有 libWrapper 包装。
- **方案**：在 [Bifrost](../bifrost/README.md) 的 `src/drop-interceptor.mjs` 中，世界启用 libWrapper 时改以 libWrapper 注册包装并保留幂等与多提供方链式透传，未启用时沿用直接赋值；同步到 Neptunium 与 Cold Fish 的共享副本。
- **状态**：已完成。世界启用 libWrapper 时按各提供方 `packageId` 注册 `MIXED` 包装，未启用时回落直接赋值。

### B13 实机验收余项

B1–B12 完成后在隔离实例（`arenae`、GM 与玩家、`cn` 与 `en`、亮暗主题）逐项实机验收，主要结论均通过；验收中观察到的余项及其处理如下：

| 现象 | 方案 |
| --- | --- |
| 怪物“施法”列表显示英文法术名与英文频次（`At Will`、`1/day`、`Level 3`） | 领域层以结构化频次（`atWill` / `ritual` / `uses` / `cantrip` / `level`）替代英文标签；浏览器按快照法术索引配对名称，以“中文名 · 英文名”显示并本地化频次 |
| 导入器错误以英文原文进入错误横幅 | 导入器沿用运行壳层惯例抛出本地化的 `NEPTUNIUM.Error.*` 消息；导入与预览失败另加本地化前缀 |
| 法术学派筛选显示原始代码（含 `P` 灵能） | 学派标签改读 `CONFIG.DND5E.spellSchools`，`dnd5e` 未登记的灵能学派使用 Neptunium 译名 |
| 详情预览直接显示 `[[/r 8d6]]` 等内联语法 | 壳层经 `TextEditor.enrichHTML` 渲染转换 HTML，按预览缓存；导入的文档保留原文 |
| 列表行上的左右方向键传递给 Foundry 快捷键 | 列表截停左右键与空格，避免平移画布或暂停游戏；Escape 仍交给 Foundry |
| 亮色主题下快照警示文字对比度约 4.3:1 | 亮色主题把错误、警示、成功、提示四类状态文字的色彩混合比降到 30%，在较深的羊皮纸底色上仍不低于 5:1 |
| 没有导入目标的玩家看到空下拉框与禁用按钮 | 导入栏按文档类说明缺少的创建权限，不再显示目标列表与导入按钮 |
| 英文计数文案不区分单复数（`1 activities`） | 共享上下文提供按 CLDR 复数类别取词的 `tp`；中文只需 `.other`，检查脚本据此比较键集 |

- **状态**：已完成。实机复验（GM 与玩家、`cn` 与 `en`、亮暗主题）逐项确认上述结果；亮色对比度按实测文字颜色与估算的羊皮纸底色计算。

### B14 自制法术学派名称

- **现象**：法术学派筛选中仍有约 20 个自制学派代码直接显示（如 Psions Primer 的 `TP`、`PM`，FoxfireVamp 的 `BLO`、`OBL`，HelianasGuidetoMonsterHunting 的 `BM`）。这些学派的名称由各自 brew 文件的 `_meta.spellSchools` 声明，快照构建只收集 `_meta.sources`，浏览器无从得知名称。
- **方案**：构建器在收集来源元数据的同时收集 `_meta.spellSchools`（代码、全称、简称，中英文各取其源），写入快照索引并纳入快照契约；浏览器学派标签依次采用 `dnd5e` 学派、Neptunium 译名与快照声明的自制学派名称，最后回落代码。既有快照需重建后生效。
- **状态**：已完成。来源目录条目以 `spellSchools` 保存所在扩充文件声明的学派；同一代码在不同扩充中含义不同时（如两部扩充的 `BM`），列表行与详情按法术自身来源取名，筛选选项取索引中首个使用该代码的来源。既有快照重建后生效。

---

## 五、验收门槛

每个阶段合入主干前均须满足以下检查与基线指标：

- `pnpm test` 全部通过（阶段 2 起强制校验所有内置配方 100% JSON 往返无损、双语 `{ en, zh }` 完备且编译产物通过静态规则校验；阶段 3 起补充外部接管全量刷新保护与 Medkit 桥接对称性回归）。
- `pnpm run check`（manifest、i18n 键一致性、`node --check` 与根 / `tsconfig.domain.json` / `tsconfig.tools.json` 三份 `tsc --noEmit`）零错误。
- `pnpm run check:terminology` 零报错。
- 全量离线语料扫描 `tools/lint-corpus.mjs` 保持 **0 error**。
- 全量离线法术语义审计 `tools/audit-spells.mjs` 保持 **0 error**，且分诊统计准确区分 `"recipe"` 来源与官方免费 SRD 覆盖状态。
- 若阶段变更调整了管线阶段、模块边界、裁决顺序、运行开关或生态协同路径，已同步更新 [IMPLEMENTATION.md](IMPLEMENTATION.md) 中的架构图、映射表与源码链接。
