# ASA 总体设计纲要

> 最后更新：2026-06-13 · 待最终确认

---

## 一、ASA 是什么

**ASA = Asset → Skill → Analyzer**

从 SKILL.md 文件中提取商业价值，将每个技能转化为一个"行业专家视角"，用于扫描外部内容、发现商业机会。

---

## 二、已完成的全部设计决策（20 个问题）

### 第一轮：MVP 设计（Q1-Q5）

| # | 问题 | 决策 |
|---|------|------|
| Q1 | 输出格式 | 排行榜总览表 + 78 份独立分析文件，双层结构 |
| Q2 | 批处理策略 | 12 个一批，6-7 批跑完，成本约 ¥0.25 |
| Q3 | LLM 能否判断"谁会付钱" | 能——不是预测市场，是模式匹配现实产品 |
| Q4 | LLM 打分可信度 | 信排序不信绝对值，手动复核 Top 10 |
| Q5 | MVP 是否含竞品分析 | 不做。竞品分析是拿到 Top 10 后手动做的事 |

### 第二轮：生态集成（Q6-Q10）

| # | 问题 | 决策 |
|---|------|------|
| Q6 | 从分析到行动的缺口 | 每份报告追加「⚡ 72 小时启动项」（今天/明天/后天） |
| Q7 | 与 AXA 的关系 | AXA 的 STEP 9 永久组件，自动触发 |
| Q8 | 是否读 Python 代码 | MVP 只读 SKILL.md，Phase 2 对 Top 10 做代码审计 |
| Q9 | 自动发现 Skill 集群 | 加一次 LLM 调用做集群发现，输出到排行榜底部 |
| Q10 | 反向生成新 Skill | 分析数据积累后，识别空白领域，反向生成 |

### 第三轮：战略纵深（Q11-Q15）

| # | 问题 | 决策 |
|---|------|------|
| Q11 | Skill 会过期吗 | 标「过期触发器」——什么变了这个 skill 就没用了 |
| Q12 | Skill 之间的关系 | 生成三层网络图，Obsidian Graph View 渲染 |
| Q13 | 哪个 Skill 被低估 | `lab-unit-harmonization`（监管咽喉，价值×10） |
| Q14 | 怎么选唯一一个 | 三层过滤：可行性→反馈速度→讨厌测试。让市场替你选 |
| Q15 | 引擎本身能否卖 | 不卖引擎。引擎是护城河，卖引擎帮你做出的东西 |

### 第四轮：进化系统（Q1-Q5，第二轮设计）

| # | 问题 | 决策 |
|---|------|------|
| Q1 | --trigger 流水线 | 5 步：获取→关键词→LLM精选→并行评估→共识报告 |
| Q2 | 进化改什么 | 只更新商业维度（dim5/dim6），技术维度不动 |
| Q3 | 回滚机制 | 版本不覆盖，v1.0 永存，符号链接指向最新版 |
| Q4 | 通用进化引擎 | 3 文件接入：journal.jsonl + config.json + summary.md |
| Q5 | ASA 和 ABA 关系 | 不合并。ABA 哨兵（每天），ASA 特种部队（按需） |

---

## 三、ASA 命令行体系

```
asa.js                        # 分析 input/ 中所有 SKILL.md
asa.js --dry-run              # 预览，不调用 LLM
asa.js --skill <name>         # 单独分析一个 skill
asa.js --trigger <target>     # 🎯 三轮狙击扫描
asa.js --trigger <url>        #   支持 URL
asa.js --trigger <file>       #   支持文件路径
asa.js --trigger "text..."    #   支持直接输入文本
asa.js --evolve <skill>       # 🆕 3次扫描后进化（待实现）
asa.js --refresh-stars        # 手动刷新文件名星级
asa.js --set-key sk-...       # 保存 API Key
```

---

## 四、--trigger 三轮狙击流水线

```
ROUND 1：初筛（零成本，代码层）
  78 个 skill × 关键词匹配 dim1.domain + dim5.pain_type
  → 命中 5-30 个候选
  每个命中 skill +1 "参战记录"

ROUND 2：精选（低成本，LLM）
  N 个候选 × one_liner + 原文摘要
  → LLM 选出 Top 8
  每个入选 skill +1 "命中记录"

ROUND 3：击发（并行，LLM × 8）
  8 个视角并行评估原文
  每个视角输出：机会 + 紧迫度(1-5) + 行动 + 风险
  紧迫度 ≥ 3 → +1 "击杀记录"

输出：
  output/triggers/trigger-YYYY-MM-DD-HHmm.md  ← 完整报告
  output/hit-stats.json                       ← 自动更新
  文件名星级自动刷新                           ← ⭐系统
```

**成本**：约 ¥0.034/次扫描（Round2 ¥0.005 + Round3 8×¥0.003 + 共识 ¥0.005）

---

## 五、狙击手星级系统

| 命中率 | 星级 | 文件名示例 |
|--------|------|-----------|
| > 50% | ⭐⭐⭐ | `03⭐⭐⭐__lab-unit-harmonization-分析.md` |
| 20-50% | ⭐⭐ | `04⭐⭐__suricata-http-exfil-分析.md` |
| < 20% | ⭐ | `06⭐__pymoo-nsga2-分析.md` |
| 未参战 | 无 | `08__new-skill-分析.md` |

**权重效应**：命中率 > 50% → Round 2 优先入选（高权重狙击手）
**自然淘汰**：连续 10 次参战 0 命中 → 标记休眠，但永不删除

---

## 六、进化系统（待实现）

| 触发条件 | 动作 |
|---------|------|
| ≥ 3 次扫描 | `--evolve <skill>` 自动触发 |
| 进化范围 | 只更新 dim5（商业价值）+ dim6（评分），技术维度不动 |
| 版本策略 | v1.0 永存，生成 v1.1，符号链接指向最新版 |
| 回滚 | `--evolve --rollback <skill>` 指回上一版本 |

---

## 七、文件命名规范（完整版）

```
{倒序分}{⭐评级}{G}{A}__{日期}__{skill名}-分析.md
   │      │     │  │
   │      │     │  └─ A: 用户已手动解构（手动加）
   │      │     └──── G: 有 GitHub 仓库（自动加）
   │      └────────── ⭐: 命中率评级（自动刷新）
   └──────────────── 倒序分: 15-总分（自动计算）
```

---

## 八、增长飞轮

```
AXA (每天扫 arXiv)
  → 发现 A6 Codebase 论文
    → GitHub clone → 提取 SKILL.md
      → 扔进 ASA input/
        → asa.js 自动生成 6维分析
          → 技能库 +N/天
            → 视角密度 ↑
              → --trigger 精度 ↑
                → 发现更多商业机会
                  → 命中率数据反哺星级
                    → 狙击手权重自优化
```

| 天数 | 技能库 | 扫描精度 | 单次有效视角 |
|------|--------|---------|------------|
| Day 1 | 78 | 5-8 个 | 粗 |
| Day 10 | 178 | 10-15 个 | 中 |
| Day 30 | 378 | 15-25 个 | 细 |
| Day 100 | 1078 | 25-40 个 | 密 |

---

## 九、产出清单

| 产出 | 位置 | 状态 |
|------|------|------|
| ASA 引擎 | `D:\Brain\ASA\asa.js` | ✅ |
| 分析 Prompt | `D:\Brain\ASA\prompts\skill-analyzer.md` | ✅ |
| 78 份技能分析 | `D:\Brain\ASA\output/*.md` | ✅ |
| 排行榜 | `D:\Brain\ASA\output/README.md` | ✅ |
| 狙击手战绩 | `D:\Brain\ASA\output/hit-stats.json` | 🆕 就位 |
| 扫描报告 | `D:\Brain\ASA\output/triggers/` | 🆕 就位 |
| 星级文件命名 | `D:\Brain\ASA\output/*⭐*.md` | 🆕 自动 |
| 15 问框架 | `D:\Brain\SOP\APPENDIX-H-skill-to-business.md` | ✅ |
| ASA 设计纲要 | `D:\Brain\ASA\ASA-MASTER-PLAN.md` | ✅ 本文 |

---

## 十、待做清单

| 优先级 | 功能 | 说明 |
|--------|------|------|
| P0 | `--trigger` 实弹测试 | 对一个真实 URL 跑一次完整三轮 |
| P0 | `--evolve` 实现 | 3次扫描后自动进化商业维度 |
| P1 | AXA-ASA 自动管道 | AXA 发现 A6 → 自动 git clone → ASA 分析 |
| P1 | Skill 集群发现 | 一次 LLM 调用输出组合建议 |
| P2 | 通用进化引擎 | journal.jsonl 推广到 AXA/AGA/ANA/ATA |
| P2 | 反向生成 | 识别空白领域，生成新 skill |
| P3 | Graph View 血缘图 | Obsidian 双链渲染 skill 关系网 |

---

*ASA Master Plan v1.0 · 20 个设计决策 · 待最终确认*
