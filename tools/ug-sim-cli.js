#!/usr/bin/env node
/**
 * Poké'Catch 地下通道（Underground）快速模拟与配队寻优轮子（零依赖）
 * 自动加载项目根目录 index.html 中内嵌的最新 PC_GAME_DATA / PCBossEngine / PCModes，
 * 后续模拟器同步新版本后无需改动本脚本即可直接跑新版本数据。
 *
 * CLI 用法示例：
 *   node ug-sim-cli.js --mode eval --theme flooded --team 64602,483,644 --rank 5 --shiny 0.2 --runs 30
 *   node ug-sim-cli.js --mode eval --theme galleries --team 609:ban=overheat,145,639 --rank 5 --shiny 0.2 --runs 30
 *   node ug-sim-cli.js --mode solo --theme volcanic --mega true --rank 5 --shiny 0.2 --top 12 --runs 6
 *   node ug-sim-cli.js --mode best --theme crystal --mega true --rank 5 --shiny 0.2 --runs 20 --exclude 64602,483,644
 *   node ug-sim-cli.js --mode themes
 */

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const DEFAULT_HTML = path.resolve(__dirname, "..", "index.html");

function loadEngine(htmlPath = DEFAULT_HTML) {
  const html = fs.readFileSync(htmlPath, "utf8");
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const sb = {
    console, Math, Date, JSON, Object, Array, Number, String, Boolean, RegExp, Error,
    Map, Set, Promise, performance, parseInt, parseFloat, isNaN, isFinite, NaN, Infinity, undefined,
  };
  sb.window = sb;
  sb.self = sb;
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(scripts[0], sb);
  vm.runInContext(scripts[1], sb);
  vm.runInContext(scripts[2], sb);

  const DATA = sb.PC_GAME_DATA;
  const engine = sb.PCBossEngine.createEngine(DATA);
  const modes = sb.PCModes.createModes(engine);
  const U = DATA.config.UNDERGROUND || DATA.underground;
  const DEX = DATA.pokedex;
  const MOVES = DATA.moves;
  const createRng = sb.PCBossEngine.createRng;
  return { DATA, engine, modes, U, DEX, MOVES, createRng };
}

const isMega = id => id >= 70000 && id < 80000;
const isArceus = id => id === 493 || (id >= 49301 && id <= 49318);
const isGenesect = id => id === 649 || (id >= 64901 && id <= 64904);

function baseSpecies(id) {
  if (id === 64601) return "kyurem-b";
  if (id === 64602) return "kyurem-w";
  if (id === 48701) return "487";
  if (id >= 49300 && id <= 49318) return "493";
  if (id >= 64900 && id <= 64904) return "649";
  if (id >= 70000 && id < 80000) return String(Math.floor((id - 70000) / 10));
  if (id >= 38600 && id <= 38603) return "386";
  if (id >= 49200 && id <= 49201) return "492";
  if (id >= 64100 && id <= 64501) return String(Math.floor(id / 100));
  return String(id);
}

function makeMon(spec, { rank = 5, level = 100, shinyBonus = 0.2 } = {}) {
  const sbVal = spec.shinyBonus ?? (spec.shiny === false ? 0 : shinyBonus);
  return {
    uid: `u_${spec.id}_${Math.random().toString(36).slice(2, 7)}`,
    id: spec.id,
    level: spec.level ?? level,
    rank: spec.rank ?? rank,
    shiny: sbVal > 0,
    _shinyBonus: sbVal,
    ban: spec.ban && spec.ban.length ? spec.ban : undefined,
    taste: spec.taste || undefined,
  };
}

function evalTeam(ctx, themeKey, specs, { runs = 20, startFloor = 150, rank = 5, level = 100, shinyBonus = 0.2, seedBase = 12001 } = {}) {
  let sum = 0, minF = Infinity, maxF = 0;
  for (let i = 0; i < runs; i++) {
    const team = specs.map(s => makeMon(s, { rank, level, shinyBonus }));
    const rng = ctx.createRng(seedBase + i * 1019);
    const f = ctx.modes.simulateUndergroundRun(team, themeKey, { startFloor, rng }).floors;
    sum += f;
    if (f < minF) minF = f;
    if (f > maxF) maxF = f;
  }
  return { avg: sum / runs, min: minF, max: maxF, runs };
}

function buildCandidates(ctx, { includeMega = true, includeStatusBans = true } = {}) {
  const evos = ctx.DATA.evolutions || {};
  const list = [];
  for (const m of Object.values(ctx.DEX)) {
    if (m.baby) continue;
    if (!includeMega && isMega(m.id)) continue;
    if (m.id >= 20101 && m.id <= 20128) continue;
    if (m.id >= 66601 && m.id <= 66620) continue;
    if (m.id >= 67601 && m.id <= 67610) continue;
    const hasEvo = (evos[m.id] || []).some(e => ctx.DEX[e.to]);
    const bst = Object.values(m.stats).reduce((a, b) => a + b, 0);
    if (hasEvo && !m.legend && !isMega(m.id)) continue;
    if (!m.legend && !isMega(m.id) && bst < 470 && ![242, 113, 598, 589, 213, 476, 411, 202].includes(m.id)) continue;
    list.push({ id: m.id, name: m.name, ban: [], tag: "" });

    if (includeStatusBans) {
      const learn = (m.learnAll || []).map(x => x[1]);
      for (const [stMove, stName] of [["inferno", "炼狱"], ["dynamic-punch", "爆裂拳"], ["zap-cannon", "电磁炮"]]) {
        if (!learn.includes(stMove)) continue;
        const stType = ctx.MOVES[stMove]?.type;
        const ban = learn.filter(k => k !== stMove && ctx.MOVES[k] && ctx.engine.movePower(k) > 0 && (ctx.MOVES[k].type === stType || ctx.engine.movePower(k) >= 100));
        if (ban.length) list.push({ id: m.id, name: `${m.name}[保${stName}]`, ban, tag: `保${stName}` });
      }
    }
  }
  return list;
}

function soloRank(ctx, themeKey, { includeMega = true, rank = 5, shinyBonus = 0.2, startFloor = 150, preTop = 18, top = 12, runs = 6, excludeBases = new Set() } = {}) {
  const cands = buildCandidates(ctx, { includeMega }).filter(c => !excludeBases.has(baseSpecies(c.id)));
  const scored = cands.map(c => ({
    c,
    sc: ctx.modes.scoreMonForUnderground(makeMon(c, { rank, shinyBonus }), themeKey),
  })).sort((a, b) => b.sc - a.sc);

  const shortList = [];
  let arcCnt = 0, genCnt = 0;
  const seen = new Set();
  for (const x of scored) {
    if (isArceus(x.c.id)) { if (arcCnt >= 2) continue; arcCnt++; }
    else if (isGenesect(x.c.id)) { if (genCnt >= 1) continue; genCnt++; }
    else {
      const k = `${x.c.id}:${x.c.tag}`;
      if (seen.has(k)) continue;
      seen.add(k);
    }
    shortList.push(x.c);
    if (shortList.length >= preTop) break;
  }

  const out = shortList.map(c => {
    const r = evalTeam(ctx, themeKey, [c, c, c], { runs, startFloor, rank, shinyBonus, seedBase: 5000 });
    return { ...c, soloF: r.avg };
  }).sort((a, b) => b.soloF - a.soloF);
  return out.slice(0, top);
}

function findBestTeam(ctx, themeKey, { includeMega = true, rank = 5, shinyBonus = 0.2, startFloor = 150, searchRuns = 8, finalRuns = 20, excludeBases = new Set() } = {}) {
  const top = soloRank(ctx, themeKey, { includeMega, rank, shinyBonus, startFloor, preTop: 20, top: 12, runs: 4, excludeBases });
  // Ensure distinct base species inside pool
  const pool = [];
  const seenB = new Set();
  for (const c of top) {
    const b = baseSpecies(c.id);
    if (seenB.has(b)) continue;
    seenB.add(b);
    pool.push(c);
  }
  if (pool.length < 3) return null;

  let cur = [pool[0], pool[1], pool[2]];
  let curF = evalTeam(ctx, themeKey, cur, { runs: searchRuns, startFloor, rank, shinyBonus }).avg;
  for (let round = 0; round < 4; round++) {
    let improved = false;
    for (let slot = 0; slot < 3; slot++) {
      const otherBases = new Set(cur.filter((_, i) => i !== slot).map(s => baseSpecies(s.id)));
      let bestC = cur[slot], bestF = curF;
      for (const cand of pool) {
        if (cand.id === cur[slot].id || otherBases.has(baseSpecies(cand.id))) continue;
        const trial = cur.map((x, i) => i === slot ? cand : x);
        const f = evalTeam(ctx, themeKey, trial, { runs: searchRuns, startFloor, rank, shinyBonus }).avg;
        if (f > bestF + 0.5) { bestF = f; bestC = cand; }
      }
      if (bestC.id !== cur[slot].id) {
        cur = cur.map((x, i) => i === slot ? bestC : x);
        curF = bestF;
        improved = true;
      }
    }
    if (!improved) break;
  }
  const finalRes = evalTeam(ctx, themeKey, cur, { runs: finalRuns, startFloor, rank, shinyBonus });
  return { team: cur, ...finalRes };
}

function parseTeamArg(str) {
  return str.split(",").filter(Boolean).map(tok => {
    const parts = tok.split(":");
    const id = Number(parts[0]);
    const spec = { id, ban: [] };
    for (const p of parts.slice(1)) {
      if (p.startsWith("ban=")) spec.ban = p.slice(4).split("|").filter(Boolean);
      else if (p.startsWith("rank=")) spec.rank = Number(p.slice(5));
      else if (p.startsWith("shiny=")) spec.shinyBonus = Number(p.slice(6));
    }
    return spec;
  });
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const k = argv[i].slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
      args[k] = v;
    }
  }
  return args;
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const ctx = loadEngine(args.html || DEFAULT_HTML);
  const mode = args.mode || "themes";
  const rank = args.rank != null ? Number(args.rank) : 5;
  const shinyBonus = args.shiny != null ? Number(args.shiny) : 0.2;
  const startFloor = args.start != null ? Number(args.start) : 150;
  const runs = args.runs != null ? Number(args.runs) : 20;
  const includeMega = args.mega !== "false";

  if (mode === "themes") {
    console.log(`Build: ${ctx.DATA.meta.build} | DEX: ${Object.keys(ctx.DEX).length}`);
    for (const th of ctx.U.THEMES) {
      console.log(`  ${th.key.padEnd(10)} | ${th.name} (${th.types.join("/")})`);
    }
  } else if (mode === "eval") {
    const specs = parseTeamArg(args.team || "64602,483,644");
    const theme = args.theme || "flooded";
    const t0 = Date.now();
    const res = evalTeam(ctx, theme, specs, { runs, startFloor, rank, shinyBonus });
    const names = specs.map(s => `${ctx.DEX[s.id]?.name || s.id}${s.ban?.length ? `[禁${s.ban.join("/")}]` : ""}`);
    console.log(`[${theme}] ${names.join(" + ")} | Rank=${rank} Shiny=+${Math.round(shinyBonus * 100)}% Start=${startFloor}F`);
    console.log(`=> Avg: ${res.avg.toFixed(1)}F (min ${res.min}F / max ${res.max}F, ${res.runs} runs, ${Date.now() - t0}ms)`);
  } else if (mode === "solo") {
    const theme = args.theme || "flooded";
    const top = Number(args.top || 12);
    const excludeBases = new Set((args.exclude || "").split(",").filter(Boolean).map(x => baseSpecies(Number(x))));
    const res = soloRank(ctx, theme, { includeMega, rank, shinyBonus, startFloor, top, runs: Number(args.runs || 6), excludeBases });
    console.log(`[${theme}] Solo Top ${res.length} (mega=${includeMega}, Rank=${rank}, Shiny=+${Math.round(shinyBonus * 100)}%):`);
    res.forEach((r, i) => console.log(`  #${String(i + 1).padStart(2)} ${r.name.padEnd(18)} (id=${r.id}) | ${r.soloF.toFixed(1)}F`));
  } else if (mode === "best") {
    const theme = args.theme || "flooded";
    const excludeBases = new Set((args.exclude || "").split(",").filter(Boolean).map(x => baseSpecies(Number(x))));
    const res = findBestTeam(ctx, theme, { includeMega, rank, shinyBonus, startFloor, finalRuns: runs, excludeBases });
    if (!res) console.log("No valid 3-mon team found.");
    else console.log(`[${theme}] Best (${res.avg.toFixed(1)}F, min ${res.min}F / max ${res.max}F): ${res.team.map(c => `${c.name}(${c.id})`).join(" + ")}`);
  }
}

module.exports = { loadEngine, isMega, baseSpecies, makeMon, evalTeam, buildCandidates, soloRank, findBestTeam };
