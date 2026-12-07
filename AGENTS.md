# AGENTS

本文件指导自动化助手在 `neptunium` 项目中工作。开始任务前，先阅读工作区公共规则 [../../AGENTS.md](../../AGENTS.md)，再阅读本文件。

## 项目入口

- [DESIGN.md](DESIGN.md)：产品愿景、设计边界与成功标准。
- [IMPLEMENTATION.md](IMPLEMENTATION.md)：三层实现结构、端到端管线架构图与核心模块映射。
- [ROADMAP.md](ROADMAP.md)：规则自动化精确度治理路线、浏览器体验打磨、阶段规划与验收门槛。
- [ECOSYSTEM_CONTRACT.md](ECOSYSTEM_CONTRACT.md)：跨模组只读协作契约、`flags.neptunium` 身份与写保护约定。
- [README.md](README.md)：目录布局、开发验证命令与快照存放约定。
- `module/`：Foundry V13 可安装源码（原生 ESM，零构建）；`tools/`：快照构建与打包工具；`types/`：静态检查声明；`tests/`：测试套件。

## 语言与术语

区分条目英文原名、显示名称、5etools 出版来源代号（`source`）、规则代际（`2014` / `2024` / `unknown`）、配对状态（`bilingual` / `en-only` / `zh-only`）以及快照身份（`snapshotId` / `contentHash`）。

## 工作原则

- 严格保持“离线快照 CLI / 纯领域规范语料投影与转换逻辑 / Foundry 运行壳层”三层分离；纯领域模块（`module/scripts/domain/` 等）不导入 Node 内置模块或访问 Foundry 全局状态。
- 直接消费 `5etools-uni`（`local-5etools`）统一规范语料的 `UniRecord`（共享 `stats` + `{ en, zh }` Rich-Text AST）并投影为不可变 Snapshot v2（`schemaVersion: 2`）。双语条目的规范结构化字段决定规则数值与原生 `dnd5e` 结构，中文数据负责展示名称与说明文本；无英文上游的 `zh-only` 条目依据自身结构字段与保守规则语义直接转换，不因缺少英文而一刀切降级。不凭译名相似度猜测对应，不写入仅 Neptunium 可解析的私有假 UUID，不修改 Foundry 服务端程序。
- 本地快照保持不可变，生命周期由用户显式触发；不得静默覆写既有快照或删除当前激活中的快照。
- 实现变更若调整管线阶段、模块分工、裁决优先级、运行设置、Hook 或外部生态协同路径，须在同一变更中同步更新 [IMPLEMENTATION.md](IMPLEMENTATION.md)（含架构图、映射表与源码链接），保持与当前代码一致。

## 验证

- 变更后运行 `pnpm test` 与 `pnpm run check`（含 `node tools/check.mjs` 与 `tsc --noEmit`）。
- 界面或 Foundry 实机交互变更通过工作区隔离调试入口 `node ../../tools/fvtt-dev.mjs --world <world> --link neptunium` 在真实 Foundry V13 页面验证，并明确区分夹具测试与实机观察。
