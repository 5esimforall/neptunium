# Neptunium 开发路线图（规则自动化精确度治理）

Neptunium 已具备完整的基础内容平台能力（离线双语快照、全局检索、19 类实体转换、官方 SRD 同代际复用、Babele 补缺包、世界可控刷新与独立审计工具链）。当前路线聚焦规则自动化精确度治理，彻底摆脱脆弱文本启发式与不可信的上游 Plutonium 法术 `sideData`，将产品演进至以“免费 SRD 直接复用 + 保守直白推导 + 跨实体纯数据配方与模板编译器”为核心的可扩展自动化体系。产品长期愿景见 [DESIGN.md](DESIGN.md)，跨模组契约见 [ECOSYSTEM_CONTRACT.md](ECOSYSTEM_CONTRACT.md)。

---

## 一、路线动机与治理原则

离线全量审计显示，规则自动化的核心误差主要来自两类旧路径：一是对复合效果、多选一分支与跨回合节奏强行拼装的自然语言正则；二是上游 Plutonium 法术 `sideData` 自身缺失主活动、遗漏次级 `spellSlot: false`、夹带外部标志与伪 UUID，且其中约 80% 的官方条目已由免费 SRD 完整覆盖。

因此，本路线确立三项治理边界：

1. **免费 SRD 与已安装官方合集优先**：运行期默认复用同代际官方合集产物，避免用手工或启发式结构重造权威轮子，仅在显式标记 `overrideSrd: true` 的勘误或用户配方下阻断覆写。
2. **直白推导保守留白**：文本推导与通用映射只负责单段、无歧义的攻击、豁免、伤害、治疗与静态单段增益；遇互斥分支或多阶段节奏即停止猜测、保留基础可用结构。
3. **声明式模板 + 纯数据配方**：跨实体复杂机制、勘误与用户扩展统一采用纯 JSON 可序列化配方与两层规则模板表达，同时提供免重建快照的本地包、`ours/recipes(.json)`、内联字段、模块 API 与世界级自定义设置。

---

## 二、阶段规划

| 阶段 | 状态 | 核心交付与清理边界 |
| --- | --- | --- |
| **阶段 1：共性修复与审计基线** | **已完成**（`6f19315`、`35ad881`） | 修复无伤害 `onSave` 误标减半、侧载无类型全量回落、次级活动误扣法术位、`@mod` 漏提、条件自伤误抽与专注维持豁免误并等问题；升级离线语义审计（7 项高精度检查与模板候选分诊队列）；更新 [DESIGN.md](DESIGN.md) 并确立规则自动化治理新路线。 |
| **阶段 2：跨实体模板编译器与纯数据配方登记表** | **已完成**（`9c60c79`） | 建立 `types/recipes.d.ts`、`validator.mjs`、`compiler.mjs`、`registry.mjs` 与共享语义原语；实现 `composite` / `patch` 双引擎及 6 类法术原型（`exclusive-modes`、`zone-hazard`、`phased-state`、`mark-rider`、`smite`、`enchant-item`）+ 2 类跨实体模板（`resource-pool`、`ability-cap-asi`）；彻底移除 `curated-side-data.mjs`（迁移全部 17 条核心条目）、单法术/多分支 buff 正则、`ongoingRepeat` 克隆及注水层英文活动名/图标 `spellSlot` 猜测；法术默认跳过上游 Plutonium `record.sideData` 机制（保留安全 `img`、`ours` 本地侧载与内联覆写）；接入 `ours/recipes(.json)`、内联 `neptuniumRecipe`、公开 API（`registerRecipes` 等）与世界自定义 JSON（默认最高优先级与 `overrideSrd: true`，免重建快照配合世界可控刷新）；`flags.neptunium.automationSource` 新增 `"recipe"`（附 `recipeId`/`recipeOrigin`），审计分诊按免费 SRD 覆盖率分流。 |
| **阶段 3：非 SRD 核心法术配方库与金标准回归** | **规划中** | 依据审计报告的 `officialNonSrd` 分诊队列，按书目与原型模板批量补充 `XGE`、`TCE`、`FTD`、`FRHoF` 与非 SRD `PHB`/`XPHB` 高频复杂法术纯数据配方；建立分层金标准对照测试集，并与同代际官方参考包执行批量字段差分回归。 |
| **阶段 4：扩展语料分诊与实机联调** | **规划中** | 按需分诊并清理第三方与本地 `ours` 语料残留缺陷；在 Foundry V13 隔离实例中与 Midi-QOL、DAE、CPR 完成多阶段状态机边界实机联调；结合实际使用反馈评估是否在浏览器窗口内补充图形化配方编辑器。 |

---

## 三、验收门槛

每个阶段合入主干前均须满足以下检查与基线指标：

- `pnpm test` 全部通过（阶段 2 起强制校验所有内置配方 100% JSON 往返无损、双语 `{ en, zh }` 完备且编译产物通过静态规则校验）。
- `pnpm run check`（manifest、i18n 键一致性、`node --check` 与根 / `tsconfig.domain.json` / `tsconfig.tools.json` 三份 `tsc --noEmit`）零错误。
- `pnpm run check:terminology` 零报错。
- 全量离线语料扫描 `tools/lint-corpus.mjs` 保持 **0 error**。
- 全量离线法术语义审计 `tools/audit-spells.mjs` 保持 **0 error**，且分诊统计准确区分 `"recipe"` 来源与官方免费 SRD 覆盖状态。
