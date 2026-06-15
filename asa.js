#!/usr/bin/env node
// asa.js — ASA Skill → Business Engine v1.0
// SKILL.md → 6-dimension business analysis → ranked leaderboard
// Zero npm dependencies. Requires Node.js 18+ (built-in fetch).
//
// Usage:
//   node asa.js                      # analyze all skills in input/
//   node asa.js --dry-run            # show what would be analyzed, no LLM
//   node asa.js --skill <name>       # analyze a single skill
//   node asa.js --trigger <file|url> # 🆕 3-round sniper scan
//   node asa.js --evolve <skill>     # 🆕 evolve skill after N scans
//   node asa.js --set-key sk-..      # save API key for current provider
//   node asa.js --provider anthropic  # switch LLM provider (deepseek/openai/anthropic)

const fs = require('fs');
const path = require('path');

// ============================================================
// CONFIGURATION
// ============================================================

const CONFIG = {
  outputDir: __dirname,
  inputDir: path.join(__dirname, 'input'),
  outputAnalysisDir: path.join(__dirname, 'output'),

  llm: {
    provider: 'deepseek',    // 'deepseek' | 'openai' | 'anthropic'
    model: 'deepseek-chat',  // auto-selected per provider if not set
    temperature: 0.3,
    maxTokens: 24000,        // 15 skills × detailed 6-dim analysis = needs room
  },

  promptDir: path.join(__dirname, 'prompts'),
  batchSize: 12,  // 12 skills per batch (6-dim analysis is verbose)
};

// Restore persisted provider choice from config.json
(function restoreProviderPref() {
  const configPath = path.join(CONFIG.outputDir, 'config.json');
  if (fs.existsSync(configPath)) {
    try {
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      if (config.llm_provider && LLM_PROVIDERS[config.llm_provider]) {
        CONFIG.llm.provider = config.llm_provider;
        CONFIG.llm.model = config.llm_model || LLM_PROVIDERS[config.llm_provider].defaultModel;
      }
    } catch (e) { /* ignore */ }
  }
})();

// ============================================================
// LLM PROVIDER DEFINITIONS (SOP F.4 — multi-provider)
// ============================================================

const LLM_PROVIDERS = {
  deepseek: {
    name: 'DeepSeek',
    endpoint: 'https://api.deepseek.com/v1/chat/completions',
    defaultModel: 'deepseek-chat',
    envKey: 'DEEPSEEK_API_KEY',
    configKey: 'deepseek_api_key',
    costPer1KInput: 0.001,   // ¥
    costPer1KOutput: 0.002,  // ¥
    buildBody: (model, systemPrompt, userContent, maxTokens, temperature) => ({
      model,
      temperature,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
    }),
    buildHeaders: (apiKey) => ({
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    }),
    extractText: (data) => data.choices[0].message.content,
    extractUsage: (data) => ({
      inputTokens: data.usage?.prompt_tokens || 0,
      outputTokens: data.usage?.completion_tokens || 0,
    }),
  },

  openai: {
    name: 'OpenAI',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o',
    envKey: 'OPENAI_API_KEY',
    configKey: 'openai_api_key',
    costPer1KInput: 0.0175,   // $2.50/1M → ≈¥0.0175/1K
    costPer1KOutput: 0.07,    // $10/1M → ≈¥0.07/1K
    buildBody: (model, systemPrompt, userContent, maxTokens, temperature) => ({
      model,
      temperature,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
    }),
    buildHeaders: (apiKey) => ({
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    }),
    extractText: (data) => data.choices[0].message.content,
    extractUsage: (data) => ({
      inputTokens: data.usage?.prompt_tokens || 0,
      outputTokens: data.usage?.completion_tokens || 0,
    }),
  },

  anthropic: {
    name: 'Anthropic',
    endpoint: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-sonnet-4-6',
    envKey: 'ANTHROPIC_API_KEY',
    configKey: 'anthropic_api_key',
    costPer1KInput: 0.021,    // $3/1M → ≈¥0.021/1K
    costPer1KOutput: 0.105,   // $15/1M → ≈¥0.105/1K
    buildBody: (model, systemPrompt, userContent, maxTokens, temperature) => ({
      model,
      max_tokens: maxTokens,
      temperature,
      system: systemPrompt,
      messages: [{ role: 'user', content: userContent }],
    }),
    buildHeaders: (apiKey) => ({
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    }),
    extractText: (data) => data.content[0].text,
    extractUsage: (data) => ({
      inputTokens: data.usage?.input_tokens || 0,
      outputTokens: data.usage?.output_tokens || 0,
    }),
  },
};

// ============================================================
// UTILITIES
// ============================================================

function timestampLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}${String(d.getMinutes()).padStart(2,'0')}`;
}

function log(level, msg) {
  const ts = timestampLocal();
  const prefix = { info: '📘', ok: '✅', warn: '⚠️', err: '❌', llm: '🤖', cost: '💰' };
  console.log(`${prefix[level] || '•'} [${ts}] ${msg}`);
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// ============================================================
// LLM CALL (SOP F.4 — multi-provider: DeepSeek / OpenAI / Anthropic)
// ============================================================

function loadApiKey() {
  const provider = LLM_PROVIDERS[CONFIG.llm.provider];
  if (!provider) throw new Error(`Unknown LLM provider: ${CONFIG.llm.provider}`);

  // 1. Environment variable (per provider)
  if (process.env[provider.envKey]) return process.env[provider.envKey];

  // 2. config.json (per provider)
  const configPath = path.join(CONFIG.outputDir, 'config.json');
  if (fs.existsSync(configPath)) {
    try {
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      if (config[provider.configKey]) return config[provider.configKey];
    } catch (e) { /* corrupt config */ }
  }
  return null;
}

async function callLLM(systemPrompt, userContent) {
  const provider = LLM_PROVIDERS[CONFIG.llm.provider];
  if (!provider) throw new Error(`Unknown LLM provider: ${CONFIG.llm.provider}`);

  const apiKey = loadApiKey();
  if (!apiKey) {
    throw new Error(
      `${provider.name} API Key not found.\n` +
      `  Set: node asa.js --set-key ${CONFIG.llm.provider}:sk-your-key\n` +
      `  Or:  $env:${provider.envKey}="sk-..."`
    );
  }

  const model = CONFIG.llm.model || provider.defaultModel;
  const body = provider.buildBody(
    model, systemPrompt, userContent,
    CONFIG.llm.maxTokens, CONFIG.llm.temperature
  );
  const headers = provider.buildHeaders(apiKey);

  const response = await fetch(provider.endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`${provider.name} API error ${response.status}: ${errText.substring(0, 200)}`);
  }

  const data = await response.json();
  const content = provider.extractText(data);
  const usage = provider.extractUsage(data);
  const cost = (usage.inputTokens / 1000) * provider.costPer1KInput
             + (usage.outputTokens / 1000) * provider.costPer1KOutput;

  return { content, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, cost };
}

// ============================================================
// JSON EXTRACTION (same as axa.js)
// ============================================================

function extractJSON(text) {
  try { return JSON.parse(text); } catch (e1) { /* continue */ }
  const codeMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeMatch) {
    try { return JSON.parse(codeMatch[1]); } catch (e2) { /* continue */ }
  }
  const fullMatch = text.match(/[\[\{][\s\S]*[\]\}]/);
  if (fullMatch) {
    try { return JSON.parse(fullMatch[0]); } catch (e3) {
      const salvaged = salvageTruncatedJSON(fullMatch[0]);
      if (salvaged) return salvaged;
    }
  }
  log('warn', 'Could not extract JSON from LLM output');
  return null;
}

function salvageTruncatedJSON(text) {
  const lastComplete = text.lastIndexOf('}');
  if (lastComplete < 0) return null;
  let depth = 0, objStart = -1;
  for (let i = lastComplete; i >= 0; i--) {
    if (text[i] === '}') depth++;
    else if (text[i] === '{') { depth--; if (depth === 0) { objStart = i; break; } }
  }
  if (objStart < 0) return null;
  let salvaged = text.substring(0, lastComplete + 1);
  const arrStart = salvaged.indexOf('[');
  if (arrStart < 0) return null;
  salvaged = salvaged.substring(arrStart) + ']';
  try {
    const result = JSON.parse(salvaged);
    if (Array.isArray(result) && result.length > 0) {
      log('ok', `Salvaged ${result.length} objects from truncated JSON`);
      return result;
    }
  } catch (e) { /* failed */ }
  return null;
}

// ============================================================
// SKILL LOADING
// ============================================================

function loadSkills(inputDir) {
  const skills = [];
  if (!fs.existsSync(inputDir)) {
    log('err', `Input directory not found: ${inputDir}`);
    return skills;
  }

  // Recursively find all SKILL.md files
  function findSkills(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        findSkills(fullPath);
      } else if (entry.name === 'SKILL.md') {
        const content = fs.readFileSync(fullPath, 'utf-8');
        const fmMatch = content.match(/^---[\r\n]+([\s\S]*?)[\r\n]+---/);
        const fm = fmMatch ? fmMatch[1] : '';
        const nameMatch = fm.match(/^name:\s*"?(.+?)"?$/m);
        const descMatch = fm.match(/^description:\s*"(.+?)"$/m);
        skills.push({
          dir: path.basename(path.dirname(fullPath)),
          path: fullPath,
          name: nameMatch ? nameMatch[1] : path.basename(path.dirname(fullPath)),
          desc: descMatch ? descMatch[1] : '',
          content: content,
        });
      }
    }
  }

  findSkills(inputDir);
  log('info', `Found ${skills.length} SKILL.md files in ${inputDir}`);
  return skills;
}

// ============================================================
// GENERATE ANALYSIS REPORT (.md)
// ============================================================

function generateAnalysisMD(analysis) {
  const d1 = analysis.dim1_basic || {};
  const d2 = analysis.dim2_tech || {};
  const d3 = analysis.dim3_logic || {};
  const d4 = analysis.dim4_reuse || {};
  const d5 = analysis.dim5_business || {};
  const d6 = analysis.dim6_scores || {};
  const a72 = analysis.action_72h || {};
  const exp = analysis.expiry_trigger || {};

  let md = `# ${analysis.skill_title || analysis.skill_name}\n\n`;
  md += `> ${d6.one_liner || ''}\n\n`;
  md += `**文件**: \`${analysis.skill_name}\` · **总分**: ${d6.total || 0}/15 · **监管刚需**: ${d6.regulatory_mandate ? '✅ 是' : '否'}\n\n`;

  md += `---\n\n`;

  md += `## 一、基本信息\n`;
  md += `- **概括**: ${d1.summary || 'N/A'}\n`;
  md += `- **输入**: ${d1.input_type || 'N/A'} → **输出**: ${d1.output_type || 'N/A'}\n`;
  md += `- **任务角色**: ${d1.task_role || 'N/A'}\n`;
  md += `- **领域**: ${d1.domain || 'N/A'}\n`;
  md += `- **刚需/优化**: ${d1.necessity || 'N/A'}\n\n`;

  md += `## 二、工具与环境\n`;
  md += `- **外部工具**: ${(d2.external_tools || []).join(', ') || '无'}\n`;
  md += `- **运行环境**: ${d2.env_assumptions || 'N/A'}\n`;
  md += `- **实现门槛**: ${d2.barrier_level || 'N/A'}\n\n`;

  md += `## 三、决策逻辑\n`;
  md += `- **流程**: ${d3.control_flow || 'N/A'}\n`;
  md += `- **条件分支**: ${d3.conditional_logic || '无'}\n`;
  md += `- **错误处理**: ${d3.error_handling || 'N/A'}\n`;
  md += `- **可产品化模板**: ${d3.is_productizable_template ? '✅ 是' : '否'}\n\n`;

  md += `## 四、复用与迁移\n`;
  md += `- **抽象层级**: ${d4.abstraction_level || 'N/A'}\n`;
  md += `- **参数化改造**: ${d4.parameterization || 'N/A'}\n`;
  md += `- **组件类型**: ${d4.component_type || 'N/A'}\n`;
  md += `- **可复用领域**: ${(d4.reusable_domains || []).join('、')}\n\n`;

  md += `## 五、商业价值\n`;
  md += `- **痛点类型**: ${d5.pain_type || 'N/A'}\n`;
  md += `- **付费方**: ${d5.payer || 'N/A'}\n`;
  md += `- **B2B/B2C**: ${d5.b2b_or_b2c || 'N/A'}\n`;
  md += `- **产品形态**: ${d5.product_form_hint || 'N/A'}\n\n`;

  md += `## 六、评分\n`;
  md += `| 维度 | 分数 |\n`;
  md += `|------|------|\n`;
  md += `| 技术门槛 | ${d6.tech_barrier || 0}/5 |\n`;
  md += `| 需求强度 | ${d6.demand_intensity || 0}/5 |\n`;
  md += `| 商业闭合度 | ${d6.business_closure || 0}/5 |\n`;
  md += `| **总分** | **${d6.total || 0}/15** |\n`;
  md += `| 监管刚需 | ${d6.regulatory_mandate ? '✅' : '❌'} |\n\n`;

  md += `## ⚡ 72 小时启动项\n`;
  md += `- **今天**: ${a72.today || 'N/A'}\n`;
  md += `- **明天**: ${a72.tomorrow || 'N/A'}\n`;
  md += `- **后天**: ${a72.day3 || 'N/A'}\n\n`;

  md += `## ⏳ 失效条件\n`;
  md += `- **触发器**: ${exp.trigger || 'N/A'}\n`;
  md += `- **监测方式**: ${exp.monitor || 'N/A'}\n`;
  md += `- **迁移方向**: ${exp.migration || 'N/A'}\n\n`;

  md += `---\n`;
  md += `*Generated by ASA v1.0 · Skill → Business Engine · ${timestampLocal().substring(0, 10)}*\n`;
  md += `\n`;
  md += `> 📡 数据来源：RedAct 技能库（MIT License）\n`;
  md += `> ⚠️ 免责声明：本分析由 AI 自动生成，仅供学习与参考，不构成投资建议。\n`;

  return md;
}

// ============================================================
// GENERATE LEADERBOARD (README.md)
// ============================================================

function generateLeaderboard(analyses) {
  // Sort by total score descending
  const sorted = [...analyses].sort((a, b) => {
    const aTotal = (a.dim6_scores && a.dim6_scores.total) || 0;
    const bTotal = (b.dim6_scores && b.dim6_scores.total) || 0;
    return bTotal - aTotal;
  });

  let md = `# ASA Skill → Business 排行榜\n\n`;
  md += `> ${analyses.length} 个技能分析 · ${timestampLocal().substring(0, 10)}\n`;
  md += `> 按商业价值总分排序（满分 15）\n\n`;
  md += `---\n\n`;

  md += `## 🏆 总榜\n\n`;
  md += `| # | 技能 | 领域 | 门槛 | 需求 | 闭合 | 总分 | 监管 | 一句话 |\n`;
  md += `|---|------|------|------|------|------|------|------|------|\n`;

  sorted.forEach((a, i) => {
    const d1 = a.dim1_basic || {};
    const d6 = a.dim6_scores || {};
    const name = (a.skill_title || a.skill_name || '').substring(0, 25);
    const domain = (d1.domain || '').substring(0, 8);
    const oneLiner = (d6.one_liner || '').substring(0, 60);
    const reg = d6.regulatory_mandate ? '🔴' : '';
    md += `| ${i + 1} | **${name}** | ${domain} | ${d6.tech_barrier || 0} | ${d6.demand_intensity || 0} | ${d6.business_closure || 0} | **${d6.total || 0}** | ${reg} | ${oneLiner} |\n`;
  });
  md += `\n---\n\n`;

  // Top 10 detail
  md += `## 🔥 Top 10 详解\n\n`;
  sorted.slice(0, 10).forEach((a, i) => {
    const d1 = a.dim1_basic || {};
    const d5 = a.dim5_business || {};
    const d6 = a.dim6_scores || {};
    const a72 = a.action_72h || {};

    md += `### ${i + 1}. ${a.skill_title || a.skill_name}\n`;
    md += `- **总分**: ${d6.total}/15 (T:${d6.tech_barrier} D:${d6.demand_intensity} C:${d6.business_closure})\n`;
    md += `- **领域**: ${d1.domain || 'N/A'} · ${d1.necessity || 'N/A'}\n`;
    md += `- **付费方**: ${d5.payer || 'N/A'} · ${d5.b2b_or_b2c || 'N/A'}\n`;
    md += `- **一句话**: ${d6.one_liner || 'N/A'}\n`;
    md += `- ⚡ **今天**: ${a72.today || 'N/A'}\n`;
    md += `\n`;
  });

  // Regulatory mandate spotlight
  const regulatory = analyses.filter(a => (a.dim6_scores || {}).regulatory_mandate);
  if (regulatory.length > 0) {
    md += `## 🔴 监管刚需技能（${regulatory.length}个）\n\n`;
    md += `| 技能 | 领域 | 总分 | 付费方 |\n`;
    md += `|------|------|------|--------|\n`;
    regulatory.forEach(a => {
      const d1 = a.dim1_basic || {};
      const d5 = a.dim5_business || {};
      const d6 = a.dim6_scores || {};
      md += `| **${a.skill_title || a.skill_name}** | ${d1.domain || ''} | ${d6.total || 0} | ${d5.payer || ''} |\n`;
    });
    md += `\n`;
  }

  // Score distribution
  const dist = {};
  analyses.forEach(a => {
    const total = (a.dim6_scores || {}).total || 0;
    dist[total] = (dist[total] || 0) + 1;
  });

  md += `## 📊 分数分布\n\n`;
  md += `| 总分 | 技能数 | 分布 |\n`;
  md += `|------|--------|------|\n`;
  const scores = Object.keys(dist).map(Number).sort((a, b) => b - a);
  scores.forEach(s => {
    const bar = '█'.repeat(Math.min(dist[s], 40));
    md += `| ${s} | ${dist[s]} | ${bar} |\n`;
  });
  md += `\n`;

  md += `---\n*ASA v1.0 · Skill → Business Engine · ${timestampLocal().substring(0, 10)}*\n`;
  return md;
}

// ============================================================
// CORE PIPELINE
// ============================================================

async function runPipeline(options = {}) {
  const { dryRun = false, singleSkill = null } = options;

  log('info', '🚀 ASA Skill → Business Pipeline starting');
  console.log('═'.repeat(60));

  // Load skills
  let skills = loadSkills(CONFIG.inputDir);
  if (skills.length === 0) {
    log('err', 'No SKILL.md files found in input/. Place skills there first.');
    return;
  }

  if (singleSkill) {
    skills = skills.filter(s => s.name === singleSkill || s.dir === singleSkill);
    if (skills.length === 0) {
      log('err', `Skill not found: ${singleSkill}`);
      return;
    }
    log('info', `Single skill mode: ${skills[0].name}`);
  }

  if (dryRun) {
    log('info', '--dry-run: would analyze ' + skills.length + ' skills');
    skills.slice(0, 10).forEach(s => console.log(`  - ${s.name}: ${s.desc.substring(0, 80)}`));
    if (skills.length > 10) console.log(`  ... and ${skills.length - 10} more`);
    return;
  }

  // Batch processing
  const BATCH_SIZE = CONFIG.batchSize;
  const batches = [];
  for (let i = 0; i < skills.length; i += BATCH_SIZE) {
    batches.push(skills.slice(i, i + BATCH_SIZE));
  }

  log('info', `Processing ${skills.length} skills in ${batches.length} batch(es) of ~${BATCH_SIZE}`);
  let totalCost = 0;
  const allAnalyses = [];
  const analyzerPrompt = fs.readFileSync(path.join(CONFIG.promptDir, 'skill-analyzer.md'), 'utf-8');

  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi];
    // Build compact input: full SKILL.md content for each skill
    const skillTexts = batch.map((s, i) => {
      const idx = bi * BATCH_SIZE + i + 1;
      return `[#${idx}] Skill: ${s.name}\nDescription: ${s.desc}\n\n${s.content}`;
    }).join('\n---BOUNDARY---\n');

    log('llm', `Batch ${bi + 1}/${batches.length}: Analyzing ${batch.length} skills`);
    const result = await callLLM(analyzerPrompt, skillTexts);
    totalCost += result.cost;
    log('ok', `Batch ${bi + 1}: ${result.inputTokens}→${result.outputTokens} tokens, ¥${result.cost.toFixed(3)}`);

    const batchAnalyses = extractJSON(result.content);
    if (batchAnalyses && Array.isArray(batchAnalyses)) {
      allAnalyses.push(...batchAnalyses);
    } else {
      log('warn', `Batch ${bi + 1}: Could not parse JSON — saving raw output`);
      ensureDir(path.join(CONFIG.outputDir, 'debug'));
      fs.writeFileSync(path.join(CONFIG.outputDir, 'debug', `batch${bi + 1}_raw.txt`), result.content);
    }
  }

  log('ok', `Analysis complete: ${allAnalyses.length}/${skills.length} skills analyzed`);

  // Generate individual analysis files
  ensureDir(CONFIG.outputAnalysisDir);
  let fileCount = 0;
  for (const a of allAnalyses) {
    const safeName = (a.skill_name || 'unknown').replace(/[^\w-]/g, '-');
    // Inverted prefix: 15 - total → high scores sort first
    const total = (a.dim6_scores && a.dim6_scores.total) || 0;
    const prefix = String(Math.max(0, 15 - total)).padStart(2, '0');
    const filePath = path.join(CONFIG.outputAnalysisDir, `${prefix}__${safeName}-分析.md`);
    const md = generateAnalysisMD(a);
    fs.writeFileSync(filePath, md, 'utf-8');
    fileCount++;
  }
  log('ok', `${fileCount} analysis files written`);

  // Generate leaderboard
  const leaderboardPath = path.join(CONFIG.outputAnalysisDir, 'README.md');
  const leaderboard = generateLeaderboard(allAnalyses);
  fs.writeFileSync(leaderboardPath, leaderboard, 'utf-8');
  log('ok', `Leaderboard: ${leaderboardPath}`);

  // Summary
  console.log('═'.repeat(60));
  log('ok', '🚀 ASA Pipeline Complete');
  log('cost', `Total: ¥${totalCost.toFixed(3)} (${allAnalyses.length} skills analyzed)`);

  // Show Top 5
  const sorted = [...allAnalyses].sort((a, b) => {
    const at = (a.dim6_scores || {}).total || 0;
    const bt = (b.dim6_scores || {}).total || 0;
    return bt - at;
  });
  console.log('\n🏆 Top 5:');
  sorted.slice(0, 5).forEach((a, i) => {
    const d6 = a.dim6_scores || {};
    const d1 = a.dim1_basic || {};
    console.log(`  ${i + 1}. [${d6.total}/15] ${a.skill_title || a.skill_name} (${d1.domain || '?'})`);
    console.log(`     ${(d6.one_liner || '').substring(0, 90)}`);
  });

  return { analyses: allAnalyses, totalCost };
}

// ============================================================
// STAR RATINGS: reflect hit rate in filenames
// ============================================================

function refreshStars(hitStats) {
  const dir = CONFIG.outputAnalysisDir;
  if (!fs.existsSync(dir)) return;

  const files = fs.readdirSync(dir).filter(function(f) { return f.endsWith('-分析.md') && f.match(/^\d+/); });
  let updated = 0;

  for (var i = 0; i < files.length; i++) {
    var f = files[i];
    var nameMatch = f.match(/^\d+(?:⭐*)?__([\w-]+)-分析\.md$/);
    if (!nameMatch) continue;
    var skillName = nameMatch[1];
    var stats = hitStats[skillName];

    // Determine star rating by cumulative kills (not hit rate)
    var stars = '';
    if (stats && stats.round3_kills > 0) {
      if (stats.round3_kills >= 6) stars = '⭐⭐⭐';
      else if (stats.round3_kills >= 3) stars = '⭐⭐';
      else stars = '⭐';
    }

    // Build new name: remove old stars, add new ones
    var cleaned = f.replace(/^(\d+)(?:⭐*)?(__.+)$/, '\$1\$2');
    var newName = cleaned.replace(/^(\d+)__/, '\$1' + stars + '__');

    if (f !== newName) {
      fs.renameSync(path.join(dir, f), path.join(dir, newName));
      updated++;
    }
  }
  return updated;
}

// ============================================================
// TRIGGER MODE: 3-round semi-automatic sniper scan
// ============================================================

function loadAnalyses() {
  const analyses = [];
  const dir = CONFIG.outputAnalysisDir;
  if (!fs.existsSync(dir)) return analyses;

  const files = fs.readdirSync(dir).filter(f => f.endsWith('-分析.md') && f.match(/^\d+__/));
  for (const f of files) {
    const content = fs.readFileSync(path.join(dir, f), 'utf-8');
    // Extract JSON-like structured data from markdown
    const analysis = {
      filename: f,
      skill_name: '',
      skill_title: '',
      dim1_domain: '',
      dim5_pain_type: '',
      dim5_payer: '',
      dim6_tech_barrier: 0,
      dim6_demand_intensity: 0,
      dim6_business_closure: 0,
      dim6_total: 0,
      dim6_regulatory_mandate: false,
      dim6_one_liner: '',
      full_md: content,
    };

    // Extract from frontmatter-like sections
    const fileMatch = f.match(/^\d+__([\w-]+)-分析\.md$/);
    if (fileMatch) analysis.skill_name = fileMatch[1];

    const titleMatch = content.match(/^# (.+)$/m);
    if (titleMatch) analysis.skill_title = titleMatch[1];

    const domainMatch = content.match(/\*\*领域\*\*: (.+)/);
    if (domainMatch) analysis.dim1_domain = domainMatch[1];

    const painMatch = content.match(/\*\*痛点类型\*\*: (.+)/);
    if (painMatch) analysis.dim5_pain_type = painMatch[1];

    const payerMatch = content.match(/\*\*付费方\*\*: (.+)/);
    if (payerMatch) analysis.dim5_payer = payerMatch[1];

    const regMatch = content.match(/\*\*监管刚需\*\*: (.+)/);
    if (regMatch) analysis.dim6_regulatory_mandate = regMatch[1].includes('✅');

    const oneMatch = content.match(/^> (.+)$/m);
    if (oneMatch) analysis.dim6_one_liner = oneMatch[1];

    const totalMatch = content.match(/\*\*总分\*\*: (\d+)\/15/);
    if (totalMatch) analysis.dim6_total = parseInt(totalMatch[1]);

    const techMatch = content.match(/\*\*技术门槛\*\*: (\d+)\/5/);
    if (techMatch) analysis.dim6_tech_barrier = parseInt(techMatch[1]);

    const demandMatch = content.match(/\*\*需求强度\*\*: (\d+)\/5/);
    if (demandMatch) analysis.dim6_demand_intensity = parseInt(demandMatch[1]);

    const closureMatch = content.match(/\*\*商业闭合度\*\*: (\d+)\/5/);
    if (closureMatch) analysis.dim6_business_closure = parseInt(closureMatch[1]);

    analyses.push(analysis);
  }
  return analyses;
}

function loadHitStats() {
  const p = path.join(CONFIG.outputAnalysisDir, 'hit-stats.json');
  if (fs.existsSync(p)) {
    try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch (e) { /* reset */ }
  }
  return {};
}

function saveHitStats(stats) {
  fs.writeFileSync(path.join(CONFIG.outputAnalysisDir, 'hit-stats.json'), JSON.stringify(stats, null, 2));
}

function extractKeywords(text) {
  // Simple keyword extraction: domain names, technical terms, industry names
  const keywords = [];
  const patterns = [
    // Healthcare / Biology
    /(?:medical|healthcare|clinical|hospital|patient|diagnos\w*|FDA|drug|pharma|vaccine|therapy|disease|biology|gene|genetic|DNA|RNA|protein)/gi,
    // Finance / Economy
    /(?:financ\w*|bank\w*|securit\w*|trading|fund|insurance|payment|audit|accounting|tax|GDP|econom\w*|labor|jobs|wage|productivity|trade|tariff|fiscal)/gi,
    // Security / Defense
    /(?:security|cyber|vulnerab\w*|attack|defense|military|weapon|intelligence|warfare|encryption|privacy|GDPR|SOC2|hack\w*|exploit)/gi,
    // Energy / Infrastructure
    /(?:energy|power|grid|electric\w*|solar|nuclear|infrastructure|utility|transmission|generation)/gi,
    // AI / Technology
    /(?:artificial intelligence|machine learning|deep learning|LLM|model|training|inference|agent|RAG|embedding|neural|transformer|GPT|Claude|Anthropic|OpenAI)/gi,
    // Law / Governance
    /(?:law|legal|contract|litigation|court|compliance|regulation|regulatory|policy|governance|legislation|congress|executive|democracy|institution)/gi,
    // Supply Chain / Manufacturing
    /(?:supply chain|logistics|manufactur\w*|factory|warehouse|procurement|production|industrial|automation)/gi,
    // Education / Talent
    /(?:education|learning|training|university|college|school|academic|teacher|student|talent|workforce|skill)/gi,
    // Robotics / Autonomy
    /(?:robot\w*|autonomous|driving|VLA|control|sensor|SLAM|drone|mechanical|embodied)/gi,
    // Infrastructure / DevOps
    /(?:network|operations|SRE|DevOps|monitoring|alerting|logging|cloud|server|infrastructure|data center)/gi,
    // Data / Analytics
    /(?:data|analytics|statistics|visualization|dashboard|report|Excel|CSV|database|big data|warehouse)/gi,
    // Chips / Hardware
    /(?:chip|semiconductor|GPU|TPU|compute|hardware|processor|transistor|silicon|fabrication)/gi,
    // Geopolitics
    /(?:China|America|United States|Europe|Japan|geopolitic\w*|competition|rivalry|alliance|diploma\w*|foreign)/gi,
    // Science / Research
    /(?:science|research|laboratory|innovation|R&D|experiment|academic|paper|publication)/gi,
    // Ethics / Safety
    /(?:ethic\w*|bias|fairness|transparency|explainab\w*|accountab\w*|responsible|alignment|safety)/gi,
    // Open Source / Software
    /(?:open source|code|software|development|programming|engineer\w*|developer|GitHub|repository)/gi,
    // Content / Media
    /(?:content|media|news|publish\w*|copyright|creator|generation|detection|moderation)/gi,
    // Business / Startup
    /(?:startup|SaaS|B2B|enterprise|product|market|subscription|revenue|business model|venture)/gi,
    // Medical / Healthcare (Chinese)
    /(?:医疗|医院|临床|药品|诊断|健康|公共卫生|疾病|制药|疫苗)/g,
    // Finance (Chinese)
    /(?:金融|银行|证券|交易|基金|保险|支付|审计|财务|税务|会计|经济|就业|劳动力|工资)/g,
    // Security (Chinese)
    /(?:安全|漏洞|攻击|防御|渗透|加密|隐私|网络安全|信息安全|国家安全|国防|军事)/g,
    // Energy (Chinese)
    /(?:电力|电网|能源|调度|输电|发电|新能源|核能|太阳能)/g,
    // AI (Chinese)
    /(?:人工智能|机器学习|深度学习|模型|训练|推理|算力|数据中心)/g,
    // Law/Policy (Chinese)
    /(?:法律|法务|合同|诉讼|仲裁|知识产权|版权|专利|政策|监管|法规|合规|治理|制度|立法|行政)/g,
    // Other domains (Chinese)
    /(?:教育|培训|课程|学术|大学|教师|学生|人才|技能)/g,
    /(?:供应链|物流|制造|工厂|仓储|采购|生产|工业)/g,
    /(?:机器人|自动驾驶|传感器|无人机|自动化|机械)/g,
    /(?:芯片|半导体|硬件|服务器)/g,
    /(?:科学|研究|实验室|创新|研发|实验|论文)/g,
    /(?:伦理|道德|偏见|公平|透明|可解释|责任|问责)/g,
    /(?:开源|代码|软件|开发|编程|工程师|GitHub)/g,
    /(?:创业|产品|市场|付费|订阅|营收|盈利|商业)/g,
    /(?:中国|美国|欧洲|日本|地缘|竞争|合作|外交)/g,
  ];
  for (const p of patterns) {
    const matches = text.match(p);
    if (matches) keywords.push(...matches);
  }
  return [...new Set(keywords)];
}

function round1KeywordMatch(analyses, contentText) {
  const keywords = extractKeywords(contentText);
  const candidates = [];

  for (const a of analyses) {
    let score = 0;
    const reasons = [];
    // Search across all available text: name, domain, pain type, payer, one-liner, and full analysis
    const searchText = [
      a.skill_name, a.skill_title,
      a.dim1_domain, a.dim5_pain_type, a.dim5_payer,
      a.dim6_one_liner,
      a.full_md ? a.full_md.substring(0, 2000) : ''
    ].join(' ').toLowerCase();

    for (const kw of keywords) {
      if (searchText.indexOf(kw.toLowerCase()) >= 0) {
        score++;
        if (reasons.length < 3) reasons.push(kw);
      }
    }

    if (score > 0) {
      candidates.push({ ...a, round1_score: score, round1_reasons: reasons.slice(0, 5) });
    }
  }

  candidates.sort((a, b) => b.round1_score - a.round1_score);
  return candidates.slice(0, 30); // Max 30 for Round 2
}

async function round2LLMSelect(candidates, contentSummary, hitStats) {
  const systemPrompt = `你是一个精准匹配引擎。给定一段内容摘要和一批候选视角，选出最相关的 8 个。
优先选择击杀数高的 skill（标记为 ⭐狙击手）。输出 JSON 数组。`;

  const candidateList = candidates.map((c, i) => {
    const stats = hitStats[c.skill_name] || {};
    const kills = stats.round3_kills || 0;
    const weight = kills >= 6 ? '⭐⭐⭐' : kills >= 3 ? '⭐⭐' : kills >= 1 ? '⭐' : '🆕';
    return `[${i}] ${c.skill_title} | 领域:${c.dim1_domain} | 总分:${c.dim6_total}/15 | 击杀:${kills} ${weight}\n  ${c.dim6_one_liner}\n  匹配词: ${(c.round1_reasons || []).join(', ')}`;
  }).join('\n');

  const userContent = `内容摘要:\n${contentSummary.substring(0, 1500)}\n\n候选视角 (${candidates.length}个):\n${candidateList}\n\n选出最相关的 8 个。输出: [{"index": 0, "reason": "为什么选"}, ...]`;

  const result = await callLLM(systemPrompt, userContent);
  const selection = extractJSON(result.content);

  if (selection && Array.isArray(selection)) {
    const selected = [];
    for (const s of selection) {
      if (s.index >= 0 && s.index < candidates.length) {
        selected.push({ ...candidates[s.index], round2_reason: s.reason });
      }
    }
    return { selected: selected.slice(0, 8), cost: result.cost };
  }

  // Fallback: top 8 by round1 score
  return { selected: candidates.slice(0, 8).map(c => ({ ...c, round2_reason: '关键词匹配得分最高' })), cost: result.cost };
}

async function round3Fire(selected, contentText) {
  const evaluations = [];
  const costs = [];

  // Parallel fire — all 8 perspectives evaluate simultaneously
  const promises = selected.map(async (s) => {
    const systemPrompt = `你是${s.dim1_domain}领域的资深专家。你的专长是${s.skill_title}。
你关注的行业痛点是${s.dim5_pain_type}。你的典型客户是${s.dim5_payer}。

现在，请以你的专业视角阅读以下内容，回答三个问题：
1. 这段内容在你的领域里暗示了什么商业机会？（具体、可操作）
2. 这个机会的紧迫程度？（1-5，5=现在立刻就该做）
3. 如果只做一件事来抓住这个机会，应该做什么？

输出 JSON: {"skill":"${s.skill_name}","opportunity":"...","urgency":3,"action":"...","risk":"..."}`;

    const result = await callLLM(systemPrompt, contentText.substring(0, 6000));
    const parsed = extractJSON(result.content);
    return {
      skill_name: s.skill_name,
      skill_title: s.skill_title,
      domain: s.dim1_domain,
      hit_rate: s._hitRate || 'new',
      total_score: s.dim6_total,
      regulatory: s.dim6_regulatory_mandate,
      opportunity: (parsed && parsed.opportunity) || 'N/A',
      urgency: (parsed && parsed.urgency) || 0,
      action: (parsed && parsed.action) || 'N/A',
      risk: (parsed && parsed.risk) || 'N/A',
      cost: result.cost,
    };
  });

  const results = await Promise.all(promises);
  return results.filter(Boolean);
}

function generateTriggerReport(inputInfo, round1Candidates, round2Selected, round3Results, hitStats, totalCost) {
  const ts = timestampLocal();

  let md = `# 🎯 ASA 狙击扫描报告\n\n`;
  md += `> **目标**: ${inputInfo.source}\n`;
  md += `> **时间**: ${ts}\n`;
  md += `> **成本**: ¥${totalCost.toFixed(3)}\n`;
  md += `> **流水线**: ${round1Candidates.length} → ${round2Selected.length} → ${round3Results.length} 命中\n\n`;
  md += `---\n\n`;

  // Input summary
  md += `## 📡 扫描目标\n\n`;
  md += `> ${inputInfo.summary}\n\n`;
  md += `**匹配关键词**: ${inputInfo.keywords.join('、')}\n\n`;
  md += `---\n\n`;

  // Round 3 results sorted by urgency
  const sorted = [...round3Results].sort((a, b) => b.urgency - a.urgency);
  md += `## 🔥 商业机会（按紧迫度排序）\n\n`;

  for (const r of sorted) {
    const stars = '⭐'.repeat(r.total_score >= 12 ? 3 : r.total_score >= 9 ? 2 : 1);
    const regMark = r.regulatory ? '🔴' : '';
    md += `### ${regMark} ${r.skill_title} ${stars}\n`;
    md += `- **领域**: ${r.domain} | **总分**: ${r.total_score}/15 | **命中率**: ${r.hit_rate}\n`;
    md += `- **机会**: ${r.opportunity}\n`;
    md += `- **紧迫度**: ${'🔥'.repeat(r.urgency)} (${r.urgency}/5)\n`;
    md += `- **行动**: ${r.action}\n`;
    md += `- **风险**: ${r.risk}\n`;
    md += `- **来源**: \`${r.skill_name}\`\n\n`;
  }
  md += `---\n\n`;

  // Round 2 & 1 summary
  md += `## 📊 命中统计\n\n`;
  md += `| 轮次 | 数量 | 说明 |\n`;
  md += `|------|------|------|\n`;
  md += `| Round 1 初筛 | ${round1Candidates.length} | 关键词匹配 |\n`;
  md += `| Round 2 精选 | ${round2Selected.length} | LLM 语义选择 |\n`;
  md += `| Round 3 击发 | ${round3Results.length} | 多视角深度评估 |\n`;
  md += `\n`;

  // Skill hit stats table
  md += `## 🎯 狙击手战绩榜\n\n`;
  md += `| 技能 | 参战 | 命中 | 击杀 | 星级 |\n`;
  md += `|------|------|------|------|------|\n`;
  const topGuns = Object.entries(hitStats)
    .filter(function(e) { return e[1].round1_participations > 0; })
    .sort(function(a, b) { return b[1].round3_kills - a[1].round3_kills; })
    .slice(0, 15);
  for (const entry of topGuns) { const name = entry[0]; const stats = entry[1];
    const kills = stats.round3_kills || 0;
    const stars = kills >= 6 ? '⭐⭐⭐' : kills >= 3 ? '⭐⭐' : kills >= 1 ? '⭐' : '';
    md += `| ${name} | ${stats.round1_participations || 0} | ${stats.round2_hits || 0} | ${kills} | ${stars} |\n`;
  }
  md += `\n---\n`;
  md += `*🎯 ASA v1.0 · Trigger Mode · Sniper Engine · ${ts}*\n`;
  md += `\n`;
  md += `> 📡 数据来源：RedAct 技能库（MIT License）+ ASA 6 维商业分析引擎\n`;
  md += `> ⚠️ 免责声明：本报告由 AI 自动生成，仅供学习与参考，不构成投资建议。\n`;

  return md;
}

function updateHitStats(hitStats, round1Candidates, round2Selected, round3Results) {
  // Round 1: all candidates that matched keywords
  for (const c of round1Candidates) {
    if (!hitStats[c.skill_name]) hitStats[c.skill_name] = { round1_participations: 0, round2_hits: 0, round3_kills: 0 };
    hitStats[c.skill_name].round1_participations++;
  }
  // Round 2: those selected by LLM
  for (const s of round2Selected) {
    if (!hitStats[s.skill_name]) hitStats[s.skill_name] = { round1_participations: 0, round2_hits: 0, round3_kills: 0 };
    hitStats[s.skill_name].round2_hits++;
  }
  // Round 3: those that produced actionable insight (urgency >= 3)
  for (const r of round3Results) {
    if (!hitStats[r.skill_name]) hitStats[r.skill_name] = { round1_participations: 0, round2_hits: 0, round3_kills: 0 };
    if (r.urgency >= 3) hitStats[r.skill_name].round3_kills++;
  }
  saveHitStats(hitStats);
}

async function runTrigger(target, options = {}) {
  log('info', `🎯 Trigger mode: ${target}`);
  console.log('═'.repeat(60));

  // Load content
  let contentText, source, summary;
  if (target.startsWith('http://') || target.startsWith('https://')) {
    log('info', `Fetching URL: ${target}`);
    try {
      const resp = await fetch(target);
      contentText = await resp.text();
      // Strip script/style blocks first, then HTML tags, then collapse whitespace
      contentText = contentText.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ');
      contentText = contentText.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ');
      contentText = contentText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      source = target;
      summary = contentText.substring(0, 500);
    } catch (e) {
      log('err', `Failed to fetch URL: ${e.message}`);
      return;
    }
  } else if (fs.existsSync(target)) {
    contentText = fs.readFileSync(target, 'utf-8');
    source = path.basename(target);
    summary = contentText.substring(0, 500);
  } else {
    // Treat as raw text
    contentText = target;
    source = '直接输入';
    summary = contentText.substring(0, 500);
  }

  log('ok', `Content loaded: ${contentText.length} chars`);

  if (options.dryRun) {
    log('info', '--dry-run: would execute 3-round sniper pipeline');
    const analyses = loadAnalyses();
    const keywords = extractKeywords(contentText);
    log('info', `Keywords: ${keywords.join(', ')}`);
    const candidates = round1KeywordMatch(analyses, contentText);
    log('info', `Round 1: ${candidates.length} candidates would be selected`);
    return;
  }

  let totalCost = 0;

  // Load analyses and hit stats
  const analyses = loadAnalyses();
  if (analyses.length === 0) {
    log('err', 'No analyses found. Run asa.js first to generate skill analyses.');
    return;
  }
  log('info', `Loaded ${analyses.length} skill analyses`);

  const hitStats = loadHitStats();
  const keywords = extractKeywords(contentText);
  log('info', `Keywords extracted: ${keywords.length} terms`);

  // ROUND 1: Keyword match (zero LLM cost)
  const round1Candidates = round1KeywordMatch(analyses, contentText);
  log('ok', `ROUND 1: ${round1Candidates.length} candidates matched (zero cost)`);

  if (round1Candidates.length === 0) {
    log('warn', 'No skills matched. Try a different target or broader content.');
    // Generate a minimal report so the user knows it ran (not silent failure)
    const noMatchReport = `# 🎯 ASA 狙击扫描报告\n\n` +
      `> **目标**: ${source}\n` +
      `> **时间**: ${timestampLocal()}\n` +
      `> **流水线**: 0 → 0 → 0 命中\n\n` +
      `---\n\n` +
      `## ⚠️ 无匹配\n\n` +
      `关键词「${keywords.slice(0, 10).join('、')}」未命中任何技能视角。\n\n` +
      `**建议**：换一段更长、领域更明确的内容再试。\n\n` +
      `---\n*ASA v1.0 · Trigger Mode · ${timestampLocal()}*\n`;
    const reportDir = path.join(CONFIG.outputAnalysisDir, 'triggers');
    ensureDir(reportDir);
    const reportName = `trigger-${timestampLocal().substring(0, 10)}-${String(new Date().getHours()).padStart(2, '0')}${String(new Date().getMinutes()).padStart(2, '0')}.md`;
    fs.writeFileSync(path.join(reportDir, reportName), noMatchReport, 'utf-8');
    log('ok', `Empty report: ${path.join(reportDir, reportName)}`);
    return;
  }

  // ROUND 2: LLM selection
  log('llm', `ROUND 2: Selecting Top 8 from ${round1Candidates.length} candidates`);
  const r2 = await round2LLMSelect(round1Candidates, summary, hitStats);
  totalCost += r2.cost;
  const round2Selected = r2.selected;
  log('ok', `ROUND 2: ${round2Selected.length} selected (¥${r2.cost.toFixed(3)})`);
  round2Selected.forEach(s => {
    log('info', `  🎯 ${s.skill_title} (命中率: ${s._hitRate || 'new'}) — ${(s.round2_reason || '').substring(0, 60)}`);
  });

  // ROUND 3: Parallel fire
  log('llm', `ROUND 3: Firing ${round2Selected.length} perspectives in parallel`);
  const round3Results = await round3Fire(round2Selected, contentText);
  const r3Cost = round3Results.reduce((sum, r) => sum + (r.cost || 0), 0);
  totalCost += r3Cost;
  log('ok', `ROUND 3: ${round3Results.length} evaluations (¥${r3Cost.toFixed(3)})`);

  // Update hit stats
  updateHitStats(hitStats, round1Candidates, round2Selected, round3Results);
  log('ok', 'Hit stats updated');

  // Refresh star ratings in filenames
  refreshStars(hitStats);
  log('ok', 'Star ratings refreshed');

  // Generate report
  const report = generateTriggerReport(
    { source, summary, keywords },
    round1Candidates,
    round2Selected,
    round3Results,
    hitStats,
    totalCost
  );

  const reportDir = path.join(CONFIG.outputAnalysisDir, 'triggers');
  ensureDir(reportDir);
  const reportName = `trigger-${timestampLocal().substring(0, 10)}-${String(new Date().getHours()).padStart(2, '0')}${String(new Date().getMinutes()).padStart(2, '0')}.md`;
  const reportPath = path.join(reportDir, reportName);
  fs.writeFileSync(reportPath, report, 'utf-8');
  log('ok', `Report: ${reportPath}`);

  // Console summary
  console.log('═'.repeat(60));
  log('ok', '🎯 Trigger Complete');
  log('cost', `Total: ¥${totalCost.toFixed(3)} (${round1Candidates.length}→${round2Selected.length}→${round3Results.length})`);

  const topKills = round3Results.filter(r => r.urgency >= 4);
  if (topKills.length > 0) {
    console.log('\n🔴 高紧迫机会:');
    topKills.forEach(r => console.log(`  [${r.domain}] ${r.skill_title}: ${(r.opportunity || '').substring(0, 100)}`));
  }

  return { round1Candidates, round2Selected, round3Results, hitStats, totalCost, reportPath };
}

// ============================================================
// MAIN
// ============================================================

async function main() {
  const args = process.argv.slice(2);

  // --set-key [key] — saves for current provider (configurable via --provider)
  const keyIdx = args.indexOf('--set-key');
  if (keyIdx !== -1 && keyIdx + 1 < args.length) {
    const providerName = CONFIG.llm.provider;
    const provider = LLM_PROVIDERS[providerName];
    const configPath = path.join(CONFIG.outputDir, 'config.json');
    const config = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, 'utf-8')) : {};
    config[provider.configKey] = args[keyIdx + 1];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    console.log(`✅ API Key saved for ${provider.name}`);
    process.exit(0);
  }

  // --provider <name> — switch LLM provider (persisted to config.json)
  const provIdx = args.indexOf('--provider');
  if (provIdx !== -1 && provIdx + 1 < args.length) {
    const name = args[provIdx + 1].toLowerCase();
    if (!LLM_PROVIDERS[name]) {
      console.error(`❌ Unknown provider: ${name}`);
      console.error(`   Available: ${Object.keys(LLM_PROVIDERS).join(', ')}`);
      process.exit(1);
    }
    CONFIG.llm.provider = name;
    CONFIG.llm.model = LLM_PROVIDERS[name].defaultModel;
    // Persist choice
    const configPath = path.join(CONFIG.outputDir, 'config.json');
    const config = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, 'utf-8')) : {};
    config.llm_provider = name;
    config.llm_model = LLM_PROVIDERS[name].defaultModel;
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    console.log(`✅ LLM provider set to ${LLM_PROVIDERS[name].name} (${LLM_PROVIDERS[name].defaultModel})`);
    // Fall through — continue with pipeline if other args present
    if (args.length === 2) { process.exit(0); }
  }

  const dryRun = args.includes('--dry-run');
  let singleSkill = null;
  const skillIdx = args.indexOf('--skill');
  if (skillIdx !== -1 && skillIdx + 1 < args.length) {
    singleSkill = args[skillIdx + 1];
  }

  let triggerTarget = null;
  const triggerIdx = args.indexOf('--trigger');
  if (triggerIdx !== -1 && triggerIdx + 1 < args.length) {
    triggerTarget = args[triggerIdx + 1];
  }

  // --refresh-stars: update star ratings from hit-stats.json
  if (args.includes('--refresh-stars')) {
    console.log('═'.repeat(60));
    console.log('  ASA — Refresh Star Ratings');
    console.log('═'.repeat(60));
    const hitStats = loadHitStats();
    const updated = refreshStars(hitStats);
    console.log('✅ ' + updated + ' filenames updated with star ratings');
    return;
  }

  console.log('═'.repeat(60));
  console.log('  ASA Skill → Business Engine v1.0');
  console.log('  SKILL.md → 6-dim analysis → Ranked opportunities');
  console.log('═'.repeat(60));

  const mode = triggerTarget ? '🎯 TRIGGER' : (dryRun ? 'DRY RUN' : singleSkill ? 'SINGLE SKILL: ' + singleSkill : 'FULL PIPELINE');
  log('info', `Mode: ${mode}`);
  if (!dryRun) log('info', `LLM: ${CONFIG.llm.provider} / ${CONFIG.llm.model}`);

  try {
    if (triggerTarget) {
      await runTrigger(triggerTarget, { dryRun });
    } else {
      await runPipeline({ dryRun, singleSkill });
    }
  } catch (err) {
    log('err', `Pipeline failed: ${err.message}`);
    console.error(err);
    process.exit(1);
  }
}

main();
