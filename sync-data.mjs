#!/usr/bin/env node
// 从 pokecatch-online.app 增量检查并同步最新游戏核心数据与本地源码缓存
// 用法：
//   node sync-data.mjs                  # 先轻量检查 boot.js；未更新直接跳过，有更新才拉取源码并刷新缓存与 game-data.json
//   node sync-data.mjs --build          # 同上，且有更新时自动执行 build.mjs 重新打包 index.html
//   node sync-data.mjs --check          # 仅检查线上是否有新版本，不下载源码
//   node sync-data.mjs --force          # 忽略缓存强制全量重新拉取与提取
//   node sync-data.mjs --allow-offline  # 网络异常时降级使用本地缓存并返回 0
//   node sync-data.mjs --from-dir <目录> # 从本地缓存的 app.js + lang-zh.js 提取

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, 'src');
const OUT_JSON = path.join(OUT_DIR, 'game-data.json');
const DATA_DIR = path.join(__dirname, 'data');
const CACHE_META = path.join(DATA_DIR, 'meta.json');
const CACHE_APP = path.join(DATA_DIR, 'live-app.js');
const CACHE_ZH = path.join(DATA_DIR, 'live-lang-zh.js');
const BOOT_URL = 'https://pokecatch-online.app/boot.js';

function readMeta() {
  try {
    if (fs.existsSync(CACHE_META)) {
      return JSON.parse(fs.readFileSync(CACHE_META, 'utf8'));
    }
  } catch {}
  return null;
}

function hasCompleteCache() {
  return fs.existsSync(CACHE_APP) && fs.existsSync(CACHE_ZH) && fs.existsSync(OUT_JSON);
}

async function fetchText(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

async function checkRemoteBoot(prevMeta, force = false) {
  const headers = {};
  if (!force && prevMeta?.bootEtag) {
    headers['If-None-Match'] = prevMeta.bootEtag;
  }
  const res = await fetch(BOOT_URL, { headers, signal: AbortSignal.timeout(30000) });
  if (res.status === 304) {
    await res.body?.cancel().catch(() => {});
    return { notModified: true, build: prevMeta.build, appUrl: prevMeta.appUrl, zhUrl: prevMeta.zhUrl, etag: prevMeta.bootEtag };
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`HTTP ${res.status} for ${BOOT_URL}`);
  }
  const boot = await res.text();
  const build = /window\.BUILD="([^"]+)"/.exec(boot)?.[1] || 'unknown';
  const appUrl = /js:"(https:\/\/[^"]+app\.[^"]+\.js)"/.exec(boot)?.[1];
  const zhUrl = /"zh-Hans":\["(https:\/\/[^"]+lang-zh-Hans\.[^"]+\.js)"\]/.exec(boot)?.[1];
  if (!appUrl || !zhUrl) throw new Error('未能从 boot.js 解析出 app.js 或 lang-zh-Hans.js 地址');
  return { notModified: false, build, appUrl, zhUrl, etag: res.headers.get('etag') || null };
}

function extractLatestChangelog(appCode, G) {
  const fromG = Array.isArray(G?.CHANGELOG) ? G.CHANGELOG[0] : null;
  if (fromG?.title) {
    return { date: fromG.date || null, title: fromG.title };
  }
  const m = /CHANGELOG\s*=\s*\[\s*\{date:"([^"]+)",title:"([^"]+)"/.exec(appCode);
  if (m) {
    return { date: m[1], title: m[2] };
  }
  return { date: null, title: null };
}

async function loadBundles({ force = false, checkOnly = false } = {}) {
  const idx = process.argv.indexOf('--from-dir');
  if (idx >= 0 && process.argv[idx + 1]) {
    const dir = process.argv[idx + 1];
    let build = 'local-cache';
    const bootPath = path.join(dir, 'boot.js');
    if (fs.existsSync(bootPath)) {
      build = /window\.BUILD="([^"]+)"/.exec(fs.readFileSync(bootPath, 'utf8'))?.[1] || build;
    }
    return {
      upToDate: false,
      fromDir: true,
      build,
      appCode: fs.readFileSync(path.join(dir, 'app.js'), 'utf8'),
      zhCode: fs.readFileSync(path.join(dir, 'lang-zh.js'), 'utf8'),
    };
  }

  const args = new Set(process.argv.slice(2));
  const localOnly = args.has('--local');
  if (localOnly) {
    if (!fs.existsSync(CACHE_APP) || !fs.existsSync(CACHE_ZH)) {
      throw new Error('--local 需要本地已存在 data/live-app.js 与 data/live-lang-zh.js');
    }
    const prevMeta = readMeta();
    return {
      upToDate: false,
      fromDir: false,
      localOnly: true,
      prevMeta,
      remote: prevMeta ? {
        appUrl: prevMeta.appUrl,
        zhUrl: prevMeta.zhUrl,
        etag: prevMeta.bootEtag || null,
      } : null,
      build: prevMeta?.build || 'local-cache',
      appCode: fs.readFileSync(CACHE_APP, 'utf8'),
      zhCode: fs.readFileSync(CACHE_ZH, 'utf8'),
    };
  }

  const prevMeta = readMeta();
  const cacheReady = hasCompleteCache();
  const remote = await checkRemoteBoot(prevMeta, force);
  const sameVersion =
    cacheReady &&
    prevMeta &&
    (remote.notModified ||
      (prevMeta.build === remote.build && prevMeta.appUrl === remote.appUrl && prevMeta.zhUrl === remote.zhUrl));

  if (!force && sameVersion) {
    return { upToDate: true, prevMeta, remote };
  }

  if (checkOnly) {
    return { upToDate: false, checkOnly: true, prevMeta, remote };
  }

  const needApp = force || !fs.existsSync(CACHE_APP) || prevMeta?.appUrl !== remote.appUrl;
  const needZh = force || !fs.existsSync(CACHE_ZH) || prevMeta?.zhUrl !== remote.zhUrl;
  console.log(
    `[sync] 检测到更新: ${prevMeta?.build || 'none'} -> ${remote.build}\n` +
    `  app: ${remote.appUrl} (${needApp ? '下载' : '复用本地缓存'})\n` +
    `  zh : ${remote.zhUrl} (${needZh ? '下载' : '复用本地缓存'})`
  );
  const [appCode, zhCode] = await Promise.all([
    needApp ? fetchText(remote.appUrl) : Promise.resolve(fs.readFileSync(CACHE_APP, 'utf8')),
    needZh ? fetchText(remote.zhUrl) : Promise.resolve(fs.readFileSync(CACHE_ZH, 'utf8')),
  ]);
  return { upToDate: false, fromDir: false, prevMeta, remote, build: remote.build, appCode, zhCode };
}

function createSandbox() {
  const store = new Map();
  const noop = () => {};
  const fakeEl = () => ({
    style: {},
    dataset: {},
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    setAttribute: noop,
    getAttribute: () => null,
    appendChild: noop,
    addEventListener: noop,
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  const win = {
    location: { origin: 'https://pokecatch-online.app', hostname: 'pokecatch-online.app', href: 'https://pokecatch-online.app/', search: '', hash: '' },
    navigator: { languages: ['zh-Hans'], language: 'zh-Hans', userAgent: 'node' },
    LANG_PICK: { pref: 'zh-Hans', lang: 'zh-Hans', LANGS: ['fr', 'en', 'es', 'de', 'zh-Hans', 'zh-Hant', 'ko', 'ja'] },
    I18N: {},
    I18N_DATA: {},
    addEventListener: noop,
    removeEventListener: noop,
    dispatchEvent: noop,
    setTimeout: () => 0,
    clearTimeout: noop,
    setInterval: () => 0,
    clearInterval: noop,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop }),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
      key: (i) => [...store.keys()][i] ?? null,
      get length() { return store.size; },
    },
    CustomEvent: class CustomEvent { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
    Node: class Node {},
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    MutationObserver: class MutationObserver { constructor() {} observe() {} disconnect() {} },
    document: {
      documentElement: fakeEl(),
      head: fakeEl(),
      body: fakeEl(),
      hidden: false,
      readyState: 'complete',
      createElement: fakeEl,
      createTreeWalker: () => ({ nextNode: () => null }),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: noop,
    },
    console,
    performance: { now: () => win.__now },
    __now: Date.now(),
    AbortController,
    URL,
    fetch: () => Promise.reject(new Error('sandbox-offline')),
    BroadcastChannel: class BroadcastChannel { constructor() {} postMessage() {} close() {} addEventListener() {} },
    Math: Object.create(Math),
    Date,
    Intl,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Promise,
    Error,
    TypeError,
    Proxy,
    Reflect,
    Symbol,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;
  return win;
}

export function runGameCoreInSandbox(appCode, zhCode) {
  const m = /,([A-Za-z_$][\w$]*)\.Sfx=/.exec(appCode);
  if (!m) throw new Error('在 app.js 中未找到 ",<ns>.Sfx=" 边界');
  const cut = m.index;
  const ns = m[1];
  const coreSlice = appCode.slice(0, cut) + `;window.__G=${ns};})();`;
  const sandbox = createSandbox();
  const ctx = vm.createContext(sandbox);
  vm.runInContext(zhCode, ctx, { filename: 'lang-zh.js' });
  vm.runInContext(coreSlice, ctx, { filename: 'app-core.js' });
  return { G: ctx.window.__G, win: ctx.window };
}

function extractWorldTradeMeta(appCode, G) {
  const C = G.CONFIG;
  if (!C.WORLD_TRADE) return null;

  // 从 appCode 精确解析 WORLD_POP 与 WORLD_SHINY（两者位于 Sfx 之后，故不经过 runGameCoreInSandbox）
  let worldPop = {};
  const popMatch = /\.WORLD_POP=(\{[^}]*\})/.exec(appCode);
  if (popMatch) {
    worldPop = vm.runInNewContext(`(${popMatch[1]})`);
  }
  let worldShiny = '';
  const shMatch = /\.WORLD_SHINY="([^"]*)"/.exec(appCode);
  if (shMatch) {
    worldShiny = shMatch[1];
  }

  // 按 WorldTrade.mt() + G(N) 原公式预计算基础价值分（与实机 WorldTrade.score(id) 逐位一致）
  const baseOf = (id) => G.FORMS?.baseOf?.(id) ?? id;
  const maxRate = {};
  for (const hab of Object.values(G.HABITATS || {})) {
    const base = hab.base || {};
    const variants = [
      base,
      ...Object.entries(hab)
        .filter(([k]) => k !== 'base' && k !== 'lv' && !k.startsWith('quest:'))
        .map(([, v]) => ({ ...base, ...v })),
    ];
    for (const pool of variants) {
      let total = 0;
      for (const w of Object.values(pool)) total += w;
      if (total > 0) {
        for (const [sid, w] of Object.entries(pool)) {
          const bid = baseOf(+sid);
          if (w > 0) maxRate[bid] = Math.max(maxRate[bid] || 0, (100 * w) / total);
        }
      }
    }
  }
  const prevo = {};
  const dexMap = G.Game?.DEX || Object.fromEntries((G.POKEDEX || []).map((p) => [p.id, p]));
  for (const [fromId, evos] of Object.entries(G.EVOLUTIONS || {})) {
    for (const e of evos) {
      if (dexMap[e.to] && prevo[e.to] == null) prevo[e.to] = +fromId;
    }
  }
  const baseScores = {};
  for (const p of G.POKEDEX || []) {
    if (!p || p.id >= 10000) continue;
    const bid = baseOf(p.id);
    const spec = dexMap[bid];
    if (!spec) continue;
    let rate = maxRate[bid] || 0;
    let stage = 0;
    let root = bid;
    for (let cur = prevo[bid]; cur != null; cur = prevo[cur]) {
      rate = Math.max(rate, maxRate[cur] || 0);
      if (!dexMap[cur]?.baby) stage++;
      root = cur;
    }
    const bst = Object.values(spec.stats).reduce((a, b) => a + b, 0);
    const sc = (bst / 450) * Math.sqrt(12 / Math.min(40, Math.max(1, rate || 1))) * (1 + 0.2 * stage) * (worldPop[root] ?? 1);
    baseScores[bid] = Number(sc.toFixed(6));
  }

  const lastRegObj = (G.STORY?.REGIONS || [])
    .filter((r) => r.key && r.dex && !r.wip && G.STORY.firstChapterOf(r.key) >= 0)
    .at(-1);
  const lastReg = lastRegObj?.key || 'kalos';

  return {
    config: C.WORLD_TRADE,
    online: {
      QUEST: C.ONLINE_TRADE?.QUEST || [],
      NO_SHINY: C.ONLINE_TRADE?.NO_SHINY || [],
    },
    worldPop,
    worldShiny,
    lastReg,
    lastRegSince: lastRegObj?.since || null,
    baseScores,
  };
}

function extractGameData(G, win, build, appCode = '') {
  const C = G.CONFIG;
  const zhUi = win.I18N?.['zh-Hans'] || {};
  const zhData = win.I18N_DATA?.['zh-Hans'] || {};
  const t = (s) => (s && zhUi[s]) || s || '';

  // 1. 图鉴（含所有形态、超级进化/原始回归与特殊宝可梦，保留游戏自身算好的 learnAll）
  const pokedex = {};
  const formById = new Map((G.FORMS?.LIST || []).map((f) => [f.id, f]));
  const noEggSet = new Set(C.PENSION?.NO_EGG || []);
  for (const mon of G.POKEDEX) {
    const fInfo = formById.get(mon.id);
    const baseId = G.FORMS?.baseOf?.(mon.id) ?? mon.id;
    const isMega = !!(fInfo?.mega || mon.mega || G.FORMS?.isMega?.(mon.id));
    let displayName = mon.name;
    // 确保中文名称与形态/超级进化标签清晰
    const baseZh = zhData.pokemon?.[baseId]?.[0];
    if (isMega && baseZh) {
      if (fInfo?.tag === 'P' || /primal/i.test(fInfo?.slug || '')) {
        displayName = `原始${baseZh}`;
      } else if (/-x$/i.test(fInfo?.slug || '')) {
        displayName = `超级${baseZh} X`;
      } else if (/-y$/i.test(fInfo?.slug || '')) {
        displayName = `超级${baseZh} Y`;
      } else {
        displayName = `超级${baseZh}`;
      }
    } else if (fInfo && baseZh) {
      const formLabel = t(fInfo.form) || fInfo.form;
      displayName = `${baseZh}（${formLabel}）`;
    } else if (zhData.pokemon?.[mon.id]?.[0]) {
      displayName = zhData.pokemon[mon.id][0];
    } else if (mon.id === 90025) {
      displayName = '皮卡丘（帽）';
    } else if (mon.id === 90125) {
      displayName = t('Pikachu de Noël') || '圣诞皮卡丘';
    } else if (mon.id > 20100 && mon.id < 20200) {
      displayName = mon.name;
    }
    const singleKey = G.FORMS?.single?.(mon.id) || null;
    const gemKey0 = typeof G.Underground?.gemKeys === 'function' ? G.Underground.gemKeys(mon.id)?.[0] : null;
    const gemTier = gemKey0 != null && typeof G.Underground?.gemTier === 'function'
      ? G.Underground.gemTier(gemKey0)
      : (typeof G.Game?.tierIndex === 'function' ? Math.min(4, G.Game.tierIndex(mon.id)) : (isMega ? 4 : (mon.legendary || mon.mythical ? 3 : 1)));
    // v0.6.21: 异色 Mega 归属原物种地区（用于地区异色图鉴加成）
    const regKey = typeof G.Game?.regionOfDex === 'function' ? G.Game.regionOfDex(isMega ? baseId : mon.id) : null;
    pokedex[mon.id] = {
      id: mon.id,
      num: mon.num ?? baseId,
      base: baseId,
      name: displayName,
      types: [...mon.types],
      stats: { ...mon.stats },
      legend: !!(mon.legendary || mon.mythical),
      mega: isMega,
      unique: !!mon.unique,
      baby: !!mon.baby,
      ...(G.SPECIALS?.noShiny?.(mon.id) ? { noShiny: true } : {}),
      region: regKey || null,
      tier: Math.max(0, Math.min(4, gemTier)),
      noEgg: !!(mon.legendary || mon.mythical || mon.unique || isMega || noEggSet.has(mon.id) || noEggSet.has(baseId)),
      single: singleKey,
      // 只保留 [lv, moveKey] 二元组以减小体积
      learnAll: (mon.learnAll || []).map(([lv, mv]) => [lv, mv]),
    };
  }

  // 2. 技能
  const moves = {};
  for (const [key, mv] of Object.entries(G.MOVES)) {
    moves[key] = {
      key,
      name: zhData.moves?.[key] || t(mv.name) || mv.name || key,
      type: mv.type,
      cat: mv.cat,
      power: mv.power || 0,
      acc: mv.acc || 100,
    };
  }

  // 3. 属性中文与颜色
  const types = {};
  for (const [k, info] of Object.entries(G.TYPES || {})) {
    types[k] = {
      key: k,
      name: t(info.fr || info.name) || info.fr || info.name || k,
      color: info.color || '#888',
    };
  }

  // 4. 天气
  const weatherTypes = {};
  for (const [k, info] of Object.entries(C.WEATHER?.TYPES || {})) {
    weatherTypes[k] = {
      key: k,
      name: t(info.name) || info.name || k,
      icon: info.icon || '',
      damage: info.damage ? { ...info.damage } : {},
    };
  }

  // 5. 异常状态（动态探测全 18 属性免疫表，自动同步如 v0.6.30 电系免疫麻痹等更新）
  const typeSampleId = {};
  for (const mon of G.POKEDEX) {
    if (mon.types?.length === 1 && !typeSampleId[mon.types[0]]) typeSampleId[mon.types[0]] = mon.id;
  }
  const detectedImmune = {};
  for (const stKey of ['burn', 'poison', 'freeze', 'paralysis', 'sleep', 'confusion']) {
    const imm = [];
    if (typeof G.STATUS?.canGet === 'function') {
      for (const tp of Object.keys(G.TYPES || {})) {
        const sid = typeSampleId[tp];
        if (sid && !G.STATUS.canGet({ id: sid }, stKey)) imm.push(tp);
      }
    }
    detectedImmune[stKey] = imm;
  }
  const status = {
    moves: { ...G.STATUS.MOVES },
    immune: {
      burn: detectedImmune.burn.length ? detectedImmune.burn : ['fire'],
      poison: detectedImmune.poison.length ? detectedImmune.poison : ['poison', 'steel'],
      freeze: detectedImmune.freeze.length ? detectedImmune.freeze : ['ice'],
      paralysis: detectedImmune.paralysis.length ? detectedImmune.paralysis : ['electric'],
      sleep: detectedImmune.sleep,
      confusion: detectedImmune.confusion,
    },
    cap: { status: 75, damaging: 30, signature: 75 },
    signature: ['spore', 'sacred-fire', 'nuzzle', 'zap-cannon', 'inferno', 'dynamic-punch'],
    fx: C.STATUS_FX,
    bossStatus: C.BOSS_STATUS,
    resist: C.STATUS_RESIST,
    fullPara: C.FULL_PARA_CHANCE,
    thaw: C.THAW_CHANCE,
    confSelfHit: C.CONFUSION_SELF_HIT,
    moveChance: C.STATUS_MOVE_CHANCE,
    sure: C.STATUS_SURE,
    teamWeights: C.STATUS_TEAM,
    paraCost: C.STATUS_PARA_COST,
  };

  // 6. 性格 / 味道
  const tastes = {
    max: C.TASTES.MAX,
    cap: C.TASTES.CAP,
    lin: C.TASTES.LIN,
    like0: C.TASTES.LIKE0,
    dis0: C.TASTES.DIS0,
    raised: C.TASTES.RAISED,
    order: [...G.TASTES.ORDER],
    flavors: { ...G.TASTES.FLAVOR },
    natures: Object.fromEntries(
      Object.entries(G.TASTES.NATURE).map(([up, row]) => [
        up,
        Object.fromEntries(Object.entries(row).map(([dn, frName]) => [dn, t(frName) || frName])),
      ])
    ),
  };

  // 7. 地区名称与异色图鉴计入物种（用于 v0.6.0 地区异色图鉴 +0%~+20% 能力加成）
  const questSet = new Set(C.ONLINE_TRADE?.QUEST || []);
  const regions = (G.STORY?.REGIONS || []).map((r) => ({
    key: r.key,
    name: t(r.name) || r.name || r.key,
    dex: r.dex ? [...r.dex] : null,
    shinyDexIds: r.dex
      ? G.POKEDEX.filter((fe) => fe.id >= r.dex[0] && fe.id <= r.dex[1] && !fe.legendary && !fe.mythical && !questSet.has(fe.id)).map((fe) => fe.id)
      : [],
  }));
  const maxMainDex = Math.max(649, ...regions.map((r) => r.dex?.[1] || 0));

  // 8. 全部神兽区域 + 游走神兽 + 传说超级团体战首领 + 精英参数
  const megaRaidIds = [71501, 71502, 73801, 73811, 73821, 73831, 73841, 77191];
  const megaRaidZones = megaRaidIds.map((id) => G.LegendZones.get?.(id)).filter(Boolean);
  const rawZones = [...(G.LegendZones.ZONES || []), ...(G.LegendZones.ROAM_ZONES || []), ...megaRaidZones];
  const worldBoss = G.LegendZones.get?.(493);
  if (worldBoss) rawZones.push(worldBoss);

  const bosses = [];
  const seenKeys = new Set();
  for (const z of rawZones) {
    const foeIds = Array.isArray(z.forms) && z.forms.length ? z.forms : [z.id];
    for (const foeId of foeIds) {
      const key = `${z.id}:${foeId}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const baseKnobs = G.LegendZones.knobs(z.id, foeId);
      const eliteTiers = {};
      let chromaKnobs = null;
      if (!z.noElite && !z.wb) {
        for (const tier of C.ELITE.TIERS) {
          eliteTiers[tier] = G.LegendZones.eliteKnobs(z.id, foeId, tier);
        }
        chromaKnobs = G.LegendZones.eliteKnobs(z.id, foeId, 5, true);
      }
      const monInfo = pokedex[foeId];
      bosses.push({
        key,
        zoneId: z.id,
        foeId,
        name: monInfo?.name || `#${foeId}`,
        zoneName: t(z.zone) || z.zone || '',
        region: z.region || 'kanto',
        level: z.level || C.MAX_LEVEL,
        hp: baseKnobs.hp ?? C.LEGEND_ZONE.HP,
        power: baseKnobs.power ?? C.LEGEND_ZONE.POWER,
        eliteP: G.LegendZones.ELITE_P?.[z.id] ?? 1,
        eliteKnobs: eliteTiers,
        chromaKnobs,
        weather: 'weather' in z ? z.weather : null,
        weatherDamage: z.weatherDamage ? { ...z.weatherDamage } : null,
        when: z.when || null,
        moon: z.moon || null,
        counter: z.counter || null,
        burst: z.burst || null,
        roam: !!z.roam,
        mega: !!z.mega,
        noElite: !!(z.noElite || z.wb),
        wb: !!z.wb,
      });
    }
  }

  // 8b. 全部精英联盟（5 大地区 × 5~6 名天王/冠军）
  const leagues = [];
  for (const r of G.STORY?.REGIONS || []) {
    if (!r.key) continue;
    const chs = G.STORY.chaptersOf(r.key).filter((ch) => G.STORY.CHAPTERS[ch].league);
    if (!chs.length) continue;
    const members = [];
    for (const ch of chs) {
      const steps = G.STORY.CHAPTERS[ch].steps || [];
      const gym = steps.find((s) => s.kind === 'gym');
      if (!gym) continue;
      const dayTeam = (gym.team || []).map(([id]) => id);
      const nightTeam = gym.atNight?.team ? gym.atNight.team.map(([id]) => id) : null;
      members.push({
        ch,
        leader: t(gym.leader) || gym.leader,
        leaderRaw: gym.leader,
        type: gym.type || null,
        champion: !!gym.champion,
        double: !!gym.double,
        power: gym.power || 1,
        hasHealBefore: steps.some((s) => s.kind === 'heal'),
        team: dayTeam,
        nightTeam,
      });
    }
    if (members.length) {
      leagues.push({
        key: `league:${r.key}`,
        region: r.key,
        name: `${t(r.name) || r.name} 精英联盟`,
        regionName: t(r.name) || r.name,
        members,
      });
    }
  }

  // 8c. 地下通道、糖果工厂、方块首领配置与池子
  const U = C.UNDERGROUND;
  const undergroundThemes = (U.THEMES || []).map((th) => {
    const filterPool = (lo, hi) =>
      G.POKEDEX.filter((it) =>
        it.id >= lo && it.id <= hi &&
        !it.legendary && !it.mythical && !it.baby && !it.unique &&
        it.types.some((tp) => th.types.includes(tp)) &&
        !(G.EVOLUTIONS[it.id] || []).some((ev) => ev.to <= hi && G.Game.DEX[ev.to])
      ).map((it) => it.id);
    const wild = filterPool(1, maxMainDex);
    const bst = (id) => Object.values(G.Game.DEX[id].stats).reduce((a, b) => a + b, 0);
    const guard = filterPool(387, 493).sort((a, b) => bst(b) - bst(a)).slice(0, U.GUARD_POOL);
    return {
      key: th.key,
      name: t(th.name) || th.name,
      types: [...th.types],
      wild: wild.length ? wild : guard,
      guard: guard.length ? guard : wild,
    };
  });

  // 预计算地下通道各层数档位（v0.6.401+ 含 250F+，支持守护者独立权重 .g）每层的真实期望掉落
  const bandEv = U.LOOT.BANDS.map((minFloor, b) => {
    const wOf = (x, isGuard) => (isGuard && x.g ? x.g[b] : x.w[b]) || 0;
    const wallItems = U.LOOT.ITEMS.filter((x) => wOf(x, false) > 0);
    const guardItems = U.LOOT.ITEMS.filter((x) => x.guard && wOf(x, true) > 0);
    const wSum = wallItems.reduce((a, x) => a + wOf(x, false), 0) || 1;
    const gSum = guardItems.reduce((a, x) => a + wOf(x, true), 0) || 1;
    const wp = (id) => { const it = wallItems.find((x) => x.id === id); return it ? wOf(it, false) / wSum : 0; };
    const gp = (id) => { const it = guardItems.find((x) => x.id === id); return it ? wOf(it, true) / gSum : 0; };
    const gEvery = U.GUARD_EVERY || 10;
    const perFloor = (id) => U.LOOT.WALL_ROLLS * wp(id) + (U.LOOT.GUARD_ROLLS * gp(id)) / gEvery;
    const g0 = perFloor('geode0');
    const g1 = perFloor('geode1');
    const g2 = perFloor('geode2');
    const g3 = perFloor('geode3');
    const g4 = perFloor('geode4');
    const shards = U.LOOT.WALL_ROLLS * wp('shards') * U.LOOT.SHARDS[b]
      + (U.LOOT.GUARD_ROLLS * gp('shards') * U.LOOT.SHARDS[b] * U.LOOT.GUARD_MULT + U.LOOT.GUARD_SHARDS[b]) / gEvery;
    const money = U.LOOT.FIGHT[b]
      + U.LOOT.WALL_ROLLS * wp('money') * U.LOOT.MONEY[b]
      + (U.LOOT.GUARD_ROLLS * gp('money') * U.LOOT.MONEY[b] * U.LOOT.GUARD_MULT) / gEvery;
    return {
      minFloor,
      g0, g1, g2, g3, g4,
      shards,
      money,
      starf: perFloor('starf-berry'),
      plate: perFloor('plate'),
      geoVal: g0 * 1 + g1 * 2 + g2 * 4 + g3 * 10 + g4 * 14,
    };
  });

  const underground = {
    TEAM: U.TEAM,
    PER_DAY: U.PER_DAY,
    PER_BOUGHT: U.PER_BOUGHT,
    SLOTS: U.SLOTS,
    LOOT_MULT: U.LOOT_MULT ?? 1,
    FLOORS: U.FLOORS,
    LV0: U.LV0,
    STEP: U.STEP,
    OVER: U.OVER,
    DEEP_FROM: U.DEEP_FROM,
    DEEP_OVER: U.DEEP_OVER,
    DEEP2_FROM: U.DEEP2_FROM,
    DEEP2_OVER: U.DEEP2_OVER,
    FOE_RANKS: U.FOE_RANKS || null,
    EXTRA_FIGHTS: U.EXTRA_FIGHTS || null,
    CAMP: U.CAMP,
    GUARD_EVERY: U.GUARD_EVERY,
    GUARD_MULT: U.GUARD_MULT,
    WALL_MS: U.WALL_MS,
    WALL_FROM: U.WALL_FROM || {},
    WALL_DEEP: U.WALL_DEEP || null,
    WALL_SLOW: U.WALL_SLOW || [1.8, 1.8, 1.2, 1],
    START_FLOORS: [1, ...(U.START_FLOORS || [])],
    START_BONUS: U.START_BONUS || {},
    MEGA_STONES: U.MEGA_STONES || null,
    THEMES: undergroundThemes,
    LOOT: {
      BANDS: U.LOOT.BANDS,
      MONEY: U.LOOT.MONEY,
      FIGHT: U.LOOT.FIGHT,
      SHARDS: U.LOOT.SHARDS,
      GUARD_SHARDS: U.LOOT.GUARD_SHARDS,
      GUARD_MULT: U.LOOT.GUARD_MULT,
      WALL_ROLLS: U.LOOT.WALL_ROLLS,
      GUARD_ROLLS: U.LOOT.GUARD_ROLLS,
    },
    bandEv,
  };

  const CR = C.CANDY_RUN;
  // 确保 sandbox 处于满地区进度，精确读取糖果工厂 18 属性池子与糖果 XP 公式
  G.Game.load();
  const allTypeKeys = Object.keys(G.TYPES || {});
  const candyPools = {};
  for (const tp of allTypeKeys) {
    const baseOk = (it) => it.id <= maxMainDex && !it.legendary && !it.mythical && !it.baby && it.types.includes(tp);
    const finals = G.POKEDEX.filter((it) => baseOk(it) && !(G.EVOLUTIONS[it.id] || []).some((ev) => ev.to <= maxMainDex));
    const list = finals.length >= CR.SIZE ? finals : G.POKEDEX.filter(baseOk);
    candyPools[tp] = list.map((it) => it.id);
  }
  // 预计算各层（每 5 层）的糖果掉落表（5..150 层，100% 调用游戏自身 CandyRun.stepOf）
  const candyStepRewards = {};
  for (let fl = CR.STEP; fl <= 150; fl += CR.STEP) {
    const st = G.CandyRun.stepOf(fl);
    candyStepRewards[fl] = {
      item: st.candy[0],
      qty: st.candy[1],
      xpEach: C.EXP_CANDIES[st.candy[0]]?.xp || 250000,
      sb: st.sb,
    };
  }
  const candyRun = {
    TEAM: CR.TEAM,
    SIZE: CR.SIZE,
    CURVE: CR.CURVE,
    RANK_FROM: CR.RANK_FROM,
    RANK_EVERY: CR.RANK_EVERY,
    OVER_AFTER: CR.OVER_AFTER,
    CAMP: CR.CAMP,
    STEP: CR.STEP,
    SB_N: CR.SB_N,
    SB_AT: CR.SB_AT,
    SB_EVERY: CR.SB_EVERY,
    SB_DAY: CR.SB_DAY,
    DOUBLE_CHANCE: C.DOUBLE_CHANCE,
    pools: candyPools,
    stepRewards: candyStepRewards,
  };

  const BB = C.BLOC_BOSS;
  const blocBoss = {
    TEAM: BB.TEAM,
    RIPOSTE_S: BB.RIPOSTE_S,
    HIT_S: BB.HIT_S,
    SPECIAL_S: BB.SPECIAL_S,
    SPECIAL_X: BB.SPECIAL_X,
    BOSS_S: BB.BOSS_S,
    SPREAD_X: BB.SPREAD_X,
    LIKE: BB.LIKE,
    BST: BB.BST,
    HP_K: BB.HP_K,
    TEAM_K: BB.TEAM_K,
    BOSS_K: BB.BOSS_K,
    STEPS: BB.STEPS,
    MULTI: BB.MULTI,
    BOSSES: BB.BOSSES,
    MOVES: BB.MOVES,
    SPREAD: BB.SPREAD,
  };

  // 9. 进化链（为后续“推荐养成”功能预留完整数据）与超级石映射（用于自由拆装超级石模拟）
  const evolutions = {};
  for (const [fromId, list] of Object.entries(G.EVOLUTIONS || {})) {
    evolutions[fromId] = list.map((e) => ({
      to: e.to,
      level: e.level || null,
      item: e.item || null,
      party: e.party || null,
    }));
  }
  const megaGems = (G.MEGA_GEMS || []).map((g) => ({
    key: g.key,
    mega: g.mega,
    base: G.FORMS?.baseOf?.(g.mega) ?? g.mega,
  }));

  // 提取世界交换（WorldTrade）参数、热度表与预计算基础价值分
  const worldTrade = appCode ? extractWorldTradeMeta(appCode, G) : null;

  return {
    meta: {
      build,
      syncedAt: new Date().toISOString(),
      source: 'https://pokecatch-online.app/',
    },
    config: {
      TEAM_SIZE: C.TEAM_SIZE,
      MAX_LEVEL: C.MAX_LEVEL,
      SHINY_STAT_BONUS: C.SHINY_STAT_BONUS,
      ARCEUS_FORM_STAT: C.ARCEUS_FORM_STAT ?? 0.01,
      ARCEUS_ALL_STAT: C.ARCEUS_ALL_STAT ?? 0.2,
      SHINY_DEX: C.SHINY_DEX || { ON: false, MAX: 0.2, STEPS: 10 },
      RANK_MAX: C.UNDERGROUND.RANK_MAX,
      RANK_STAT: C.UNDERGROUND.RANK_STAT,
      HP_LEVEL_SCALE: C.HP_LEVEL_SCALE,
      HP_LEVEL_MAX: C.HP_LEVEL_MAX,
      HP_BOOST: C.HP_BOOST,
      LEVEL_GAP: C.LEVEL_GAP,
      CRIT_CHANCE: C.CRIT_CHANCE,
      CRIT_MULT: C.CRIT_MULT,
      TYPE_EFF_MAX: C.TYPE_EFF_MAX,
      TYPE_EFF_MIN: C.TYPE_EFF_MIN,
      ACC_CURVE: C.ACC_CURVE,
      MULTI_HIT: C.MULTI_HIT,
      MULTI_HIT_ODDS: C.MULTI_HIT_ODDS,
      POWER_IF: C.POWER_IF || {},
      POWER_HP: C.POWER_HP || {},
      MOVE_POWER_OVERRIDES: C.MOVE_POWER_OVERRIDES,
      SIGNATURE_POWER: C.SIGNATURE_POWER,
      MOVE_BLACKLIST: C.MOVE_BLACKLIST,
      DRAIN: C.DRAIN || {},
      ENEMY_DAMAGE: C.ENEMY_DAMAGE,
      ENEMY_HP_PER_ALLY: C.ENEMY_HP_PER_ALLY,
      GYM_DAMAGE: C.GYM_DAMAGE,
      GYM_HP_MULT: C.GYM_HP_MULT,
      GYM_TEAM_EXP: C.GYM_TEAM_EXP,
      LEGEND_ZONE: C.LEGEND_ZONE,
      ELITE: {
        TIERS: C.ELITE.TIERS,
        OVER: C.ELITE.OVER ?? 0,
        REWORK_AT: C.ELITE.REWORK_AT || null,
        HURT: C.ELITE.HURT,
        RESIST: C.ELITE.RESIST,
        HP: C.ELITE.HP,
        POWER: C.ELITE.POWER,
        LEGENDS: C.ELITE.LEGENDS,
        LEAGUE: C.ELITE.LEAGUE,
        REWARDS: C.ELITE.REWARDS || null,
        MEGA_REWARDS: C.MEGA_RAID?.REWARDS || null,
        CHROMA: C.ELITE.CHROMA || null,
      },
      STALL_ROUNDS: C.STALL_ROUNDS,
      MAX_ROUNDS: C.MAX_ROUNDS,
      TEAM_APART: C.TEAM_APART || [],
      NIGHT_DAMAGE: C.NIGHT_DAMAGE || {},
    },
    types,
    typeChart: G.TYPE_CHART,
    weather: weatherTypes,
    status,
    tastes,
    regions,
    bosses,
    leagues,
    underground,
    candyRun,
    blocBoss,
    tower: {
      SIZE: C.TOWER.SIZE,
      MARGIN: C.TOWER.MARGIN,
      ABOVE: C.TOWER.ABOVE ?? null,
      LEVEL_START: C.TOWER.LEVEL_START,
      LEVEL_STEP: C.TOWER.LEVEL_STEP,
      LEVEL_MAX: C.TOWER.LEVEL_MAX,
      BP_FLOOR: C.TOWER.BP_FLOOR,
      BP_BOSS: C.TOWER.BP_BOSS,
      RANKS: C.TOWER.RANKS,
      SHINY: C.TOWER?.SHINY || { FLOORS: [201, 211, 221], STAT: 15 },
      THEME_FLOORS: C.TOWER.THEME_FLOORS,
      BOSS_EVERY: C.TOWER.BOSS_EVERY,
      BOSS_LEVEL: C.TOWER.BOSS_LEVEL,
      BOSS_TOP: C.TOWER.BOSS_TOP,
      MAX_DEX: C.TOWER.MAX_DEX,
      STEPS: {
        EVERY: C.TOWER.STEPS.EVERY,
        BP: C.TOWER.STEPS.BP,
        EGGS: C.TOWER.STEPS.EGGS,
        FRAME: C.TOWER.STEPS.FRAME,
        GOLD: C.TOWER.STEPS.GOLD,
        TOP: C.TOWER.STEPS.TOP,
      },
      TYPES_ORDER: ['normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'],
    },
    pokedex,
    moves,
    evolutions,
    megaGems,
    worldTrade,
  };
}

// 仅当直接运行本脚本时执行
async function runCli() {
  const args = new Set(process.argv.slice(2));
  const force = args.has('--force');
  const checkOnly = args.has('--check');
  const autoBuild = args.has('--build');
  const allowOffline = args.has('--allow-offline');

  let result;
  try {
    result = await loadBundles({ force, checkOnly });
  } catch (err) {
    if (allowOffline && hasCompleteCache()) {
      const args = new Set(process.argv.slice(2));
  const localOnly = args.has('--local');
  if (localOnly) {
    if (!fs.existsSync(CACHE_APP) || !fs.existsSync(CACHE_ZH)) {
      throw new Error('--local 需要本地已存在 data/live-app.js 与 data/live-lang-zh.js');
    }
    const prevMeta = readMeta();
    return {
      upToDate: false,
      fromDir: false,
      localOnly: true,
      prevMeta,
      remote: prevMeta ? {
        appUrl: prevMeta.appUrl,
        zhUrl: prevMeta.zhUrl,
        etag: prevMeta.bootEtag || null,
      } : null,
      build: prevMeta?.build || 'local-cache',
      appCode: fs.readFileSync(CACHE_APP, 'utf8'),
      zhCode: fs.readFileSync(CACHE_ZH, 'utf8'),
    };
  }

  const prevMeta = readMeta();
      console.warn(
        `[sync] 网络检查失败（${err.message}），降级使用本地缓存 (BUILD=${prevMeta?.build || 'unknown'})`
      );
      return;
    }
    throw err;
  }

  if (result.upToDate) {
    const m = result.prevMeta;
    const verText = m?.gameVersion ? ` / ${m.gameVersion}` : '';
    console.log(`[sync] UP_TO_DATE: 已是最新 (BUILD=${m.build}${verText})，跳过下载，直接使用本地缓存。`);
    return;
  }

  if (result.checkOnly) {
    console.log(
      `[sync] UPDATE_AVAILABLE: 检测到新版本 (${result.prevMeta?.build || 'none'} -> ${result.remote.build})，` +
      `请运行 node sync-data.mjs --build 同步。`
    );
    return;
  }

  const { build, appCode, zhCode, fromDir, localOnly, prevMeta, remote } = result;
  const { G, win } = runGameCoreInSandbox(appCode, zhCode);
  const latestLog = extractLatestChangelog(appCode, G);
  const verMatch = latestLog.title?.match(/v\d+\.\d+(?:\.\d+)?/i);
  const gameVersion = verMatch ? verMatch[0] : prevMeta?.gameVersion || null;
  const data = extractGameData(G, win, build, appCode);
  if (gameVersion) data.meta.version = gameVersion;
  if (latestLog.date) data.meta.changelogDate = latestLog.date;

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(data));

  if (!fromDir && !localOnly) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CACHE_APP, appCode, 'utf8');
    fs.writeFileSync(CACHE_ZH, zhCode, 'utf8');

    const counts = {
      pokedex: Object.keys(data.pokedex).length,
      moves: Object.keys(data.moves).length,
      bosses: data.bosses.length,
      leagues: data.leagues.length,
    };
    const nextMeta = {
      build,
      gameVersion,
      changelogDate: latestLog.date,
      changelogTitle: latestLog.title,
      appUrl: remote.appUrl,
      zhUrl: remote.zhUrl,
      bootEtag: remote.etag,
      syncedAt: new Date().toISOString(),
      prevBuild: prevMeta?.build && prevMeta.build !== build ? prevMeta.build : prevMeta?.prevBuild || null,
      counts,
    };
    fs.writeFileSync(CACHE_META, JSON.stringify(nextMeta, null, 2) + '\n', 'utf8');

    const kb = (fs.statSync(OUT_JSON).size / 1024).toFixed(1);
    const verInfo = nextMeta.gameVersion ? ` (${nextMeta.gameVersion})` : '';
    console.log(
      `[sync] UPDATED: 已同步至 BUILD=${build}${verInfo}，已更新 data/live-app.js、data/live-lang-zh.js、data/meta.json 与 src/game-data.json (${kb} KB)\n` +
      `  图鉴: ${counts.pokedex} 条 | 技能: ${counts.moves} 条 | 神兽战: ${counts.bosses} 个 | 精英联盟: ${counts.leagues} 个` +
      (nextMeta.changelogTitle ? `\n  最新更新日志: [${nextMeta.changelogDate || ''}] ${nextMeta.changelogTitle}` : '')
    );
  } else {
    const kb = (fs.statSync(OUT_JSON).size / 1024).toFixed(1);
    console.log(
      `[sync] 完成！已写入 ${OUT_JSON} (${kb} KB)\n` +
      `  图鉴: ${Object.keys(data.pokedex).length} 条 | 技能: ${Object.keys(data.moves).length} 条 | 神兽战: ${data.bosses.length} 个 | 精英联盟: ${data.leagues.length} 个`
    );
  }

  if (autoBuild) {
    await import('./build.mjs');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runCli();
}
