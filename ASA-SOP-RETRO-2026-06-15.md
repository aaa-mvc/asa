# ASA 全面回顾：SOP 对齐 + 一键触发 + 调试全记录

> **日期**：2026-06-15
> **触发**："回顾一下，这个项目今天好像没运行"
> **最终产出**：SOP P0-P2 全对齐 + 桌面一键触发脚本 + 3 个 bug 修复

---

## TL;DR

5 条硬经验：① PS 5.1 必须 UTF-8 BOM；② `Start-Process` 传参用 `&` 包裹不用数组；③ `Test-Path "env:"` 不检查值，用 `GetEnvironmentVariable()`；④ 零匹配不静默，必须生成报告；⑤ SOP checklist 在成熟项目中仍然有用——1027 行代码对账后发现 5 处 P0 质量债。

每条经验的真正价值不在"怎么修"，在"**为什么今天才发现**"——因为 PS 版本差异（开发者 7.x vs 用户 5.1）、因为首次遇到长文本输入、因为之前触发文本都足够长（>100 字符）。

**下次回顾**：2026-07-15 · **快速查找**：BOM → §四 · 传参 → §四 · 零匹配 → §四 · SOP 对齐 → §三

---

## 一、起点：ASA 今天没运行

用户发现 ASA 项目在 2026-06-15 没有产出。诊断结果：

| 系统 | 今日运行 | 原因 |
|------|---------|------|
| AXA | ✅ | 每日自动（arXiv → Asset Discovery）|
| ABA | ✅ | 每日自动（Builder Digest）|
| ASA | ❌ | **设计如此**——ASA 是按需触发，不是每日哨兵 |

上次触发：2026-06-13，针对 DaX 病理学论文，产出 `trigger-2026-06-13-0948.md`。

---

## 二、一键触发：10 项决策

用户提出 ASA 的 `--trigger` 使用门槛太高，要求像 AYA（一键视频下载）一样做桌面一键触发。

### 10 项决策全览

| # | 决策点 | 结论 | 依据 |
|---|--------|------|------|
| Q1 | 默认输入 | 剪贴板优先，空 → ABA Digest | AYA 验证模式；ASA 是特种部队非哨兵 |
| Q2 | 触发前确认 | 不确认，直接跑 | 单次 ¥0.03，打断心流代价更高 |
| Q3 | 报告打开方式 | VS Code（`config.json` 可配 Obsidian/Typora/浏览器）| 跑 ASA 是为了看结果 |
| Q4 | 桌面入口 | BAT 启动器 + 桌面快捷方式 | 绕过 PS ExecutionPolicy |
| Q5 | 失败处理 | 只诊断不自动修 | Key/网络/目标空都不适合自动修 |
| Q6 | 终端行为 | 跑完停留，可配置 | 终端输出有价值 |
| Q7 | 并发检测 | 进程检测 + 静默放行 | 避免 API 并发拒绝，非关键功能 |
| Q8 | 图标 | 复用 logo.ico，随时可换 | 零成本方案 |
| Q9 | 配置策略 | 复用 ASA `config.json` + `trigger_prefs` | 不新建文件 |
| Q10 | 无目标 fallback | 剪贴板 → 手动输入 → ABA → AXA → 报错 | 保证"什么都不想也能出结果"|

### 交付文件

| 文件 | 位置 | 说明 |
|------|------|------|
| `asa-trigger.ps1` | `D:\Brain\_scripts\` | 核心 PowerShell 脚本 |
| `ASA-触发.bat` | `D:\Brain\_scripts\` | BAT 启动器 |
| `ASA 触发.lnk` | 桌面 | 快捷方式 |
| `ASA-一键触发-立项文档.md` | `D:\Brain\_scripts\` | 完整立项文档（10 决策）|

---

## 三、SOP 对齐：F.1-F.7 + D.5

用户口令"开始新项目：[ASA]"触发 SOP 流程。对 `APPENDIX-F-checklist` 逐项对账。

### 对账结果

| 优先级 | SOP 项 | 状态 | 修复 |
|--------|--------|------|------|
| **P0** | F.2.6 时区 locale-aware | 5 处 `toISOString()`（UTC）泄漏 | → `timestampLocal()` |
| **P0** | F.4.1 多 LLM 提供商 | 仅 DeepSeek，无备选 | → 新增 Anthropic/OpenAI 提供商 |
| **P1** | F.7.1 根 README.md | 不存在 | → 含快速开始/命令/配置/输出结构/致谢 |
| **P1** | F.7.2 .gitignore | 不存在 | → node_modules/config/IDE/临时文件 |
| **P1** | F.6.1 署名强制追加 | `generateAnalysisMD` 有 footer 但 trigger report 缺 | → 两份输出均补 ATTRIBUTION + 免责声明 |
| **P2** | F.1 立项检查 | 未文档化 | → 录入 APPENDIX-D §D.5.2 |
| **P2** | D 设计决策 | 20 个决策散落在 MASTER PLAN | → 录入 APPENDIX-D §D.5（完整 20 问）|

### 新增能力

```bash
# 多 LLM 提供商切换
node asa.js --provider anthropic
node asa.js --provider openai
node asa.js --set-key sk-ant-...      # Key 自动存入对应 provider 字段
$env:ANTHROPIC_API_KEY="sk-ant-..."   # 环境变量优先级更高
```

---

## 四、调试：三次闪退 + 三个 bug

用户双击桌面快捷方式后终端"闪了一下就没了"。逐层诊断：

### Bug 1：传参拆分（参数含空格被拆）

**现象**：剪贴板文本"YC 认为 AI 创业……"含空格，`Start-Process -ArgumentList @(array)` 把空格当参数分隔符。

**修复**：改用 `& node $ASA_JS --trigger "$target"`，双引号包裹保证整段作为单参数。

### Bug 2：UTF-8 无 BOM 导致 PS 5.1 语法错误

**现象**：PS 脚本写入时是 UTF-8 无 BOM，PowerShell 5.1 按系统 codepage（GBK）解析，中文字符变成乱码，脚本入口就炸了。日志文件完全没写。

**修复**：`Set-Content -Encoding UTF8`（PS 5.1 的 `-Encoding UTF8` 自动加 BOM）。

### Bug 3：26 字符太短，关键词零匹配

**现象**：用户复制的"YC 的观点"仅 26 字符，asa.js 的关键词提取 + 匹配全部落空，`round1Candidates.length === 0`，静默返回（exit 0），不生成任何报告。

**修复**：
- asa.js：空匹配也生成说明报告（标注匹配关键词 + 建议换文本）
- PS 脚本：检测到无新报告时给出明确提示

### 附赠修复

| 问题 | 修复 |
|------|------|
| `config.json` 不存在，Key 依赖环境变量 | PS 脚本新增 `Ensure-APIKey`：没 Key 就弹窗让粘贴并自动保存 |
| `Test-Path "env:..."` 空字符串也算"存在" | 改为 `[System.Environment]::GetEnvironmentVariable()` 判断值非空 |
| 并发检测 `Get-Process` 在 PS 5.1 无 `CommandLine` 属性 | 改为 `Get-CimInstance Win32_Process` + 完全静默失败 |

---

## 五、最终状态

### ASA 引擎 (`asa.js`)

| 能力 | 状态 |
|------|------|
| 全量分析 78 个 skill → 排行榜 + 独立分析 | ✅ |
| `--trigger` 3 轮狙击扫描 | ✅ |
| `--dry-run` 预览模式 | ✅ |
| 多 LLM 提供商（DeepSeek/OpenAI/Anthropic）| ✅ 新增 |
| UTC 时区 → locale-aware | ✅ 已修 |
| 署名/免责声明代码强制追加 | ✅ 已补 |
| 空匹配生成说明报告 | ✅ 已修 |

### 一键触发脚本 (`asa-trigger.ps1`)

| 能力 | 状态 |
|------|------|
| 剪贴板 → 自动触发 | ✅ |
| 无 Key → 弹窗粘贴并保存 | ✅ |
| 空剪贴板 → 弹窗输入 / ABA Digest fallback | ✅ |
| 多 provider Key 检测 | ✅ |
| PS 5.1 兼容（UTF-8 BOM）| ✅ 已修 |
| 并发检测（静默失败）| ✅ |
| 报告自动打开（可配查看器）| ✅ |
| Toast 通知 | ✅ |
| 终端停留（可配）| ✅ |
| 调试日志（`D:\Brain\_scripts\asa-trigger.log`）| ✅ |

### SOP 文档

| 文档 | 状态 |
|------|------|
| `README.md`（根）| ✅ 新增 |
| `.gitignore` | ✅ 新增 |
| `APPENDIX-D` §D.5（ASA 20 决策）| ✅ 新增 |
| `ASA-一键触发-立项文档.md` | ✅ 新增 |
| `ASA-SOP-RETRO-2026-06-15.md` | ✅ 本文 |

---

## 六、经验教训

1. **PS 5.1 的 UTF-8 BOM 是隐式契约**——Write 工具写入的是 UTF-8 无 BOM，PS 5.1 按系统 codepage 解析。每次编辑 PS1 文件后必须 `Set-Content -Encoding UTF8` 重写。
   > **为什么今天才发现**：开发者使用 PS 7.x（无 BOM 问题），用户机器是 PS 5.1。版本差异直到"双击桌面快捷方式"那一刻才暴露。

2. **`Start-Process -ArgumentList` 数组传参有坑**——数组元素含空格时不会自动加引号。`&` 调用运算符 + 双引号包裹是正确做法。
   > **为什么今天才发现**：之前所有触发文本都是短字符串（无空格），今天第一次复制了含空格的长文本"YC 认为 AI 创业……"。

3. **`Test-Path "env:VAR"` 不检查值**——空字符串的环境变量也算"存在"。必须用 `GetEnvironmentVariable()` 判断值非空。
   > **为什么今天才发现**：开发环境始终设置了环境变量，空字符串场景从未出现。用户机器上 Key 依赖 config.json 而非环境变量，暴露了这个检查漏洞。

4. **零匹配不应静默**——exit 0 + 无输出 = 用户以为没跑。即使空匹配也要生成报告，让用户知道"跑了但没命中"。
   > **为什么今天才发现**：之前所有触发文本都足够长（>100 字符），关键词提取 + 匹配正常。今天 26 字符"YC 的观点"是首次极短输入，`round1Candidates.length === 0` 首次触发。

5. **SOP checklist 在成熟项目中仍然有用**——ASA 已有 1027 行代码和完整 pipeline，但逐项对账后发现了 5 处 UTC 泄漏、单 provider 风险、无 README、无 .gitignore。这些不是新功能，是已有代码的质量债。
   > **为什么今天才发现**：SOP checklist 不是日常流程的一部分——它是被"开始新项目：[ASA]"口令偶然触发的。如果三个月后没有人再说这个口令，类似的质量债会再次累积。

---

---

## 七、下次回顾

- **日期**：2026-07-15
- **检查项**：
  - [ ] 一键触发使用次数？（验证 P2：摩擦 = 存在意义）
  - [ ] 以上 5 条经验是否再犯？（内化验证）
  - [ ] "按需触发 = 设计如此"仍然成立？（架构验证）
  - [ ] PS 脚本是否增加了语法检查？（流程改进验证）
  - [ ] 是否有新的"为什么今天才发现"的 bug？（流程健康度）

---

*ASA Retrospective v1.1 · 2026-06-15 · 4 轮调试 · 3 个 bug · SOP P0-P2 全对齐 · SOP 8 轮精炼完成*
