// PokeCatch 1:1 战斗引擎 & 存档解包器 & 自动高胜率配队搜索（零依赖，Node 与浏览器通用）
// 与 pokecatch-online.app 前端 Adventure/Game/STATUS/TASTES 战斗逻辑保持 100% 逐数值一致

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PCBossEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ======================================================================
   * 1. 存档解包（兼容 SaveWire fmt:2 与未压缩旧格式）
   * ==================================================================== */

  function isSafeInt(n) { return Number.isSafeInteger(n); }
  function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function uidTs(uid) {
    return typeof uid === 'string' && /^[0-9a-z]{8}/.test(uid) ? parseInt(uid.slice(0, 8), 36) : NaN;
  }

  function unpackMonRow(row, regs, wheres) {
    if (!Array.isArray(row)) return row;
    const m = { shiny: false };
    if (row[0] != null) m.uid = row[0];
    if (row[1] != null) m.id = row[1];
    if (row[2] != null) m.level = row[2];
    if (row[3] != null) m.xp = row[3];
    if (row[4] != null) m.reg = regs[row[4]];
    if (row[5] != null) m.where = wheres[row[5]];
    const ts = uidTs(row[0]);
    if (isSafeInt(row[6]) && Math.abs(row[6]) < 1e15 && isSafeInt(ts)) {
      m.caughtAt = ts + row[6];
    }
    if (isObj(row[7])) Object.assign(m, row[7]);
    return m;
  }

  function unpackSave(rawInput) {
    const parsed = typeof rawInput === 'string' ? JSON.parse(rawInput.trim()) : rawInput;
    if (!isObj(parsed)) throw new Error('无效的存档 JSON 对象');
    let data = parsed;
    if (parsed.fmt === 2 && isObj(parsed.mz)) {
      const mz = parsed.mz;
      const regs = Array.isArray(mz.r) ? mz.r : [];
      const wheres = Array.isArray(mz.w) ? mz.w : [];
      data = { ...parsed };
      delete data.mz;
      delete data.fmt;
      data.mons = Array.isArray(mz.m) ? mz.m.map((r) => unpackMonRow(r, regs, wheres)) : [];
    }
    const pcMons = Array.isArray(data.mons) ? data.mons.filter((m) => isObj(m) && m.id) : [];
    const pensionMons = (data.pension?.mons || [])
      .map((x) => x && x.mon)
      .filter((m) => isObj(m) && m.id)
      .map((m) => ({ ...m, _source: 'pension' }));
    const underMons = (data.under?.slots || [])
      .flatMap((s) => s?.mons || [])
      .filter((m) => isObj(m) && m.id)
      .map((m) => ({ ...m, _source: 'under' }));
    const lentMons = isObj(data.fl?.copies)
      ? Object.values(data.fl.copies)
          .filter((m) => isObj(m) && m.id && m.uid)
          .map((m) => ({ ...m, _source: 'lent' }))
      : [];
    const lentByUid = {};
    for (const m of lentMons) lentByUid[m.uid] = m;

    const allMons = [
      ...pcMons.map((m) => ({ ...m, _source: 'pc' })),
      ...pensionMons,
      ...underMons,
    ];
    return {
      raw: data,
      trainer: data.trainer || null,
      team: Array.isArray(data.team) ? data.team : [],
      eventTeams: isObj(data.eventTeams) ? data.eventTeams : {},
      elite: isObj(data.elite) ? data.elite : {},
      eliteLeague: isObj(data.eliteLeague) ? data.eliteLeague : {},
      mons: allMons,
      lentMons,
      lentByUid,
      pcCount: pcMons.length,
      pensionCount: pensionMons.length,
      underCount: underMons.length,
    };
  }

  /* ======================================================================
   * 2. 快速可设种子 PRNG（Mulberry32）
   * ==================================================================== */

  function createRng(seed) {
    let a = (seed >>> 0) || 0x9e3779b9;
    return function next() {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ======================================================================
   * 3. 创建绑定 GameData 的战斗引擎实例（带热路径预编译缓存）
   * ==================================================================== */

  function createEngine(DATA) {
    const C = DATA.config;
    const DEX = DATA.pokedex;
    const MOVES = DATA.moves;
    const TYPE_CHART = DATA.typeChart;
    const WEATHER = DATA.weather;
    const ST = DATA.status;
    const TASTE_CFG = DATA.tastes;
    const DITTO_ID = 132;
    const BLACKLIST = new Set(C.MOVE_BLACKLIST || []);
    const SIG_STATUS = new Set(ST.signature || []);
    const STATUS_RESIST_ON = new Set(ST.resist.ON || []);
    // v0.6.24 移除了游戏内「拆下超级石」功能，故搜索默认关闭拆装；若作者后续恢复，只需改为 true 或在 UI 勾选即可
    const DEFAULT_ALLOW_MEGA_SWAP = false;

    /* ---------------- 预计算技能表（加速 20× 以上） ---------------- */

    const multiHitAvgFactor = C.MULTI_HIT_ODDS.reduce((acc, w, idx) => acc + w * (idx + 2), 0);
    const [ACC_LO, ACC_HI, ACC_FLOOR] = C.ACC_CURVE;
    const MOVE_POWER_CACHE = Object.create(null);
    const MOVE_MIN_POWER_CACHE = Object.create(null);
    const MOVE_ACC_CACHE = Object.create(null);
    const MOVE_OBJ_CACHE = Object.create(null);
    const MOVE_CAP_CACHE = Object.create(null);

    function calcMovePowerRaw(key) {
      if (C.SIGNATURE_POWER?.[key] != null) return C.SIGNATURE_POWER[key];
      if (C.MOVE_POWER_OVERRIDES[key] != null) return C.MOVE_POWER_OVERRIDES[key];
      const base = MOVES[key]?.power || 0;
      const mh = C.MULTI_HIT[key];
      if (mh == null) return base;
      if (Array.isArray(mh)) return mh.reduce((a, b) => a + b, 0);
      if (mh === '2-5') return base * multiHitAvgFactor;
      return base * mh;
    }

    for (const key of Object.keys(MOVES)) {
      const m = MOVES[key];
      const pw = calcMovePowerRaw(key);
      const minPw = C.MULTI_HIT[key] === '2-5' ? 2 * (m.power || 0) : pw;
      const acc = pw <= 0
        ? (m.acc || 100)
        : 100 - (100 - ACC_FLOOR) * Math.min(1, Math.max(0, pw - ACC_LO) / (ACC_HI - ACC_LO));
      MOVE_POWER_CACHE[key] = pw;
      MOVE_MIN_POWER_CACHE[key] = minPw;
      MOVE_ACC_CACHE[key] = acc;
      MOVE_OBJ_CACHE[key] = { key, name: m.name, type: m.type, cat: m.cat, power: pw, acc };
      MOVE_CAP_CACHE[key] = SIG_STATUS.has(key) ? ST.cap.signature : (m.power ? ST.cap.damaging : ST.cap.status);
    }

    const STRUGGLE_OBJ = {
      key: 'struggle',
      name: MOVES.struggle.name,
      type: MOVES.struggle.type,
      cat: MOVES.struggle.cat,
      power: MOVE_POWER_CACHE.struggle,
      acc: MOVE_ACC_CACHE.struggle,
      typeless: true,
    };

    function movePower(key) { return MOVE_POWER_CACHE[key] ?? 0; }
    function minPower(key) { return MOVE_MIN_POWER_CACHE[key] ?? 0; }
    function moveAcc(key) { return MOVE_ACC_CACHE[key] ?? 100; }
    function capOfMove(key) { return MOVE_CAP_CACHE[key] ?? ST.cap.status; }

    // 预编译每个物种的攻击技与变化技列表（无 ban 时零分配直接复用）
    const SPECIES_DMG_MOVES = Object.create(null);
    const SPECIES_ST_MOVES = Object.create(null);

    function compileMoveLists(speciesId, learnList) {
      const spec = DEX[speciesId];
      const types = spec.types;
      const dmg = [];
      const sts = [];
      for (let i = 0; i < learnList.length; i++) {
        const [lv, key] = learnList[i];
        const m = MOVES[key];
        if (!m) continue;
        const pw = MOVE_POWER_CACHE[key];
        if (pw > 0) {
          if (!BLACKLIST.has(key)) {
            dmg.push({
              lv,
              key,
              mv: MOVE_OBJ_CACHE[key],
              type: m.type,
              isPhys: m.cat === 'phys',
              power: pw,
              minPower: MOVE_MIN_POWER_CACHE[key],
              acc: MOVE_ACC_CACHE[key],
              accRate: MOVE_ACC_CACHE[key] / 100,
              stab: types.includes(m.type) ? 1.5 : 1,
            });
          }
        } else {
          const row = ST.moves[key];
          if (row) {
            sts.push({
              lv,
              key,
              type: m.type,
              status: row[0],
              chance: Math.min(m.acc || row[1], MOVE_CAP_CACHE[key]),
            });
          }
        }
      }
      return { dmg, sts };
    }

    for (const id of Object.keys(DEX)) {
      const c = compileMoveLists(id, DEX[id].learnAll);
      SPECIES_DMG_MOVES[id] = c.dmg;
      SPECIES_ST_MOVES[id] = c.sts;
    }

    /* ---------------- 味道 / 性格倍率 ---------------- */

    function tasteEff(val) {
      const m = Math.min(Math.max(+val || 0, 0), TASTE_CFG.max) / TASTE_CFG.max;
      return TASTE_CFG.cap * ((1 - TASTE_CFG.lin) * (1 - (1 - m) ** 2) + TASTE_CFG.lin * m);
    }

    function tasteMult(taste, stat) {
      if (!taste || !(stat in TASTE_CFG.flavors)) return 1;
      return 1 + tasteEff(taste.up?.[stat] || 0) - (stat === taste.h ? TASTE_CFG.dis0 : 0);
    }

    function tasteSummary(taste) {
      if (!taste || !taste.h) return '无味';
      const ups = TASTE_CFG.order
        .filter((s) => (taste.up?.[s] || 0) > 0)
        .sort((a, b) => taste.up[b] - taste.up[a]);
      const labels = { atk: '攻', def: '防', spa: '特攻', spd: '特防', spe: '速' };
      const upStr = ups.map((s) => `+${labels[s]}${Math.round(tasteEff(taste.up[s]) * 100)}%`).join(' ');
      return `${upStr || '无+'} / -${labels[taste.h]}20%`;
    }

    /* ---------------- 数值计算（含 v0.6.0 地区异色图鉴 +0%~+20% 与精英超阶 1/10） ---------------- */

    const REGION_MAP = Object.fromEntries((DATA.regions || []).filter((r) => r.key).map((r) => [r.key, r]));
    const FORMS_BY_BASE = Object.create(null);
    for (const d of Object.values(DEX)) {
      if (d.base && d.base !== d.id) {
        (FORMS_BY_BASE[d.base] ||= []).push(d.id);
      }
    }

    let shinyDexRaw = null;
    let shinyDexCache = Object.create(null);
    let shinyDexOverride = 'auto'; // 'auto'（存档读真实异色图鉴，模板按 SHINY_STAT_BONUS）| 'max20' | 'legacy10' | 'custom'
    let shinyCustomBonus = 0.14;   // 自定义闪光加成（0..1，默认 +14%）
    let arceusRank5Count = 0;

    function isArceusId(id) {
      const n = Number(id);
      return n === 493 || DEX[n]?.single === 493;
    }

    function recomputeArceusRank5(saveRaw) {
      if (!saveRaw || typeof saveRaw !== 'object') return 0;
      const forms = new Set();
      const checkMon = (m) => {
        if (!m || !isArceusId(m.id)) return;
        const rk = Number(m.rank) || 0;
        if (rk >= 5) forms.add(Number(m.id));
      };
      if (saveRaw.fmt === 2 && Array.isArray(saveRaw.mz?.m)) {
        for (const row of saveRaw.mz.m) {
          if (Array.isArray(row) && row[1] != null && isArceusId(row[1])) {
            const extra = row[7];
            const rk = Number(extra?.rank) || 0;
            if (rk >= 5) forms.add(Number(row[1]));
          }
        }
      } else if (Array.isArray(saveRaw.mons)) {
        for (const m of saveRaw.mons) checkMon(m);
      }
      if (Array.isArray(saveRaw.pension?.mons)) {
        for (const slot of saveRaw.pension.mons) checkMon(slot?.mon);
      }
      if (Array.isArray(saveRaw.under?.slots)) {
        for (const s of saveRaw.under.slots) {
          for (const m of s?.mons || []) checkMon(m);
        }
      }
      return forms.size;
    }

    function setShinyDexSave(saveRaw) {
      shinyDexRaw = saveRaw && typeof saveRaw === 'object' ? saveRaw : null;
      shinyDexCache = Object.create(null);
      arceusRank5Count = recomputeArceusRank5(shinyDexRaw);
    }

    function setShinyCustomPct(pct) {
      const n = Number(pct);
      const maxPct = Math.round((C.SHINY_DEX?.MAX ?? 0.2) * 100);
      const clamped = Number.isFinite(n) ? Math.max(0, Math.min(maxPct, n)) : 10;
      shinyCustomBonus = clamped / 100;
      shinyDexCache = Object.create(null);
    }

    function setShinyDexOverride(mode, customPct) {
      if (typeof mode === 'string' && mode.startsWith('custom:')) {
        shinyDexOverride = 'custom';
        setShinyCustomPct(mode.slice(7));
        return;
      }
      shinyDexOverride = mode || 'auto';
      if (customPct != null) setShinyCustomPct(customPct);
      shinyDexCache = Object.create(null);
    }

    function shinyDexInfo(regionKey) {
      const cfg = C.SHINY_DEX || {};
      const steps = cfg.STEPS || 10;
      const maxBonus = cfg.MAX ?? 0.2;
      const reg = REGION_MAP[regionKey];
      if (!reg || !Array.isArray(reg.shinyDexIds) || !reg.shinyDexIds.length) {
        return { regionKey, n: 0, all: 0, step: 0, steps, per: maxBonus / steps, bonus: 0, need: 0 };
      }
      if (shinyDexCache[regionKey]) return shinyDexCache[regionKey];
      const dex = shinyDexRaw?.dex || null;
      let n = 0;
      if (dex) {
        for (let i = 0; i < reg.shinyDexIds.length; i++) {
          const id = reg.shinyDexIds[i];
          if (dex[id]?.shiny || (FORMS_BY_BASE[id] && FORMS_BY_BASE[id].some((fid) => dex[fid]?.shiny))) {
            n++;
          }
        }
      }
      const all = reg.shinyDexIds.length;
      const step = Math.min(steps, Math.floor((n * steps) / all));
      const per = maxBonus / steps;
      const need = step < steps ? Math.ceil(((step + 1) * all) / steps) - n : 0;
      const res = { regionKey, n, all, step, steps, per, bonus: step * per, need };
      shinyDexCache[regionKey] = res;
      return res;
    }

    function shinyRegionOf(monId) {
      const sp = DEX[monId];
      if (!sp) return 'kanto';
      if (sp.mega && sp.base && DEX[sp.base]?.region) return DEX[sp.base].region;
      return sp.region || 'kanto';
    }

    function shinyBonusOf(mon) {
      if (!mon?.shiny) return 0;
      if (mon.foe) return mon.sb >= 0 ? mon.sb / 100 : (C.SHINY_STAT_BONUS || 0.1);
      if (!C.SHINY_DEX?.ON) return C.SHINY_STAT_BONUS || 0.1;
      if (mon._shinyBonus != null) return mon._shinyBonus;
      if (mon._source === 'tpl') {
        if (shinyDexOverride === 'custom') return shinyCustomBonus;
        if (shinyDexOverride === 'max20') return C.SHINY_DEX.MAX ?? 0.2;
        if (shinyDexOverride === 'legacy10') return C.SHINY_STAT_BONUS || 0.1;
        if (shinyDexRaw?.dex) return shinyDexInfo(shinyRegionOf(mon.id)).bonus;
        return C.SHINY_STAT_BONUS || 0.1;
      }
      if (shinyDexOverride === 'custom') return shinyCustomBonus;
      if (shinyDexOverride === 'max20') return C.SHINY_DEX.MAX ?? 0.2;
      if (shinyDexOverride === 'legacy10') return C.SHINY_STAT_BONUS || 0.1;
      if (shinyDexRaw?.dex) {
        return shinyDexInfo(shinyRegionOf(mon.id)).bonus;
      }
      return C.SHINY_STAT_BONUS || 0.1;
    }

    function isMegaMon(mon) {
      return !!(mon && DEX[mon.id]?.mega);
    }

    function origUidOf(mon) {
      return mon?._origUid || mon?.uid || '';
    }

    const MEGA_GEM_BY_MEGA = new Map();
    const MEGA_GEMS_BY_BASE = new Map();
    for (const g of DATA.megaGems || []) {
      MEGA_GEM_BY_MEGA.set(g.mega, g);
      if (!MEGA_GEMS_BY_BASE.has(g.base)) MEGA_GEMS_BY_BASE.set(g.base, []);
      MEGA_GEMS_BY_BASE.get(g.base).push(g);
    }

    // 自由拆装超级石扩展（实机 a.Mega 规则：非至尊/非传说 Mega 可随时免费取回超级石退回基础形态且保留等级/Rank/闪光/口味/禁招；
    // 若存档 mega 背包有对应闲置超级石，基础形态也可临时装石变 Mega；所有虚拟形态共享 _origUid 严禁同物理个体同队重复上场）
    function expandMegaSwapPool(poolMons, saveRaw = null) {
      if (!Array.isArray(poolMons) || !poolMons.length) return [];
      const megaBag = (saveRaw || shinyDexRaw)?.mega || null;
      const ownedMegaKeys = new Set();
      for (let i = 0; i < poolMons.length; i++) {
        const m = poolMons[i];
        if (m && DEX[m.id]?.mega) ownedMegaKeys.add(`${m.id}:${m.shiny ? 1 : 0}`);
      }
      const readyCount = (gemKey, isShiny) => {
        if (!megaBag) return 0;
        const bag = isShiny ? megaBag.s : megaBag.g;
        const row = bag?.[gemKey];
        return Array.isArray(row) ? Math.max(0, Math.floor(+row[0] || 0)) : 0;
      };

      const out = [];
      for (let i = 0; i < poolMons.length; i++) {
        const m = poolMons[i];
        if (!m || !DEX[m.id]) continue;
        out.push(m);
        if (m._source === 'tpl' || m._megaSwap) continue; // 全图鉴模板池已同时含 Mega 与基础形态，无需重复扩展
        const sp = DEX[m.id];
        const baseUid = origUidOf(m);

        if (sp.mega && !sp.legend) {
          // 1) 普通 Mega 拆石退回基础形态（只要不是 8 只无超级石的至尊传说 Mega）
          const baseId = sp.base;
          if (baseId && baseId !== m.id && DEX[baseId]) {
            const gemInfo = MEGA_GEM_BY_MEGA.get(m.id);
            out.push({
              ...m,
              uid: `${baseUid}__demega`,
              _origUid: baseUid,
              id: baseId,
              _megaSwap: { kind: 'demega', fromId: m.id, toId: baseId, gemKey: gemInfo?.key || null },
            });
            // 1b) 若同物种另有闲置超级石（例如喷火龙 X ↔ Y），支持换石切换形态
            const altGems = MEGA_GEMS_BY_BASE.get(baseId) || [];
            for (const ag of altGems) {
              if (ag.mega === m.id || !DEX[ag.mega]) continue;
              if (readyCount(ag.key, !!m.shiny) > 0 && !ownedMegaKeys.has(`${ag.mega}:${m.shiny ? 1 : 0}`)) {
                out.push({
                  ...m,
                  uid: `${baseUid}__mswap_${ag.mega}`,
                  _origUid: baseUid,
                  id: ag.mega,
                  _megaSwap: { kind: 'swap', fromId: m.id, toId: ag.mega, gemKey: ag.key },
                });
              }
            }
          }
        } else if (!sp.mega && megaBag) {
          // 2) 基础形态若有对应颜色的闲置超级石（普通石给普通宠，异色石给异色宠），支持临时装石进化
          const gems = MEGA_GEMS_BY_BASE.get(m.id) || [];
          for (const g of gems) {
            if (!DEX[g.mega]) continue;
            if (readyCount(g.key, !!m.shiny) > 0 && !ownedMegaKeys.has(`${g.mega}:${m.shiny ? 1 : 0}`)) {
              out.push({
                ...m,
                uid: `${baseUid}__mequip_${g.mega}`,
                _origUid: baseUid,
                id: g.mega,
                _megaSwap: { kind: 'equip', fromId: m.id, toId: g.mega, gemKey: g.key },
              });
            }
          }
        }
      }
      return out;
    }

    function rankOf(mon) {
      return Math.min(C.RANK_MAX, Math.max(0, Math.floor(+mon?.rank || 0)));
    }

    // v0.6.0: 精英神兽 / 精英联盟中，超出该难度的等阶每级按 1/10 计算（ELITE.OVER = 0.1）
    function effectiveRank(mon, eliteTier = 0) {
      const r = rankOf(mon);
      const cap = eliteTier > 5 ? 5 : (eliteTier || 0);
      if (!mon.foe && cap > 0 && r > cap) {
        return cap + (r - cap) * (C.ELITE?.OVER ?? 0);
      }
      return r;
    }

    function arceusFormBonusOf(mon) {
      if (!mon || mon.foe || !isArceusId(mon.id) || arceusRank5Count <= 0) return 0;
      const totalForms = 18;
      if (arceusRank5Count >= totalForms) return C.ARCEUS_ALL_STAT ?? 0.2;
      return arceusRank5Count * (C.ARCEUS_FORM_STAT ?? 0.01);
    }

    function statScale(mon, eliteTier = 0) {
      return (1 + shinyBonusOf(mon)) * (1 + arceusFormBonusOf(mon)) * (mon.statMult || 1) * (C.RANK_STAT ** effectiveRank(mon, eliteTier));
    }

    function lvlOf(mon, zoneLevel) {
      if (mon.foe || !zoneLevel) return mon.level;
      return Math.min(mon.level, zoneLevel);
    }

    function statsOf(mon, zoneLevel, eliteTier = 0) {
      const base = DEX[mon.id].stats;
      const lv = lvlOf(mon, zoneLevel);
      const scale = statScale(mon, eliteTier);
      const calc = (s) => Math.floor((Math.floor(2 * base[s] * lv / 100) + 5) * scale * (mon.taste ? tasteMult(mon.taste, s) : 1));
      return {
        hp: Math.floor((Math.floor(2 * base.hp * lv / 100) + lv + 10) * scale),
        atk: calc('atk'),
        def: calc('def'),
        spa: calc('spa'),
        spd: calc('spd'),
        spe: calc('spe'),
      };
    }

    function hpLevelScale(lv) {
      return Math.min(C.HP_LEVEL_MAX, 1 + C.HP_LEVEL_SCALE * lv / 100);
    }

    function maxHpOf(mon, zoneLevel, inZone = true, eliteTier = 0) {
      const st = statsOf(mon, zoneLevel, eliteTier);
      const lv = lvlOf(mon, zoneLevel);
      return Math.floor(st.hp * hpLevelScale(lv) * (inZone ? 1 : C.HP_BOOST) * (mon.hpMult || 1));
    }

    /* ---------------- 属性克制 & 天气 ---------------- */

    function typeEff(moveType, defTypes, raw = false) {
      let eff = 1;
      const row = TYPE_CHART[moveType];
      if (row) {
        for (let i = 0; i < defTypes.length; i++) {
          const v = row[defTypes[i]];
          if (v !== undefined) eff *= v;
        }
      }
      return raw ? eff : Math.min(C.TYPE_EFF_MAX, Math.max(C.TYPE_EFF_MIN, eff));
    }

    function resolveBossWeatherDamage(boss, weatherKey, explicitWeatherDamage) {
      if (explicitWeatherDamage !== undefined) return explicitWeatherDamage;
      if (!boss?.weatherDamage) return null;
      const bossW = boss.weather || null;
      const curW = weatherKey || null;
      return curW === bossW ? boss.weatherDamage : null;
    }

    function weatherMult(weatherKey, isNight, moveType, weatherDamage = null) {
      const dmgMap = weatherDamage || (weatherKey ? WEATHER[weatherKey]?.damage : null);
      const wMult = dmgMap && dmgMap[moveType] != null ? dmgMap[moveType] : 1;
      const nMult = isNight && C.NIGHT_DAMAGE?.[moveType] != null ? C.NIGHT_DAMAGE[moveType] : 1;
      return wMult * nMult;
    }

    function hitPowers(key, rng) {
      const mh = C.MULTI_HIT[key];
      if (mh == null) return null;
      const base = MOVES[key]?.power || 0;
      if (Array.isArray(mh)) return [...mh];
      if (mh === '2-5') {
        let hits = 2;
        let roll = rng();
        for (let i = 0; i < C.MULTI_HIT_ODDS.length && (roll -= C.MULTI_HIT_ODDS[i]) > 0; i++) {
          hits = i + 3;
        }
        return Array(hits).fill(base);
      }
      return Array(mh).fill(base);
    }

    function learnOf(mon) {
      const all = DEX[mon.id].learnAll;
      const ban = mon.ban;
      if (!Array.isArray(ban) || !ban.length) return all;
      const filtered = all.filter(([, mv]) => !ban.includes(mv));
      return filtered.some(([lv, mv]) => lv <= mon.level && movePower(mv) > 0) ? filtered : all;
    }

    function getCompiledMoves(mon) {
      if (!mon.ban || !mon.ban.length) {
        return { dmg: SPECIES_DMG_MOVES[mon.id], sts: SPECIES_ST_MOVES[mon.id] };
      }
      return compileMoveLists(mon.id, learnOf(mon));
    }

    function bestMoveFallback(mon, defTypes) {
      const spec = DEX[mon.id];
      let bestKey = null, bestScore = -1;
      for (const [lv, key] of learnOf(mon)) {
        if (lv > mon.level || BLACKLIST.has(key)) continue;
        const m = MOVES[key];
        if (!m) continue;
        const pw = MOVE_POWER_CACHE[key];
        if (pw <= 0) continue;
        let eff = 1;
        for (const t of defTypes) eff *= TYPE_CHART[m.type]?.[t] ?? 1;
        const off = m.cat === 'phys' ? spec.stats.atk : spec.stats.spa;
        const sc = pw * MOVE_ACC_CACHE[key] / 100 * (spec.types.includes(m.type) ? 1.5 : 1) * eff * off;
        if (sc > bestScore) { bestScore = sc; bestKey = key; }
      }
      if (!bestKey || bestScore <= 0) {
        let k2 = null, s2 = -1, last = null;
        for (const [lv, key] of learnOf(mon)) {
          if (lv > mon.level) continue;
          last = key;
          if (BLACKLIST.has(key)) continue;
          const m = MOVES[key];
          if (!m) continue;
          const pw = MOVE_POWER_CACHE[key];
          if (pw <= 0) continue;
          const off = m.cat === 'phys' ? spec.stats.atk : spec.stats.spa;
          const sc = pw * MOVE_ACC_CACHE[key] / 100 * (spec.types.includes(m.type) ? 1.5 : 1) * off;
          if (sc > s2) { s2 = sc; k2 = key; }
        }
        if (!k2 && !last) return MOVE_OBJ_CACHE.struggle;
        const chosen = k2 || last;
        return k2 ? MOVE_OBJ_CACHE[chosen] : { ...MOVE_OBJ_CACHE[chosen], power: 0 };
      }
      return MOVE_OBJ_CACHE[bestKey];
    }

    /* ---------------- 异常状态工具 ---------------- */

    function statusStatMult(mon, stat) {
      const fx = ST.fx.STAT[mon.status];
      return fx && fx[0] === stat ? fx[1] : 1;
    }

    const POWER_IF = C.POWER_IF || {};
    const POWER_HP = C.POWER_HP || {};

    function hpRatioOf(mon) {
      const mh = Math.max(1, mon?._maxHp ?? mon?.maxHp ?? 1);
      const cur = mon?.hp == null ? mh : mon.hp;
      return Math.min(1, Math.max(0, cur / mh));
    }

    function powerCondMult(moveKey, att, def, ignoreStatus = false) {
      const hpSpec = POWER_HP[moveKey];
      if (hpSpec) {
        const basePow = Math.max(1, movePower(moveKey));
        const ratio = ignoreStatus ? 1 : hpRatioOf(hpSpec.foe ? def : att);
        if (hpSpec.low) {
          const ea = Math.floor(48 * ratio);
          const row = hpSpec.low.find(([d]) => ea <= d) || hpSpec.low[hpSpec.low.length - 1];
          return row[1] / basePow;
        }
        return Math.max(1 / basePow, ratio);
      }
      if (ignoreStatus) return 1;
      const ifSpec = POWER_IF[moveKey];
      if (!ifSpec) return 1;
      const cond = ifSpec.foe
        ? ifSpec.foe.includes(def?.status)
        : ifSpec.self
          ? ifSpec.self.includes(att?.status)
          : ((def?.hp ?? def?._maxHp ?? 1) * 2 <= (def?._maxHp ?? def?.maxHp ?? 1));
      if (!cond) return 1;
      return ifSpec.fullAtk ? 2 / statusStatMult(att, 'atk') : 2;
    }

    function selectPowerMult(moveKey, att, def, ignoreStatus = false) {
      return POWER_IF[moveKey]?.cure ? 1 : powerCondMult(moveKey, att, def, ignoreStatus);
    }

    function maxPowerMultOf(moveKey) {
      const hpSpec = POWER_HP[moveKey];
      if (hpSpec?.low) {
        return Math.max(1, hpSpec.low[0][1] / Math.max(1, movePower(moveKey)));
      }
      const ifSpec = POWER_IF[moveKey];
      if (ifSpec) return ifSpec.fullAtk ? 4 : 2;
      return 1;
    }

    function canGetStatus(mon, st) {
      if (st === 'confusion') return !mon.confused;
      if (mon.status) return false;
      if ((st === 'sleep' || st === 'freeze') && mon.lockCd > 0) return false;
      const imm = ST.immune[st];
      if (!imm || !imm.length) return true;
      const types = DEX[mon.id].types;
      for (let i = 0; i < imm.length; i++) if (types.includes(imm[i])) return false;
      return true;
    }

    function effectOfMove(key, rng) {
      const row = ST.moves[key];
      if (!row) return null;
      const st = row[0] === 'tri'
        ? ['burn', 'paralysis', 'freeze'][Math.floor(rng() * 3)]
        : row[0];
      return { status: st, chance: Math.min(row[1], MOVE_CAP_CACHE[key]) };
    }

    function inflictStatus(mon, st, rng) {
      if (st === 'confusion') { mon.confused = 2 + Math.floor(rng() * 4); return; }
      mon.status = st;
      delete mon.lost;
      delete mon.bit;
      delete mon.stCap;
      if (st === 'sleep') mon.sleep = 1 + Math.floor(rng() * 3);
    }

    function statusResistStep(n) {
      return Math.max(ST.resist.FLOOR, ST.resist.STEP ** n);
    }

    const STATUS_RESIST_AVG = (() => {
      let sum = 0;
      for (let i = 0; i < ST.resist.EDGE_LANDS; i++) sum += statusResistStep(i);
      return sum / ST.resist.EDGE_LANDS;
    })();

    function statusResistMult(target, battle, st) {
      const eliteMult = target?.elite ? (C.ELITE.RESIST[target.elite] ?? 1) : 1;
      const srMult = STATUS_RESIST_ON.has(st)
        ? (battle ? statusResistStep(battle.sr?.[target.uid] || 0) : STATUS_RESIST_AVG)
        : 1;
      return eliteMult * srMult;
    }

    function bossStatusFade(st, count) {
      const arr = ST.bossStatus.FADE?.[st];
      return arr && arr.length ? arr[Math.min(count, arr.length) - 1] : null;
    }

    function recordStatusLand(battle, target, st, rng) {
      if (!STATUS_RESIST_ON.has(st)) return;
      const cnt = (battle.sr[target.uid] = (battle.sr[target.uid] || 0) + 1);
      const cap = target.rageMax != null ? bossStatusFade(st, cnt) : null;
      if (cap) {
        target.stCap = cap;
        if (st === 'sleep') target.sleep = 1 + Math.floor(rng() * cap);
      }
    }

    function clearBossLockStatus(mon) {
      delete mon.status;
      delete mon.sleep;
      delete mon.lost;
      delete mon.stCap;
      if (mon.rageMax != null) mon.lockCd = ST.bossStatus.LOCK_CD + 1;
    }

    function bossHurtDiv(mon) {
      return mon.elite ? (C.ELITE.HURT[mon.elite] ?? ST.bossStatus.HURT) : ST.bossStatus.HURT;
    }

    /* ---------------- 气场与 Boss 配置 ---------------- */

    function calcNormalAura(teamMons) {
      const exp = C.LEGEND_ZONE.AURA || 0;
      if (!exp || !teamMons.length) return 1;
      let sum = 0;
      for (let i = 0; i < teamMons.length; i++) {
        const m = teamMons[i];
        sum += m.shiny
          ? 1
          : Math.max(1, Math.min(m.level, C.MAX_LEVEL) / C.MAX_LEVEL * (C.RANK_STAT ** rankOf(m)));
      }
      return (sum / teamMons.length) ** exp;
    }

    function getBossConfig(boss, eliteTier, teamMons) {
      const isChroma = eliteTier === 6;
      const elite = isChroma ? 5 : (eliteTier > 0 ? Math.min(5, eliteTier) : 0);
      const zoneLevel = elite ? C.MAX_LEVEL : boss.level;
      let hpMultBase, powBase, aura = 1;
      if (elite) {
        const k = (isChroma && boss.chromaKnobs)
          ? boss.chromaKnobs
          : (boss.eliteKnobs?.[elite] || {
              hp: boss.hp * (C.ELITE.HP[elite] ?? 1),
              power: boss.power * (C.ELITE.POWER[elite] ?? 1) * Math.min(2.2, Math.max(0.4, boss.eliteP ?? 1)),
            });
        hpMultBase = k.hp;
        powBase = k.power;
      } else {
        aura = calcNormalAura(teamMons || []);
        hpMultBase = boss.hp * aura;
        powBase = boss.power * aura * aura;
      }
      const totalHpMult = (1 + C.ENEMY_HP_PER_ALLY * (C.TEAM_SIZE - 1)) * hpMultBase;
      const enemyPower = (C.ENEMY_DAMAGE.static ?? 1) * powBase;
      const enemyMon = {
        uid: 'boss:' + boss.key,
        id: boss.foeId,
        level: zoneLevel,
        shiny: isChroma,
        ...(isChroma ? { sb: (C.ELITE?.CHROMA?.STAT ?? C.SHINY_STAT_BONUS ?? 0.1) * 100 } : {}),
        foe: true,
        rank: elite,
        elite,
        chroma: isChroma ? 1 : 0,
        hpMult: totalHpMult,
        rage: 0,
        rageMax: C.LEGEND_ZONE.RAGE,
      };
      return {
        elite,
        chroma: isChroma,
        zoneLevel,
        aura,
        hpPower: hpMultBase,
        power: powBase,
        enemyPower,
        bossHp: maxHpOf(enemyMon, zoneLevel, true),
        bossStats: statsOf(enemyMon, zoneLevel),
        enemyTemplate: enemyMon,
      };
    }

    /* ---------------- 队伍规则校验 ---------------- */

    function apartConflict(idA, idB) {
      for (let i = 0; i < C.TEAM_APART.length; i++) {
        const [leader, group] = C.TEAM_APART[i];
        if ((idA === leader && group.includes(idB)) || (idB === leader && group.includes(idA))) {
          return true;
        }
      }
      return false;
    }

    function speciesKey(mon, elite) {
      if (isMegaMon(mon)) return 'mega';
      const single = DEX[mon.id]?.single;
      if (single) return single;
      return elite ? 'sp:' + mon.id : (mon.shiny ? 'shiny:' : 'mon:') + mon.id;
    }

    function validateTeam(teamMons, eliteTier, mode = 'boss') {
      const errors = [];
      const isLeague = mode === 'league';
      const elite = isLeague || eliteTier > 0;
      if (!teamMons.length) errors.push('队伍为空');
      if (teamMons.length > C.TEAM_SIZE) errors.push(`队伍最多 ${C.TEAM_SIZE} 只`);
      const seen = new Set();
      const seenOrigUids = new Set();
      let legends = 0;
      let megas = 0;
      for (let i = 0; i < teamMons.length; i++) {
        const m = teamMons[i];
        if (!DEX[m.id]) { errors.push(`未知宝可梦 ID: ${m.id}`); continue; }
        const oUid = origUidOf(m);
        if (oUid) {
          if (seenOrigUids.has(oUid)) {
            errors.push(`同一只宝可梦不可同时以超级与基础形态上场：${DEX[m.id].name}`);
          }
          seenOrigUids.add(oUid);
        }
        if (isMegaMon(m)) {
          megas++;
          if (megas > 1) errors.push(`每支队伍最多携带 1 只超级宝可梦（当前 ${megas} 只）`);
        } else {
          const k = speciesKey(m, elite);
          if (seen.has(k)) {
            errors.push(elite
              ? `${isLeague ? '精英联盟' : '精英模式'}禁止重复物种：${DEX[m.id].name}`
              : `队伍存在重复宝可梦：${DEX[m.id].name}`);
          }
          seen.add(k);
        }
        if (DEX[m.id].legend) legends++;
        for (let j = i + 1; j < teamMons.length; j++) {
          if (apartConflict(m.id, teamMons[j].id)) {
            errors.push(`不可同队：${DEX[m.id].name} 与 ${DEX[teamMons[j].id].name}`);
          }
        }
      }
      // v0.6.0: 精英神兽与精英联盟均限带 1 只传说/幻之宝可梦（ELITE.LEGENDS = 1）
      if (elite && legends > C.ELITE.LEGENDS) {
        errors.push(`${isLeague ? '精英联盟' : '精英神兽'}最多携带 ${C.ELITE.LEGENDS} 只传说/幻之宝可梦（当前 ${legends} 只）`);
      }
      return { ok: errors.length === 0, errors, legends, megas };
    }

    /* ---------------- 单场 1:1 高速战斗模拟 ---------------- */

    function simulateOneBattle(teamInputs, boss, options = {}) {
      const eliteTier = options.eliteTier || 0;
      const isNight = options.isNight ?? (boss.when === 'night' || !!boss.moon);
      const weatherKey = options.weather !== undefined ? options.weather : boss.weather;
      const weatherDamage = resolveBossWeatherDamage(boss, weatherKey, options.weatherDamage);
      const rng = options.rng || Math.random;
      const recordMeter = !!options.meter;

      const cfg = options._cfg || getBossConfig(boss, eliteTier, teamInputs);
      const zoneLevel = cfg.zoneLevel;
      const cn = cfg.enemyPower;

      // 预计算本场 18 属性天气+昼夜倍率表（含周二传说超级首领专属 weatherDamage 覆写）
      const wMultByType = options._wMultByType || (() => {
        const map = Object.create(null);
        for (const t of Object.keys(DATA.types)) map[t] = weatherMult(weatherKey, isNight, t, weatherDamage);
        return map;
      })();

      function initFighter(src, isFoe, idx) {
        const lv = isFoe ? src.level : Math.min(src.level, zoneLevel);
        const st = statsOf(src, zoneLevel, isFoe ? 0 : cfg.elite);
        const mh = Math.floor(st.hp * hpLevelScale(lv) * (src.hpMult || 1));
        const compiled = getCompiledMoves(src);
        return {
          uid: src.uid || (isFoe ? 'boss' : `ally:${idx}`),
          id: src.id,
          level: src.level,
          shiny: !!src.shiny,
          rank: rankOf(src),
          taste: src.taste || null,
          ban: Array.isArray(src.ban) && src.ban.length ? src.ban : null,
          foe: isFoe,
          _source: src._source,
          _shinyBonus: src._shinyBonus,
          elite: src.elite || 0,
          hpMult: src.hpMult || 1,
          rage: isFoe ? 0 : undefined,
          rageMax: isFoe ? C.LEGEND_ZONE.RAGE : undefined,
          hp: mh,
          _maxHp: mh,
          _lv: lv,
          _st: st,
          _types: DEX[src.id].types,
          _dmg: compiled.dmg.filter((x) => x.lv <= src.level),
          _sts: compiled.sts.filter((x) => x.lv <= src.level),
        };
      }

      const allies = [];
      for (let i = 0; i < Math.min(C.TEAM_SIZE, teamInputs.length); i++) {
        allies.push(initFighter(teamInputs[i], false, i));
      }
      const foe = initFighter(cfg.enemyTemplate, true, 0);
      const bossMaxHp = foe._maxHp;

      // 预计算每只友军对 Boss 的单招最小伤害上界（用于 O(1) 跳过不可能秒杀 Boss 的 pickKoMove）
      const allyMaxMinDmg = new Float64Array(allies.length);
      for (let i = 0; i < allies.length; i++) {
        const a = allies[i];
        if (a.id === DITTO_ID) {
          allyMaxMinDmg[i] = 1e9;
          continue;
        }
        const lvGap = C.LEVEL_GAP ** (a._lv - foe._lv);
        let top = 0;
        for (let k = 0; k < a._dmg.length; k++) {
          const d = a._dmg[k];
          const eff = typeEff(d.type, foe._types);
          if (eff === 0) continue;
          const off = d.isPhys ? a._st.atk : a._st.spa;
          // 考虑 Boss 可能因睡眠/冰冻降防（×0.75），取最低防御作为安全上界
          const minDef = Math.max(1, (d.isPhys ? foe._st.def : foe._st.spd) * 0.75);
          const dmg = Math.floor(((2 * a._lv / 5 + 2) * d.minPower * maxPowerMultOf(d.key) * off / minDef / 50 + 2) * d.stab * (wMultByType[d.type] ?? 1) * eff * lvGap * 0.85);
          if (dmg > top) top = dmg;
        }
        allyMaxMinDmg[i] = top;
      }

      const battle = {
        elite: cfg.elite,
        power: cfg.power,
        turn: 0,
        calm: 0,
        actions: 0,
        queue: [],
        sr: Object.create(null),
      };

      const missPity = new WeakSet();
      const meter = recordMeter
        ? { dealt: Object.create(null), dot: Object.create(null), taken: Object.create(null), ko: Object.create(null), dotOwner: null }
        : null;

      function calcDamage(att, def, mv, eff, isCrit, roll) {
        const aSt = att._st;
        const dSt = def._st;
        const isPhys = mv.cat === 'phys';
        const off = isPhys ? aSt.atk * statusStatMult(att, 'atk') : aSt.spa * statusStatMult(att, 'spa');
        const defv = isPhys ? dSt.def * statusStatMult(def, 'def') : dSt.spd * statusStatMult(def, 'spd');
        const stabWeather = mv.typeless
          ? 1
          : (att._types.includes(mv.type) ? 1.5 : 1) * (wMultByType[mv.type] ?? 1);
        const effPow = mv.power * powerCondMult(mv.key, att, def);
        const base = (2 * att._lv / 5 + 2) * effPow * off / defv / 50 + 2;
        const lvGap = C.LEVEL_GAP ** (att._lv - def._lv);
        return Math.max(1, Math.floor(base * stabWeather * eff * lvGap * (isCrit ? C.CRIT_MULT : 1) * roll));
      }

      function dittoTransform(att, def) {
        if (att.id !== DITTO_ID || def.id === DITTO_ID) return att;
        const tmp = { ...att, id: def.id };
        const st = statsOf(tmp, zoneLevel, att.foe ? 0 : cfg.elite);
        const compiled = getCompiledMoves(tmp);
        return {
          ...tmp,
          _st: st,
          _types: DEX[tmp.id].types,
          _dmg: compiled.dmg.filter((x) => x.lv <= tmp.level),
          _sts: compiled.sts.filter((x) => x.lv <= tmp.level),
        };
      }

      function pickBestMove(att, defs) {
        const isArr = Array.isArray(defs);
        const aSt = att._st;
        const aAtk = aSt.atk * statusStatMult(att, 'atk');
        const aSpa = aSt.spa * statusStatMult(att, 'spa');
        const lvTerm = 2 * att._lv / 5 + 2;
        const dmgs = att._dmg;

        let bestMv = null;
        let bestScore = 0;

        if (!isArr) {
          const dSt = defs._st;
          const dDef = Math.max(1, dSt.def * statusStatMult(defs, 'def'));
          const dSpd = Math.max(1, dSt.spd * statusStatMult(defs, 'spd'));
          const dTypes = defs._types;
          for (let i = 0; i < dmgs.length; i++) {
            const d = dmgs[i];
            const eff = typeEff(d.type, dTypes);
            if (eff === 0) continue;
            const sc = (lvTerm * d.power * selectPowerMult(d.key, att, defs) * (d.isPhys ? aAtk / dDef : aSpa / dSpd) / 50 + 2)
              * d.accRate * d.stab * (wMultByType[d.type] ?? 1) * eff;
            if (sc > bestScore) { bestScore = sc; bestMv = d.mv; }
          }
        } else {
          const n = defs.length;
          for (let i = 0; i < dmgs.length; i++) {
            const d = dmgs[i];
            const off = d.isPhys ? aAtk : aSpa;
            const mult = d.accRate * d.stab * (wMultByType[d.type] ?? 1);
            let sc = 0;
            for (let j = 0; j < n; j++) {
              const dj = defs[j];
              const eff = typeEff(d.type, dj._types);
              if (eff === 0) continue;
              const defv = Math.max(1, (d.isPhys ? dj._st.def * statusStatMult(dj, 'def') : dj._st.spd * statusStatMult(dj, 'spd')));
              sc += (lvTerm * d.power * selectPowerMult(d.key, att, dj) * off / defv / 50 + 2) * mult * eff;
            }
            if (sc > bestScore) { bestScore = sc; bestMv = d.mv; }
          }
        }

        if (!bestMv) {
          if (dmgs.length > 0) return STRUGGLE_OBJ;
          return bestMoveFallback(att, isArr ? defs[0]._types : defs._types);
        }
        return bestMv;
      }

      function pickKoMove(att, def, isAlly, allyIdx) {
        if (isAlly && allyIdx >= 0 && def.hp > allyMaxMinDmg[allyIdx]) return null;
        const effAtt = dittoTransform(att, def);
        const targetHp = def.hp;
        const defTypes = def._types;
        const dmgs = effAtt._dmg;
        const aAtk = effAtt._st.atk * statusStatMult(effAtt, 'atk');
        const aSpa = effAtt._st.spa * statusStatMult(effAtt, 'spa');
        const dDef = def._st.def * statusStatMult(def, 'def');
        const dSpd = def._st.spd * statusStatMult(def, 'spd');
        const lvTerm = 2 * effAtt._lv / 5 + 2;
        const lvGap = C.LEVEL_GAP ** (effAtt._lv - def._lv);

        let best = null;
        for (let i = 0; i < dmgs.length; i++) {
          const d = dmgs[i];
          const eff = typeEff(d.type, defTypes);
          if (eff === 0) continue;
          const base = lvTerm * d.minPower * powerCondMult(d.key, effAtt, def) * (d.isPhys ? aAtk / dDef : aSpa / dSpd) / 50 + 2;
          const minDmg = Math.max(1, Math.floor(base * d.stab * (wMultByType[d.type] ?? 1) * eff * lvGap * 0.85));
          const scaled = isAlly ? minDmg : Math.max(1, Math.round(minDmg * cn));
          if (scaled < targetHp) continue;
          if (!best || d.acc > best.acc || (d.acc === best.acc && d.power > best.power)) {
            best = d.mv;
          }
        }
        return best ? { att: effAtt, mv: best } : null;
      }

      function pickStatusMove(att, def) {
        const sts = att._sts;
        if (!sts.length) return null;
        let picked = null;
        const defTypes = def._types;
        for (let i = 0; i < sts.length; i++) {
          const s = sts[i];
          if (canGetStatus(def, s.status) && typeEff(s.type, defTypes, true) !== 0) {
            picked = s;
          }
        }
        return picked;
      }

      // 预计算 Boss 反击技能表（对每只 ally 固定，仅首次查表后缓存；v0.6.0 若指定招被免疫则改选有效招）
      const bossCounterCache = Object.create(null);
      function pickNamedOrWeakMove(bossMon, target, forcedKey) {
        if (forcedKey && MOVE_OBJ_CACHE[forcedKey] && !(target && typeEff(MOVE_OBJ_CACHE[forcedKey].type, target._types, true) === 0)) {
          return MOVE_OBJ_CACHE[forcedKey];
        }
        const mainMv = target ? pickBestMove(bossMon, target) : null;
        const tTypes = target ? target._types : [];
        const bTypes = bossMon._types;
        let bestNonStab = null, bestAny = null;
        for (let i = 0; i < bossMon._dmg.length; i++) {
          const d = bossMon._dmg[i];
          if (d.key === mainMv?.key) continue;
          if (typeEff(d.type, tTypes, true) === 0) continue;
          if (!bestAny || d.power < bestAny.power) bestAny = d;
          if (!bTypes.includes(d.type) && (!bestNonStab || d.power < bestNonStab.power)) bestNonStab = d;
        }
        const chosen = bestNonStab || bestAny;
        return chosen ? chosen.mv : mainMv;
      }

      function pickCounterMove(bossMon, target) {
        const cacheKey = target.id;
        if (bossCounterCache[cacheKey]) return bossCounterCache[cacheKey];
        const bTypes = bossMon._types;
        const tTypes = target._types;
        const seen = new Set();
        const stabList = [];
        for (let i = 0; i < bossMon._dmg.length; i++) {
          const d = bossMon._dmg[i];
          if (seen.has(d.key)) continue;
          if (bTypes.includes(d.type) && typeEff(d.type, tTypes, true) !== 0) {
            seen.add(d.key);
            stabList.push(d);
          }
        }
        if (!stabList.length) return pickNamedOrWeakMove(bossMon, target, null);
        stabList.sort((a, b) => a.power - b.power);
        const mv = stabList[(stabList.length - 1) >> 1].mv;
        bossCounterCache[cacheKey] = mv;
        return mv;
      }

      function rollAttack(att, def, forcedMv, pityKey) {
        if (!forcedMv && att.id === DITTO_ID && def.id !== DITTO_ID) {
          att = dittoTransform(att, def);
        }
        const mv = forcedMv || pickBestMove(att, def);
        const res = { move: mv, damage: 0, miss: false, crit: false, eff: 1, nothing: false };
        if (mv.power <= 0) { res.nothing = true; return res; }
        if (pityKey && missPity.has(pityKey)) {
          missPity.delete(pityKey);
        } else if (rng() * 100 > mv.acc) {
          if (pityKey) missPity.add(pityKey);
          res.miss = true;
          return res;
        }
        res.eff = mv.typeless ? 1 : typeEff(mv.type, def._types);
        if (res.eff === 0) return res;
        const hpws = mv.typeless ? null : hitPowers(mv.key, rng);
        if (hpws) {
          let total = 0;
          let anyCrit = false;
          const hits = new Array(hpws.length);
          for (let i = 0; i < hpws.length; i++) {
            const cr = rng() < C.CRIT_CHANCE;
            const d = calcDamage(att, def, { ...mv, power: hpws[i] }, res.eff, cr, 0.85 + rng() * 0.15);
            hits[i] = { d, crit: cr };
            total += d;
            if (cr) anyCrit = true;
          }
          res.hits = hits;
          res.damage = total;
          res.crit = anyCrit;
          return res;
        }
        res.crit = rng() < C.CRIT_CHANCE;
        res.damage = calcDamage(att, def, mv, res.eff, res.crit, 0.85 + rng() * 0.15);
        return res;
      }

      function scaleAttack(res, factor) {
        if (!res.damage) return;
        if (!res.hits) {
          res.damage = Math.max(1, Math.round(res.damage * factor));
          return;
        }
        let sum = 0;
        for (let i = 0; i < res.hits.length; i++) {
          const d = Math.max(1, Math.round(res.hits[i].d * factor));
          res.hits[i].d = d;
          sum += d;
        }
        res.damage = sum;
      }

      function capHitsToHp(res, target) {
        if (!res.hits || !res.damage) return;
        let rem = target.hp, i = 0, sum = 0;
        let anyCrit = false;
        while (i < res.hits.length && rem > 0) {
          const h = res.hits[i++];
          rem -= h.d;
          sum += h.d;
          if (h.crit) anyCrit = true;
        }
        res.hits.length = i;
        res.damage = sum;
        res.crit = anyCrit;
      }

      function applyDrain(att, res, prevTargetHp) {
        const rate = C.DRAIN?.[res.move.key];
        if (!rate) return;
        const dealt = Math.min(res.damage, prevTargetHp);
        if (!dealt || att.hp <= 0) return;
        const heal = Math.min(att._maxHp - att.hp, Math.max(1, Math.ceil(att._maxHp * rate)));
        if (heal > 0) att.hp += heal;
      }

      function aliveAllies() {
        const out = [];
        for (let i = 0; i < allies.length; i++) if (allies[i].hp > 0) out.push(allies[i]);
        return out;
      }

      function buildQueue() {
        const list = [];
        for (let i = 0; i < allies.length; i++) {
          const m = allies[i];
          if (m.hp > 0) {
            list.push({ side: 0, idx: i, mon: m, spe: m._st.spe * (m.status === 'paralysis' ? 0.25 : 1) });
          }
        }
        if (foe.hp > 0) {
          list.push({ side: 1, idx: -1, mon: foe, spe: foe._st.spe * (foe.status === 'paralysis' ? 0.25 : 1) });
        }
        list.sort((a, b) => (b.spe - a.spe) || (rng() - 0.5));
        battle.queue = list;
      }

      function preTurnStatus(mon, isAlly) {
        const st = mon.status;
        if ((st === 'sleep' || st === 'freeze') && !isAlly && mon.rageMax != null) {
          const lost = mon.lost || 0;
          if (lost < Math.min(ST.bossStatus.LOCK_MAX, mon.stCap ?? Infinity) &&
              (st === 'sleep' ? lost < mon.sleep : rng() >= ST.thaw)) {
            mon.lost = lost + 1;
            battle.actions += 0.5;
            return true;
          }
          clearBossLockStatus(mon);
        } else if (st === 'sleep') {
          if (mon.sleep > 0) { mon.sleep--; battle.actions += 0.5; return true; }
          delete mon.status;
          delete mon.sleep;
        } else if (st === 'freeze') {
          if (rng() >= ST.thaw) { battle.actions += 0.5; return true; }
          delete mon.status;
        } else if (st === 'paralysis') {
          mon.bit = (mon.bit || 0) + 1;
          if (rng() < ST.fullPara) { battle.actions += 0.5; return true; }
        }

        if (mon.confused) {
          if (--mon.confused <= 0) {
            delete mon.confused;
          } else if (rng() < ST.confSelfHit) {
            const dmg = Math.max(1, Math.floor((2 * mon._lv / 5 + 2) * 40 * mon._st.atk / mon._st.def / 50 + 2));
            battle.calm = 0;
            battle.actions += 0.75;
            mon.hp = Math.max(0, mon.hp - dmg);
            if (isAlly && mon.hp <= 0 && meter) meter.ko[mon.uid] = 1;
            return true;
          }
        }
        return false;
      }

      function postTurnStatus(mon, isAlly) {
        const st = mon.status;
        if (st === 'paralysis') {
          const cap = mon.stCap ?? ST.fx.PARA_TURNS;
          if (cap && (mon.bit || 0) >= cap) {
            delete mon.status;
            delete mon.bit;
            delete mon.stCap;
          }
          return;
        }
        if (st !== 'burn' && st !== 'poison') return;
        const isBoss = !isAlly && mon.rageMax != null;
        const dmg = Math.max(1, Math.floor(mon._maxHp / (isBoss ? bossHurtDiv(mon) : 8)));
        battle.calm = 0;
        battle.actions += 0.5;
        mon.hp = Math.max(0, mon.hp - dmg);
        if (meter && isBoss && meter.dotOwner) {
          meter.dealt[meter.dotOwner] = (meter.dealt[meter.dotOwner] || 0) + dmg;
          meter.dot[meter.dotOwner] = (meter.dot[meter.dotOwner] || 0) + dmg;
        }
        if (isAlly && mon.hp <= 0 && meter) meter.ko[mon.uid] = 1;
        const maxTurns = isBoss ? ST.bossStatus.DOT_TURNS : ST.fx.DOT_TURNS;
        mon.bit = (mon.bit || 0) + 1;
        if (maxTurns && mon.bit >= maxTurns && mon.hp > 0) {
          delete mon.status;
          delete mon.bit;
        }
      }

      function doAttack(att, def, isAlly, allyIdx) {
        battle.actions += 1;
        const ko = pickKoMove(att, def, isAlly, allyIdx);
        const stMv = !ko ? pickStatusMove(att, def) : null;
        if (stMv) {
          const effAtt = dittoTransform(att, def);
          if (rng() < ST.moveChance || pickBestMove(effAtt, def).typeless) {
            if (typeEff(stMv.type, def._types, true) !== 0 &&
                rng() * 100 < stMv.chance * statusResistMult(def, battle, stMv.status)) {
              inflictStatus(def, stMv.status, rng);
              recordStatusLand(battle, def, stMv.status, rng);
              battle.calm = 0;
              if (meter && isAlly && (stMv.status === 'burn' || stMv.status === 'poison')) {
                meter.dotOwner = att.uid;
              }
            }
            return 0;
          }
        }
        const res = ko ? rollAttack(ko.att, def, ko.mv, att) : rollAttack(att, def, null, att);
        if (!isAlly) scaleAttack(res, cn);
        if (res.damage) battle.calm = 0;
        capHitsToHp(res, def);
        if (res.hits && res.hits.length > 1) battle.actions += (res.hits.length - 1) * 0.35;
        const prevHp = def.hp;
        def.hp = Math.max(0, def.hp - res.damage);
        if (!isAlly && prevHp > 0 && def.hp <= 0) battle.actions += 0.6;
        applyDrain(att, res, prevHp);
        if (meter) {
          if (isAlly && res.damage > 0) meter.dealt[att.uid] = (meter.dealt[att.uid] || 0) + res.damage;
          if (!isAlly && res.damage > 0) meter.taken[def.uid] = (meter.taken[def.uid] || 0) + res.damage;
          if (!isAlly && def.hp <= 0) meter.ko[def.uid] = 1;
        }
        if (res.damage && def.hp > 0) {
          const cureSpec = POWER_IF[res.move.key];
          if (cureSpec?.cure && cureSpec.foe?.includes(def.status)) {
            delete def.bit;
            clearBossLockStatus(def);
          }
          if (def.status === 'freeze' && res.move.type === 'fire') clearBossLockStatus(def);
          const sec = effectOfMove(res.move.key, rng);
          if (sec && rng() * 100 < sec.chance * statusResistMult(def, battle, sec.status) && canGetStatus(def, sec.status)) {
            inflictStatus(def, sec.status, rng);
            recordStatusLand(battle, def, sec.status, rng);
            if (meter && isAlly && (sec.status === 'burn' || sec.status === 'poison')) {
              meter.dotOwner = att.uid;
            }
          }
        }
        return res.damage;
      }

      function doBossRage() {
        if (foe.hp <= 0) return;
        if (foe.status === 'sleep' || foe.status === 'freeze') return;
        if (foe.status === 'paralysis' && rng() < ST.bossStatus.PARA_BLOCK) return;
        const targets = aliveAllies();
        const teamSize = C.TEAM_SIZE || 6;
        const rageDiv = C.LEGEND_ZONE.RAGE_TEAM ? Math.max(1, Math.min(teamSize, targets.length)) : teamSize;
        foe.rage = Math.min(foe.rageMax, foe.rage + teamSize / rageDiv);
        const isBurst = foe.rage >= foe.rageMax - 1e-9;
        if (!targets.length) return;

        const burstSharedMv = isBurst && !boss.burst ? pickBestMove(foe, targets) : null;
        const strike = (t, mult) => {
          const burstImm = isBurst && boss.burst && MOVE_OBJ_CACHE[boss.burst] && typeEff(MOVE_OBJ_CACHE[boss.burst].type, t._types, true) === 0;
          const mv = isBurst
            ? (boss.burst && !burstImm ? pickNamedOrWeakMove(foe, t, boss.burst) : (burstImm ? pickBestMove(foe, t) : burstSharedMv))
            : (boss.counter ? pickNamedOrWeakMove(foe, t, boss.counter) : pickCounterMove(foe, t));
          const res = rollAttack(foe, t, mv, foe);
          if (res.damage) {
            scaleAttack(res, cn * mult);
            battle.calm = 0;
          }
          capHitsToHp(res, t);
          const prevHp = t.hp;
          t.hp = Math.max(0, t.hp - res.damage);
          if (prevHp > 0 && t.hp <= 0) battle.actions += 0.6;
          if (meter) {
            if (res.damage > 0) meter.taken[t.uid] = (meter.taken[t.uid] || 0) + res.damage;
            if (t.hp <= 0) meter.ko[t.uid] = 1;
          }
        };

        if (isBurst) {
          foe.rage = 0;
          battle.actions += 2.5 + 0.1 * targets.length;
          for (let i = 0; i < targets.length; i++) strike(targets[i], C.LEGEND_ZONE.BURST);
        } else {
          battle.actions += 1;
          const t = targets[Math.floor(rng() * targets.length)];
          strike(t, C.LEGEND_ZONE.COUNTER);
        }
      }

      buildQueue();

      let won = false;
      let reason = 'ko';

      while (true) {
        if (foe.hp <= 0) { won = true; reason = 'ko'; break; }
        const live = aliveAllies();
        if (!live.length) { won = false; reason = 'wipe'; break; }

        if (!battle.queue.length) {
          battle.turn++;
          if (foe.lockCd > 0) foe.lockCd--;
          if (++battle.calm > C.STALL_ROUNDS || battle.turn > C.MAX_ROUNDS) {
            let hpSum = 0, maxSum = 0;
            for (let i = 0; i < live.length; i++) { hpSum += live[i].hp; maxSum += live[i]._maxHp; }
            won = !battle.elite && (hpSum / maxSum) > (foe.hp / bossMaxHp);
            reason = 'stall';
            break;
          }
          buildQueue();
        }

        const actor = battle.queue.shift();
        if (!actor) continue;
        const isAlly = actor.side === 0;
        const mon = actor.mon;
        if (mon.hp <= 0) continue;

        const targets = isAlly ? (foe.hp > 0 ? [foe] : []) : aliveAllies();
        if (!targets.length) continue;

        const skipped = preTurnStatus(mon, isAlly);
        let allyDealt = 0;

        if (!skipped) {
          if (isAlly) {
            rng(); // 与游戏 qn(La, za) 一致
            allyDealt = doAttack(mon, foe, true, actor.idx);
          } else {
            const picked = targets[Math.floor(rng() * targets.length)];
            doAttack(foe, picked, false, -1);
          }
        }

        if (foe.hp <= 0) { won = true; reason = 'ko'; break; }
        if (!aliveAllies().length) { won = false; reason = 'wipe'; break; }

        if (mon.hp > 0) {
          postTurnStatus(mon, isAlly);
          if (foe.hp <= 0) { won = true; reason = 'ko'; break; }
          if (!aliveAllies().length) { won = false; reason = 'wipe'; break; }
        }

        if (isAlly && !skipped && allyDealt > 0) {
          doBossRage();
          if (foe.hp <= 0) { won = true; reason = 'ko'; break; }
          if (!aliveAllies().length) { won = false; reason = 'wipe'; break; }
        }
      }

      const survivors = aliveAllies();
      let allyHpSum = 0, allyMaxSum = 0;
      for (let i = 0; i < allies.length; i++) { allyHpSum += allies[i].hp; allyMaxSum += allies[i]._maxHp; }

      return {
        won,
        reason,
        turns: battle.turn,
        actions: battle.actions,
        bossHpLeft: foe.hp,
        bossMaxHp,
        bossHpPct: foe.hp / bossMaxHp,
        survivors: survivors.length,
        teamSize: allies.length,
        allyHpPct: allyHpSum / Math.max(1, allyMaxSum),
        meter,
      };
    }

    /* ---------------- 批量蒙特卡洛统计 ---------------- */

    function simulateTeam(teamInputs, boss, options = {}) {
      const runs = options.runs || 500;
      const seed = options.seed ?? 1337;
      const rng = createRng(seed);
      const wantMeter = options.meter !== false;
      const eliteTier = options.eliteTier || 0;
      const isNight = options.isNight ?? (boss.when === 'night' || !!boss.moon);
      const weather = options.weather !== undefined ? options.weather : boss.weather;
      const weatherDamage = resolveBossWeatherDamage(boss, weather, options.weatherDamage);

      const cfg = getBossConfig(boss, eliteTier, teamInputs);
      const wMultByType = Object.create(null);
      for (const t of Object.keys(DATA.types)) wMultByType[t] = weatherMult(weather, isNight, t, weatherDamage);

      let wins = 0, totalTurns = 0, winTurns = 0, totalActions = 0, winActions = 0, totalSurvivors = 0;
      let lossBossHpSum = 0, losses = 0, stalls = 0;

      const perMon = Object.create(null);
      const uids = [];
      for (let i = 0; i < teamInputs.length; i++) {
        const uid = teamInputs[i].uid || `ally:${i}`;
        uids.push(uid);
        perMon[uid] = { uid, id: teamInputs[i].id, dealt: 0, dot: 0, taken: 0, ko: 0 };
      }

      const simOpts = { eliteTier, isNight, weather, rng, meter: wantMeter, _cfg: cfg, _wMultByType: wMultByType };
      for (let r = 0; r < runs; r++) {
        const res = simulateOneBattle(teamInputs, boss, simOpts);
        totalTurns += res.turns;
        totalActions += res.actions;
        if (res.reason === 'stall') stalls++;
        if (res.won) {
          wins++;
          winTurns += res.turns;
          winActions += res.actions;
          totalSurvivors += res.survivors;
        } else {
          losses++;
          lossBossHpSum += res.bossHpPct;
        }
        if (wantMeter && res.meter) {
          for (let i = 0; i < uids.length; i++) {
            const uid = uids[i];
            const pm = perMon[uid];
            pm.dealt += res.meter.dealt[uid] || 0;
            pm.dot += res.meter.dot[uid] || 0;
            pm.taken += res.meter.taken[uid] || 0;
            pm.ko += res.meter.ko[uid] || 0;
          }
        }
      }

      const winRate = wins / runs;
      const margin95 = 1.96 * Math.sqrt(winRate * (1 - winRate) / Math.max(1, runs));

      return {
        runs,
        wins,
        losses,
        stalls,
        winRate,
        margin95,
        avgTurns: totalTurns / runs,
        avgWinTurns: wins ? winTurns / wins : 0,
        avgActions: totalActions / runs,
        avgWinActions: wins ? winActions / wins : 0,
        avgSurvivors: wins ? totalSurvivors / wins : 0,
        avgLossBossHpPct: losses ? lossBossHpSum / losses : 0,
        bossMaxHp: cfg.bossHp,
        aura: cfg.aura,
        perMon: uids.map((uid) => {
          const m = perMon[uid];
          return {
            uid: m.uid,
            id: m.id,
            avgDealt: m.dealt / runs,
            avgDot: m.dot / runs,
            avgTaken: m.taken / runs,
            koRate: m.ko / runs,
          };
        }),
      };
    }

    /* ---------------- 单体快速启发式评分（供自动配队初筛与后续“推荐养成”复用） ---------------- */

    function expectedMoveDps(att, def, zoneLevel, weatherKey, isNight, forcedKey = null, eliteTier = 0, weatherDamage = null) {
      if (att.id === DITTO_ID && def.id !== DITTO_ID) att = { ...att, id: def.id };
      const aTypes = DEX[att.id].types;
      const dTypes = DEX[def.id].types;
      const aSt = statsOf(att, zoneLevel, att.foe ? 0 : eliteTier);
      const dSt = statsOf(def, zoneLevel, def.foe ? 0 : eliteTier);
      const aLv = lvlOf(att, zoneLevel);
      const dLv = lvlOf(def, zoneLevel);
      let best = 0;
      const list = forcedKey ? [[0, forcedKey]] : learnOf(att);
      for (const [lv, key] of list) {
        if (lv > att.level || (!forcedKey && BLACKLIST.has(key))) continue;
        const m = MOVES[key];
        const pw = m ? MOVE_POWER_CACHE[key] : 0;
        if (pw <= 0) continue;
        const isPhys = m.cat === 'phys';
        const base = (2 * aLv / 5 + 2) * pw * (isPhys ? aSt.atk : aSt.spa) / Math.max(1, isPhys ? dSt.def : dSt.spd) / 50 + 2;
        const val = base * (MOVE_ACC_CACHE[key] / 100) * (aTypes.includes(m.type) ? 1.5 : 1) * weatherMult(weatherKey, isNight, m.type, weatherDamage) * typeEff(m.type, dTypes);
        if (val > best) best = val;
      }
      return best * (C.LEVEL_GAP ** (aLv - dLv));
    }

    function scoreMonAgainstBoss(mon, boss, options = {}) {
      const eliteTier = options.eliteTier || 0;
      const isNight = options.isNight ?? (boss.when === 'night' || !!boss.moon);
      const weatherKey = options.weather !== undefined ? options.weather : boss.weather;
      const weatherDamage = resolveBossWeatherDamage(boss, weatherKey, options.weatherDamage);
      const cfg = getBossConfig(boss, eliteTier, [mon]);
      const zoneLevel = cfg.zoneLevel;
      const foe = cfg.enemyTemplate;

      const ally = { ...mon, foe: false };
      const allyHp = maxHpOf(ally, zoneLevel, true, cfg.elite);
      const allyDps = expectedMoveDps(ally, foe, zoneLevel, weatherKey, isNight, null, cfg.elite, weatherDamage);
      const bossDpsDirect = expectedMoveDps(foe, ally, zoneLevel, weatherKey, isNight, null, cfg.elite, weatherDamage);
      const bossDpsBurstRaw = expectedMoveDps(foe, ally, zoneLevel, weatherKey, isNight, boss.burst || null, cfg.elite, weatherDamage);
      const bossDpsBurst = bossDpsBurstRaw > 0 ? bossDpsBurstRaw : bossDpsDirect;
      // 精确估算 Boss 反击招式伤害（优先 boss.counter，否则中位本系有效招，避免把克制补盲招错当反击）
      let counterKey = boss.counter || null;
      if (counterKey && (!MOVE_OBJ_CACHE[counterKey] || typeEff(MOVE_OBJ_CACHE[counterKey].type, DEX[ally.id].types, true) === 0)) {
        counterKey = null;
      }
      if (!counterKey) {
        const bTypes = DEX[foe.id].types;
        const aTypes = DEX[ally.id].types;
        const stabCands = [];
        const seenStab = new Set();
        for (const d of SPECIES_DMG_MOVES[foe.id]) {
          if (d.lv > foe.level || seenStab.has(d.key)) continue;
          if (bTypes.includes(d.type) && typeEff(d.type, aTypes, true) !== 0) {
            seenStab.add(d.key);
            stabCands.push(d);
          }
        }
        if (stabCands.length) {
          stabCands.sort((a, b) => a.power - b.power);
          counterKey = stabCands[(stabCands.length - 1) >> 1].key;
        }
      }
      const bossDpsCounterRaw = counterKey ? expectedMoveDps(foe, ally, zoneLevel, weatherKey, isNight, counterKey, cfg.elite, weatherDamage) : 0;
      const bossDpsCounter = bossDpsCounterRaw > 0 ? bossDpsCounterRaw : bossDpsDirect;
      const bossThreat = (bossDpsDirect / C.TEAM_SIZE + C.LEGEND_ZONE.COUNTER * bossDpsCounter + (C.TEAM_SIZE / C.LEGEND_ZONE.RAGE) * C.LEGEND_ZONE.BURST * bossDpsBurst) * cfg.enemyPower;
      const survivalTurns = allyHp / Math.max(1, bossThreat);

      const canBurn = canGetStatus(foe, 'burn');
      const canPoison = canGetStatus(foe, 'poison');
      let dotProb = 0, burnProb = 0, poisonProb = 0, lockProb = 0, paraProb = 0;

      let stMv = null;
      const compiled = getCompiledMoves(ally);
      for (const s of compiled.sts) {
        if (s.lv <= ally.level && canGetStatus(foe, s.status) && typeEff(s.type, DEX[foe.id].types, true) !== 0) {
          stMv = s;
        }
      }
      if (stMv) {
        const effP = ST.moveChance * (stMv.chance / 100) * statusResistMult(foe, null, stMv.status);
        if (stMv.status === 'burn') { dotProb += effP; burnProb += effP; }
        if (stMv.status === 'poison') { dotProb += effP; poisonProb += effP; }
        if (stMv.status === 'sleep' || stMv.status === 'freeze') lockProb += effP;
        if (stMv.status === 'paralysis') paraProb += effP;
      }

      let bestKey = null, bestSc = -1;
      const aSt = statsOf(ally, zoneLevel, cfg.elite), dSt = statsOf(foe, zoneLevel, 0);
      for (const d of compiled.dmg) {
        if (d.lv > ally.level) continue;
        const sc = d.power * (d.isPhys ? aSt.atk / dSt.def : aSt.spa / dSt.spd) * d.accRate * d.stab * weatherMult(weatherKey, isNight, d.type, weatherDamage) * typeEff(d.type, DEX[foe.id].types);
        if (sc > bestSc) { bestSc = sc; bestKey = d.key; }
      }
      const secRow = bestKey ? ST.moves[bestKey] : null;
      if (secRow) {
        const st = secRow[0] === 'tri' ? 'burn' : secRow[0];
        if (canGetStatus(foe, st)) {
          const effP = (1 - (stMv ? ST.moveChance : 0)) * (MOVE_ACC_CACHE[bestKey] / 100) * (Math.min(secRow[1], MOVE_CAP_CACHE[bestKey]) / 100) * statusResistMult(foe, null, st);
          if (st === 'burn') { dotProb += effP; burnProb += effP; }
          if (st === 'poison') { dotProb += effP; poisonProb += effP; }
          if (st === 'sleep' || st === 'freeze') lockProb += effP;
          if (st === 'paralysis') paraProb += effP;
        }
      }

      // 吸血招式（如终极吸取 / 吸取拳 / 木角）可显著拉长单宠承伤回合
      const drainRate = bestKey ? (C.DRAIN?.[bestKey] || 0) : 0;
      const netThreat = Math.max(1, bossThreat - allyHp * drainRate * 0.85);
      const effSurvival = allyHp / netThreat;

      const dotTick = (canBurn || canPoison) ? cfg.bossHp / bossHurtDiv(foe) : 0;
      const dotUptime = (ST.bossStatus.DOT_TURNS * dotProb) / (ST.bossStatus.DOT_TURNS * dotProb + 1);
      // 烧伤降低物理 Boss 25% 伤害、中毒降低特攻 Boss 25% 伤害，折算为全队减伤价值
      const foeSp = DEX[foe.id].stats;
      const bossIsPhys = foeSp.atk >= foeSp.spa;
      const relevantDebuffP = bossIsPhys ? burnProb : poisonProb;
      const debuffUptime = (ST.bossStatus.DOT_TURNS * relevantDebuffP) / (ST.bossStatus.DOT_TURNS * relevantDebuffP + 1);

      // 真实精英战通常在 14~24 回合内分出胜负；对 survivalTurns 做 18 回合主窗口封顶 + 递减尾项
      const effTurns = Math.min(effSurvival, 18);
      const tailTurns = Math.max(0, Math.min(effSurvival - 18, 12)) * 0.25;
      const dotTotal = dotTick * dotUptime * effTurns + debuffUptime * 0.08 * cfg.bossHp * Math.min(1, effSurvival / 6);
      const directTotal = allyDps * (effTurns + tailTurns);
      const lockBonus = lockProb * 0.22 * cfg.bossHp * Math.min(1, effSurvival / 6);
      const paraBonus = paraProb * 0.14 * cfg.bossHp * Math.min(1, effSurvival / 6);
      const sp = DEX[mon.id].stats;
      const bst = sp.hp + sp.atk + sp.def + sp.spa + sp.spd + sp.spe;
      const monRank = rankOf(mon);
      const effRank = effectiveRank(ally, cfg.elite);
      // 速刷爆发评分：扣除未禁变化技导致的 35% 空转惩罚，奖励先手快于 Boss，同时保留最低承伤门槛
      const effBurstDps = allyDps * (stMv ? (1 - ST.moveChance) : 1);
      const speedEdge = aSt.spe > dSt.spe ? 1.08 : (aSt.spe === dSt.spe ? 1.03 : 1.0);
      const burstScore = effBurstDps * speedEdge * Math.min(1, effSurvival / 2.2);

      return {
        mon,
        isLegend: !!DEX[mon.id].legend,
        isMega: isMegaMon(mon),
        bst,
        rank: monRank,
        effRank,
        monSpe: aSt.spe,
        foeSpe: dSt.spe,
        bestMoveKey: bestKey,
        statusMoveKey: stMv?.key || null,
        directTotal,
        dotTotal,
        lockBonus,
        paraBonus,
        paraProb,
        survivalTurns: effSurvival,
        allyDps,
        effBurstDps,
        burstScore,
        totalScore: directTotal + dotTotal * 0.85 + lockBonus + paraBonus,
      };
    }

    /* ---------------- 自动高胜率阵容搜索 v2（多原型种子 + 神兽/Mega 联合换位 + 抗过拟合复筛 + 弱槽双换） ---------------- */

    function buildSearchPlan(poolMons, boss, options = {}) {
      const eliteTier = options.eliteTier || 0;
      const elite = eliteTier > 0;
      const speedPriority = !!options.speedPriority;
      const isNight = options.isNight ?? (boss.when === 'night' || !!boss.moon);
      const weather = options.weather !== undefined ? options.weather : boss.weather;
      const maxLegends = elite ? C.ELITE.LEGENDS : C.TEAM_SIZE;
      const teamSize = Math.min(C.TEAM_SIZE, options.teamSize || C.TEAM_SIZE);

      const allowMegaSwap = options.allowMegaSwap ?? DEFAULT_ALLOW_MEGA_SWAP;
      const expandedPool = allowMegaSwap ? expandMegaSwapPool(poolMons) : poolMons;
      const validPool = expandedPool.filter((m) => m && DEX[m.id]);
      const scoredAll = validPool.map((m) => scoreMonAgainstBoss(m, boss, { eliteTier, isNight, weather }));

      const candKey = (m) => (isMegaMon(m) ? (`m:${m.id}:${m.shiny ? 1 : 0}`) : speciesKey(m, elite));
      const bestByKey = new Map();
      const altByKey = new Map();
      for (const s of scoredAll) {
        const k = candKey(s.mon);
        const prev = bestByKey.get(k);
        const better = speedPriority
          ? (!prev || s.burstScore > prev.burstScore || (s.burstScore === prev.burstScore && s.totalScore > prev.totalScore))
          : (!prev || s.totalScore > prev.totalScore);
        if (better) {
          if (prev && elite) {
            const curAlt = altByKey.get(k);
            if (!curAlt || prev.survivalTurns > curAlt.survivalTurns || prev.totalScore > curAlt.totalScore) altByKey.set(k, prev);
          }
          bestByKey.set(k, s);
        } else if (elite) {
          const curAlt = altByKey.get(k);
          if (!curAlt || s.survivalTurns > curAlt.survivalTurns || s.dotTotal > curAlt.dotTotal || (speedPriority && s.totalScore > curAlt.totalScore)) {
            altByKey.set(k, s);
          }
        }
      }
      const dedupedList = [...bestByKey.values()];
      // 精英模式允许同物种保留第 2 个差异化备选（如更肉口味/异色/不同异常配置），入队仍由 canAdd 严格禁同种
      if (elite) {
        for (const [k, alt] of altByKey.entries()) {
          const best = bestByKey.get(k);
          if (!best || alt.mon.uid === best.mon.uid) continue;
          const meaningfulDiff =
            (alt.survivalTurns >= best.survivalTurns * 1.15 && alt.totalScore >= best.totalScore * 0.72) ||
            (alt.dotTotal > best.dotTotal * 1.15 && alt.totalScore >= best.totalScore * 0.65) ||
            (speedPriority && alt.totalScore >= best.totalScore * 1.1);
          if (meaningfulDiff) dedupedList.push(alt);
        }
      }
      const deduped = dedupedList.sort((a, b) => b.totalScore - a.totalScore);
      if (!deduped.length) return null;

      const candSet = new Map();
      const addTop = (arr, n, targetMap = candSet) => {
        for (let i = 0; i < Math.min(n, arr.length); i++) {
          targetMap.set(arr[i].mon.uid, arr[i]);
        }
      };
      const nonLegends = deduped.filter((x) => !x.isLegend);
      const legends = deduped.filter((x) => x.isLegend);
      const megas = deduped.filter((x) => x.isMega);
      const nonLegMegas = megas.filter((x) => !x.isLegend);
      const legMegas = megas.filter((x) => x.isLegend);
      const byDirectNonLeg = [...nonLegends].sort((a, b) => b.directTotal - a.directTotal);
      const byDpsNonLeg = [...nonLegends].filter((x) => x.survivalTurns >= 3.0).sort((a, b) => b.allyDps - a.allyDps);
      const byBurstNonLeg = [...nonLegends].filter((x) => x.survivalTurns >= 1.6).sort((a, b) => b.burstScore - a.burstScore);
      const byRawDpsNonLeg = [...nonLegends].filter((x) => x.survivalTurns >= 1.6).sort((a, b) => b.allyDps - a.allyDps);
      const byBurstLeg = [...legends].filter((x) => x.survivalTurns >= 1.6).sort((a, b) => b.burstScore - a.burstScore);
      const byBurstMega = [...megas].filter((x) => x.survivalTurns >= 1.6).sort((a, b) => b.burstScore - a.burstScore);
      const byDotNonLeg = [...nonLegends].filter((x) => x.dotTotal > 0).sort((a, b) => b.dotTotal - a.dotTotal);
      const byLockNonLeg = [...nonLegends].filter((x) => x.lockBonus > 0).sort((a, b) => b.lockBonus - a.lockBonus);
      const byParaNonLeg = [...nonLegends].filter((x) => x.paraBonus > 0).sort((a, b) => b.paraBonus - a.paraBonus);
      const byTankNonLeg = [...nonLegends].filter((x) => x.survivalTurns >= 6.0).sort((a, b) => (b.survivalTurns * b.allyDps) - (a.survivalTurns * a.allyDps));
      const byHighRankNonLeg = [...nonLegends]
        .filter((x) => x.effRank >= 1.5 && x.survivalTurns >= 2.5)
        .sort((a, b) => (b.effRank - a.effRank) || (b.totalScore - a.totalScore));
      const byHighBstNonLeg = [...nonLegends]
        .filter((x) => x.bst >= 530 && x.survivalTurns >= 3.0)
        .sort((a, b) => b.directTotal - a.directTotal);
      const byDirectLeg = [...legends].sort((a, b) => b.directTotal - a.directTotal);

      if (speedPriority) {
        addTop(byBurstNonLeg, 16);
        addTop(byRawDpsNonLeg, 10);
        addTop(byBurstLeg, elite ? 10 : 14);
        addTop(byBurstMega, 8);
      }
      addTop(nonLegends, 16);
      addTop(byDirectNonLeg, 10);
      addTop(byDpsNonLeg, 6);
      addTop(byTankNonLeg, 5);
      addTop(byDotNonLeg, 5);
      addTop(byLockNonLeg, 4);
      addTop(byParaNonLeg, 4);
      addTop(byHighRankNonLeg, 6);
      addTop(byHighBstNonLeg, 6);
      addTop(megas, 8);
      addTop(legends, elite ? 12 : 16);
      addTop(byDirectLeg, 5);

      const candidates = [...candSet.values()].sort((a, b) =>
        speedPriority ? (b.burstScore - a.burstScore) : (b.totalScore - a.totalScore)
      );
      const scoreMap = new Map(candidates.map((c) => [c.mon.uid, c]));

      // 多维均衡换人池（28 只，速刷模式下优先保留高爆发输出手与神兽/Mega，再补常规强攻/异常）
      const swapSet = new Map();
      if (speedPriority) {
        addTop(byBurstLeg, elite ? 5 : 7, swapSet);
        addTop(byBurstMega, 5, swapSet);
        addTop(byBurstNonLeg, 12, swapSet);
        addTop(byRawDpsNonLeg, 6, swapSet);
      }
      addTop(legends, elite ? 5 : 7, swapSet);
      addTop(byDirectLeg, 2, swapSet);
      addTop(megas, 4, swapSet);
      addTop(byDotNonLeg, 3, swapSet);
      addTop(byLockNonLeg, 3, swapSet);
      addTop(byParaNonLeg, 2, swapSet);
      addTop(nonLegends, 7, swapSet);
      addTop(byDirectNonLeg, 6, swapSet);
      addTop(byDpsNonLeg, 4, swapSet);
      addTop(byTankNonLeg, 3, swapSet);
      addTop(byHighBstNonLeg, 3, swapSet);
      addTop(byHighRankNonLeg, 3, swapSet);
      const swapPool = [...swapSet.values()].slice(0, speedPriority ? 32 : 28);

      function canAdd(team, item) {
        if (team.length >= teamSize) return false;
        const k = speciesKey(item.mon, elite);
        const oUid = origUidOf(item.mon);
        let legCount = item.isLegend ? 1 : 0;
        let megaCount = item.isMega ? 1 : 0;
        for (let i = 0; i < team.length; i++) {
          const t = team[i];
          if (oUid && origUidOf(t.mon) === oUid) return false;
          if (speciesKey(t.mon, elite) === k) return false;
          if (apartConflict(t.mon.id, item.mon.id)) return false;
          if (t.isLegend) legCount++;
          if (t.isMega) megaCount++;
        }
        return legCount <= maxLegends && megaCount <= 1;
      }

      function greedyBuild(seedItems, evalFn) {
        const team = [...seedItems];
        while (team.length < teamSize) {
          let bestItem = null, bestVal = -Infinity;
          for (const c of candidates) {
            if (!canAdd(team, c)) continue;
            const v = evalFn([...team, c]);
            if (v > bestVal) { bestVal = v; bestItem = c; }
          }
          if (!bestItem) break;
          team.push(bestItem);
        }
        return team;
      }

      const teamEval = (arr, dotWeight = 1.0, lockWeight = 1.0, paraWeight = 1.0) => {
        const dots = arr.map((x) => x.dotTotal).sort((a, b) => b - a);
        const dotSum = dots.reduce((acc, v, idx) => acc + v * (ST.teamWeights[idx] ?? 0.15), 0);
        const locks = arr.map((x) => x.lockBonus).sort((a, b) => b - a);
        const lockSum = locks.reduce((acc, v, idx) => acc + v * (idx === 0 ? 1.0 : idx === 1 ? 0.55 : 0.2), 0);
        const paras = arr.map((x) => x.paraBonus || 0).sort((a, b) => b - a);
        const paraSum = paras.reduce((acc, v, idx) => acc + v * (idx === 0 ? 1.0 : 0.25), 0);
        const directSum = arr.reduce((acc, x) => acc + x.directTotal, 0);
        return directSum + dotSum * dotWeight + lockSum * lockWeight + paraSum * paraWeight;
      };

      const seedTeams = [];
      const seenTeamKeys = new Set();
      const teamSig = (arr) => arr.map((x) => x.mon.uid).sort().join('|');
      const pushSeed = (arr) => {
        if (!arr.length) return;
        const sig = teamSig(arr);
        if (!seenTeamKeys.has(sig)) { seenTeamKeys.add(sig); seedTeams.push(arr); }
      };

      // 基础流派种子
      if (speedPriority) {
        // 速刷爆发流种子：纯高 DPS、先手爆发、短回合承伤、低气场闪光爆发（普通神兽）
        pushSeed(greedyBuild([], (a) => a.reduce((acc, x) => acc + x.burstScore, 0)));
        pushSeed(greedyBuild([], (a) => a.reduce((acc, x) => acc + x.allyDps * Math.min(1, x.survivalTurns / 2.0), 0)));
        pushSeed(greedyBuild([], (a) => a.reduce((acc, x) => acc + x.effBurstDps * Math.min(x.survivalTurns, 5), 0)));
        if (!elite) {
          pushSeed(greedyBuild([], (a) => a.reduce((acc, x) => acc + x.burstScore * (x.mon.shiny ? 1.28 : 1), 0)));
        }
        const topBurstLeg = byBurstLeg[0];
        const topBurstNonLegMega = byBurstMega.find((x) => !x.isLegend);
        if (topBurstLeg) pushSeed(greedyBuild([topBurstLeg], (a) => a.reduce((acc, x) => acc + x.burstScore, 0)));
        if (topBurstLeg && topBurstNonLegMega && canAdd([topBurstLeg], topBurstNonLegMega)) {
          pushSeed(greedyBuild([topBurstLeg, topBurstNonLegMega], (a) => a.reduce((acc, x) => acc + x.burstScore, 0)));
        }
        for (const mg of byBurstMega.slice(0, 2)) {
          pushSeed(greedyBuild([mg], (a) => a.reduce((acc, x) => acc + x.burstScore, 0)));
        }
      }
      pushSeed(greedyBuild([], (a) => teamEval(a, 1.0, 1.0, 1.0)));
      pushSeed(greedyBuild([], (a) => teamEval(a, 0.15, 0.2, 0.15))); // 纯直伤/高面板流
      pushSeed(greedyBuild([], (a) => teamEval(a, 0.65, 0.55, 0.55))); // 均衡 1 异常 + 5 强攻
      pushSeed(greedyBuild([], (a) => teamEval(a, 1.6, 1.6, 1.4)));   // 重度异常控场流
      pushSeed(greedyBuild([], (a) => a.some((x) => x.isLegend) ? -1e18 : teamEval(a, 1.0, 1.0, 1.0)));
      if (byHighRankNonLeg.length >= 3) {
        pushSeed(greedyBuild([], (a) => teamEval(a, 0.7, 0.7, 0.7) * (1 + (a.reduce((acc, x) => acc + x.effRank, 0) / Math.max(1, a.length)) * 0.06)));
      }

      // 强制锚定前 5 只最强神兽（兼顾综合与直伤）
      const seedLegs = [];
      const legSeen = new Set();
      for (const l of [...(speedPriority ? byBurstLeg.slice(0, 3) : []), ...legends.slice(0, 4), ...byDirectLeg.slice(0, 3)]) {
        const k = candKey(l.mon);
        if (!legSeen.has(k)) { legSeen.add(k); seedLegs.push(l); }
        if (seedLegs.length >= 5) break;
      }
      for (const leg of seedLegs) pushSeed(greedyBuild([leg], (a) => teamEval(a, 0.85, 0.85, 0.85)));

      // 强制锚定前 3 只 Mega（含传说 Mega 与普通 Mega）以及「最强神兽 + 最强非神兽 Mega」黄金双核
      for (const mg of megas.slice(0, 3)) {
        pushSeed(greedyBuild([mg], (a) => teamEval(a, 0.85, 0.85, 0.85)));
      }
      if (seedLegs[0] && nonLegMegas[0] && canAdd([seedLegs[0]], nonLegMegas[0])) {
        pushSeed(greedyBuild([seedLegs[0], nonLegMegas[0]], (a) => teamEval(a, 0.85, 0.85, 0.85)));
      }

      // 强制锚定异常控制组合（最强烧毒、最强催眠/冰冻、最强麻痹，以及双异常控场组合）
      const topDot = byDotNonLeg[0];
      const topLock = byLockNonLeg[0];
      const topPara = byParaNonLeg[0];
      if (topDot && topDot.dotTotal > 0) pushSeed(greedyBuild([topDot], (a) => teamEval(a, 0.7, 0.85, 0.7)));
      if (topLock && topLock.lockBonus > 0) pushSeed(greedyBuild([topLock], (a) => teamEval(a, 0.85, 0.7, 0.7)));
      if (topPara && topPara.paraBonus > 0) pushSeed(greedyBuild([topPara], (a) => teamEval(a, 0.85, 0.7, 0.5)));
      if (topDot && topLock && canAdd([topDot], topLock)) {
        pushSeed(greedyBuild([topDot, topLock], (a) => teamEval(a, 0.6, 0.6, 0.5)));
      }

      return {
        eliteTier, elite, speedPriority, isNight, weather,
        candidates, swapPool, scoreMap, seedTeams, canAdd, teamSig,
        legends: seedLegs, megas: megas.slice(0, 6), nonLegMegas: nonLegMegas.slice(0, 4), legMegas: legMegas.slice(0, 4),
        topSpecialists: [...new Map([
          ...(speedPriority ? byBurstNonLeg.slice(0, 3) : []),
          ...byDirectNonLeg.slice(0, 2),
          ...byDotNonLeg.slice(0, 2),
          ...byLockNonLeg.slice(0, 2),
          ...megas.slice(0, 2),
          ...seedLegs.slice(0, 2),
          ...byParaNonLeg.slice(0, 1),
          ...byDirectNonLeg.slice(2, 4),
          ...byDotNonLeg.slice(2, 3),
        ].map((x) => [x.mon.uid, x])).values()],
      };
    }

    function pickDiverseTop(entries, maxCount) {
      const out = [];
      for (const e of entries) {
        if (out.length >= maxCount) break;
        const uids = new Set(e.team.map((x) => x.mon.uid));
        // 至少有 2 只不同或核心神兽/Mega 不同才算独立流派；若不够再放宽
        const tooClose = out.some((prev) => {
          let diff = 0;
          for (const x of prev.team) if (!uids.has(x.mon.uid)) diff++;
          return diff < 2;
        });
        if (!tooClose) out.push(e);
      }
      if (out.length < maxCount) {
        const seen = new Set(out.map((x) => x.sig));
        for (const e of entries) {
          if (out.length >= maxCount) break;
          if (!seen.has(e.sig)) { seen.add(e.sig); out.push(e); }
        }
      }
      return out;
    }

    // 打破 1 换 1 角色死锁：允许「神兽 + Mega」联合替换为「传说 Mega + 强力非神兽」或互换更优神兽/Mega 组合
    function tryRoleJointSwaps(curEntry, plan, evalFn, bestMap) {
      let cur = curEntry;
      const legIdx = cur.team.findIndex((x) => x.isLegend);
      const megaIdx = cur.team.findIndex((x) => x.isMega);
      if (legIdx >= 0 && megaIdx >= 0 && legIdx !== megaIdx && plan.legMegas?.length) {
        // 用「传说 Mega + 最强可用普通宠」替代「分开的神兽 + 普通 Mega」
        const core4 = cur.team.filter((_, i) => i !== legIdx && i !== megaIdx);
        const fillers = plan.swapPool.filter((c) => !c.isLegend && !c.isMega).slice(0, 6);
        for (const lm of plan.legMegas) {
          if (!plan.canAdd(core4, lm)) continue;
          const withLm = [...core4, lm];
          for (const fl of fillers) {
            if (!plan.canAdd(withLm, fl)) continue;
            const next = evalFn([...withLm, fl]);
            bestMap.set(next.sig, next);
            if (next.obj > cur.obj + 1e-6) cur = next;
          }
        }
      } else if (legIdx >= 0 && legIdx === megaIdx && plan.nonLegMegas?.length && plan.legends?.length) {
        // 用「更强普通神兽 + 非神兽 Mega」拆解当前「传说 Mega + 较弱普通宠」
        const withoutLm = cur.team.filter((_, i) => i !== legIdx);
        for (let drop = withoutLm.length - 1; drop >= Math.max(0, withoutLm.length - 2); drop--) {
          const core4 = withoutLm.filter((_, i) => i !== drop);
          for (const lg of plan.legends.filter((x) => !x.isMega).slice(0, 3)) {
            if (!plan.canAdd(core4, lg)) continue;
            const withLg = [...core4, lg];
            for (const nm of plan.nonLegMegas.slice(0, 3)) {
              if (!plan.canAdd(withLg, nm)) continue;
              const next = evalFn([...withLg, nm]);
              bestMap.set(next.sig, next);
              if (next.obj > cur.obj + 1e-6) cur = next;
            }
          }
        }
      }
      // 联合超级石互换：若队内同时存在普通 Mega(A) 与被拆石/可装石的 B，直接尝试互换「谁戴超级石」打破单换死锁
      const curMegaIdx = cur.team.findIndex((x) => x.isMega && !x.isLegend);
      if (curMegaIdx >= 0 && plan.candidates?.length) {
        const curMega = cur.team[curMegaIdx];
        const curMegaOrig = origUidOf(curMega.mon);
        const demegaOfCur = plan.candidates.find((c) => !c.isMega && origUidOf(c.mon) === curMegaOrig);
        if (demegaOfCur) {
          for (let j = 0; j < cur.team.length; j++) {
            if (j === curMegaIdx) continue;
            const otherOrig = origUidOf(cur.team[j].mon);
            const megaOfOther = plan.candidates.find((c) => c.isMega && origUidOf(c.mon) === otherOrig);
            if (!megaOfOther) continue;
            const core = cur.team.filter((_, idx) => idx !== curMegaIdx && idx !== j);
            if (plan.canAdd(core, demegaOfCur) && plan.canAdd([...core, demegaOfCur], megaOfOther)) {
              const next = evalFn([...core, demegaOfCur, megaOfOther]);
              bestMap.set(next.sig, next);
              if (next.obj > cur.obj + 1e-6) cur = next;
            }
          }
        }
      }
      return cur;
    }

    function teamPowerTieBreaker(teamArr, eliteTier = 0) {
      if (!teamArr || !teamArr.length) return 0;
      let rankSum = 0, bstSum = 0;
      for (let i = 0; i < teamArr.length; i++) {
        const item = teamArr[i];
        const m = item.mon || item;
        rankSum += item.effRank ?? effectiveRank(m, eliteTier);
        if (item.bst != null) bstSum += item.bst;
        else {
          const sp = DEX[m.id]?.stats;
          if (sp) bstSum += sp.hp + sp.atk + sp.def + sp.spa + sp.spd + sp.spe;
        }
      }
      const n = teamArr.length;
      return (rankSum / n) * 0.5 + (bstSum / n) * 0.004;
    }

    function calcTeamObjective(res, teamArr, eliteTier = 0, speedPriority = false) {
      if (speedPriority) {
        const SAFE_WR = 0.95;
        const winAct = res.avgWinActions || (res.avgWinTurns * 7);
        if (res.winRate >= SAFE_WR) {
          // 稳赢档（≥95% 胜率）：以实机动画总动作数 + 胜局回合数为核心压缩耗时，同时适度奖励满胜率
          return 100000
            + (res.winRate - SAFE_WR) * 6000
            - winAct * 20
            - res.avgWinTurns * 60
            + res.avgSurvivors * 4
            + teamPowerTieBreaker(teamArr, eliteTier);
        }
        // 未达 95% 稳赢时仍以冲高胜率为主，同时轻度偏好更快出伤，避免推荐低胜率自杀队
        return res.winRate * 10000
          + (res.winRate > 0 ? res.avgSurvivors * 4 - res.avgWinTurns * 12 - winAct * 2.5 : 0)
          - (1 - res.winRate) * res.avgLossBossHpPct * 600
          + teamPowerTieBreaker(teamArr, eliteTier);
      }
      // 严格以胜率为第一目标；满胜率同分时优先更快击杀（少回合）+ 高存活，再用等效 Rank/种族值做极轻微破平
      return res.winRate * 10000
        + (res.winRate > 0 ? res.avgSurvivors * 15 - res.avgWinTurns * 2.5 : 0)
        - (1 - res.winRate) * res.avgLossBossHpPct * 600
        + teamPowerTieBreaker(teamArr, eliteTier);
    }

    // 自动检测队伍中是否存在「禁用某干扰变化技后胜率明显上升（或速刷模式下明显提速）」的优化机会（同种子 CRN 对照）
    function suggestTeamMoveBans(teamMons, boss, baseStats, options = {}) {
      if (!teamMons?.length || !boss) return [];
      const eliteTier = options.eliteTier || 0;
      const speedPriority = !!options.speedPriority;
      const isNight = options.isNight ?? (boss.when === 'night' || !!boss.moon);
      const weather = options.weather !== undefined ? options.weather : boss.weather;
      const runs = options.runs || 160;
      const seed = options.seed || 884201;
      const foeSpec = DEX[boss.foeId];
      if (!foeSpec) return [];
      const baseRes = simulateTeam(teamMons, boss, { eliteTier, isNight, weather, runs, seed, meter: false });
      const tips = [];

      for (let i = 0; i < teamMons.length; i++) {
        const m = teamMons[i];
        const compiled = getCompiledMoves(m);
        const curBans = new Set(Array.isArray(m.ban) ? m.ban : []);
        const activeSts = compiled.sts.filter((s) => s.lv <= m.level && !curBans.has(s.key) && typeEff(s.type, foeSpec.types, true) !== 0);
        if (!activeSts.length) continue;
        // 仅测试该宠实际会优先选用的最后一个有效变化技（与 pickStatusMove 一致）
        const activeMove = activeSts[activeSts.length - 1];
        const altTeam = teamMons.map((x, idx) => idx === i
          ? { ...x, ban: [...curBans, activeMove.key] }
          : x
        );
        const altRes = simulateTeam(altTeam, boss, { eliteTier, isNight, weather, runs, seed, meter: false });
        const dWr = altRes.winRate - baseRes.winRate;
        const dLossHp = baseRes.avgLossBossHpPct - altRes.avgLossBossHpPct;
        const dTurns = (baseRes.avgWinTurns || 0) - (altRes.avgWinTurns || 0);
        const dActions = (baseRes.avgWinActions || 0) - (altRes.avgWinActions || 0);
        const wrImproved = dWr >= 0.02 || (baseRes.winRate < 0.99 && dWr >= -0.005 && dLossHp >= 0.03);
        const speedImproved = speedPriority && altRes.winRate >= Math.max(0.95, baseRes.winRate - 0.01) && (dTurns >= 0.25 || dActions >= 2.0);
        if (wrImproved || speedImproved) {
          tips.push({
            uid: m.uid,
            id: m.id,
            monName: DEX[m.id]?.name || `#${m.id}`,
            moveKey: activeMove.key,
            moveName: MOVES[activeMove.key]?.name || activeMove.key,
            status: activeMove.status,
            deltaWr: dWr,
            deltaLossHp: dLossHp,
            afterWr: altRes.winRate,
            deltaTurns: dTurns,
            deltaActions: dActions,
            afterTurns: altRes.avgWinTurns,
            speedGain: speedImproved && !wrImproved,
          });
        }
      }
      tips.sort((a, b) => speedPriority
        ? ((b.deltaTurns - a.deltaTurns) || (b.deltaActions - a.deltaActions) || (b.deltaWr - a.deltaWr))
        : ((b.deltaWr - a.deltaWr) || (b.deltaLossHp - a.deltaLossHp))
      );
      return tips;
    }

    function findBestTeams(poolMons, boss, options = {}) {
      const plan = buildSearchPlan(poolMons, boss, options);
      if (!plan) return [];
      const fastRuns = Math.max(24, options.fastRuns || 30);
      const midRuns = Math.max(80, options.midRuns || 100);
      const verifyRuns = options.verifyRuns || 400;
      const topK = options.topK || 3;
      const evaluated = new Map();

      function evalTeam(teamArr, runs, seed) {
        const sig = plan.teamSig(teamArr);
        const key = `${runs}:${seed}:${sig}`;
        if (evaluated.has(key)) return evaluated.get(key);
        const res = simulateTeam(teamArr.map((x) => x.mon), boss, {
          eliteTier: plan.eliteTier,
          isNight: plan.isNight,
          weather: plan.weather,
          runs,
          seed,
          meter: false,
        });
        const entry = { team: teamArr, stats: res, obj: calcTeamObjective(res, teamArr, plan.eliteTier, plan.speedPriority), sig };
        evaluated.set(key, entry);
        return entry;
      }

      const seedEntries = plan.seedTeams
        .map((t) => evalTeam(t, fastRuns, 202601))
        .sort((a, b) => b.obj - a.obj);

      const bestMap = new Map();
      for (const e of seedEntries) bestMap.set(e.sig, e);

      // 对前 3 套差异化流派种子做 2 轮单人替换局部搜索 + 神兽/Mega 联合角色互换
      const swapPool = plan.swapPool;
      const seedsToRefine = pickDiverseTop(seedEntries, 3);
      for (let sIdx = 0; sIdx < seedsToRefine.length; sIdx++) {
        let cur = seedsToRefine[sIdx];
        for (let round = 0; round < 2; round++) {
          let improved = false;
          for (let slot = 0; slot < cur.team.length; slot++) {
            const base = cur.team.filter((_, idx) => idx !== slot);
            for (const cand of swapPool) {
              if (!plan.canAdd(base, cand)) continue;
              const next = evalTeam([...base, cand], fastRuns, 202601);
              bestMap.set(next.sig, next);
              if (next.obj > cur.obj + 1e-6) {
                cur = next;
                improved = true;
              }
            }
          }
          if (!improved) break;
        }
        if (sIdx < 2) {
          cur = tryRoleJointSwaps(cur, plan, (arr) => evalTeam(arr, fastRuns, 202601), bestMap);
        }
      }

      // 抗过拟合：保留多样化前 12 套进新种子中精度复筛（100 场）
      const midCands = pickDiverseTop([...bestMap.values()].sort((a, b) => b.obj - a.obj), 12);
      const midTop = midCands
        .map((e) => evalTeam(e.team, midRuns, 303701))
        .sort((a, b) => b.obj - a.obj);

      // 攻坚二阶段：常规模式下针对边缘高难首领精修；速度优先模式下若已稳过（≥95%）则用新种子做 1 轮速刷精修压缩回合
      const needSpeedPolish = plan.speedPriority && midTop.length && midTop[0].stats.winRate >= 0.95;
      if (midTop.length && (needSpeedPolish || (midTop[0].stats.winRate < 0.96 && (midTop[0].stats.winRate > 0 || midTop[0].stats.avgLossBossHpPct <= 0.45)))) {
        let champ = midTop[0];
        const polishRuns = Math.min(60, midRuns);
        const polishSeed = 404903;
        champ = evalTeam(champ.team, polishRuns, polishSeed);
        for (let slot = 0; slot < champ.team.length; slot++) {
          const base = champ.team.filter((_, idx) => idx !== slot);
          for (const cand of swapPool.slice(0, 18)) {
            if (!plan.canAdd(base, cand)) continue;
            const next = evalTeam([...base, cand], polishRuns, polishSeed);
            if (next.obj > champ.obj + 1e-6) champ = next;
          }
        }
        if (!needSpeedPolish && champ.stats.winRate < 0.96 && champ.team.length >= 4) {
          const mRes = simulateTeam(champ.team.map((x) => x.mon), boss, {
            eliteTier: plan.eliteTier, isNight: plan.isNight, weather: plan.weather,
            runs: 30, seed: 505107, meter: true,
          });
          const byWeak = mRes.perMon
            .map((pm, idx) => ({ idx, val: pm.avgDealt + pm.avgDot * 1.15 - pm.koRate * mRes.bossMaxHp * 0.03 }))
            .sort((a, b) => a.val - b.val);
          const w1 = byWeak[0].idx, w2 = byWeak[1].idx;
          const core4 = champ.team.filter((_, i) => i !== w1 && i !== w2);
          const sp = plan.topSpecialists.slice(0, 10);
          for (let a = 0; a < sp.length; a++) {
            if (!plan.canAdd(core4, sp[a])) continue;
            const c5 = [...core4, sp[a]];
            for (let b = a + 1; b < sp.length; b++) {
              if (!plan.canAdd(c5, sp[b])) continue;
              const next = evalTeam([...c5, sp[b]], 45, polishSeed);
              if (next.obj > champ.obj + 1e-6) champ = next;
            }
          }
        }
        const reChamp = evalTeam(champ.team, midRuns, 303701);
        if (!midTop.some((x) => x.sig === reChamp.sig)) {
          midTop.push(reChamp);
          midTop.sort((a, b) => b.obj - a.obj);
        }
      }

      // 高精度复验前 topK+2 套（带伤害统计）
      const finals = midTop.slice(0, Math.max(topK + 2, 5)).map((e, idx) => ({
        mons: e.team.map((x) => x.mon),
        scores: e.team.map((x) => plan.scoreMap.get(x.mon.uid)),
        stats: simulateTeam(e.team.map((x) => x.mon), boss, {
          eliteTier: plan.eliteTier,
          isNight: plan.isNight,
          weather: plan.weather,
          runs: verifyRuns,
          seed: 777001 + idx * 97,
          meter: true,
        }),
      }));

      if (plan.speedPriority) {
        finals.sort((a, b) =>
          calcTeamObjective(b.stats, b.mons, plan.eliteTier, true) -
          calcTeamObjective(a.stats, a.mons, plan.eliteTier, true)
        );
      } else {
        finals.sort((a, b) =>
          (b.stats.winRate - a.stats.winRate) ||
          (a.stats.avgLossBossHpPct - b.stats.avgLossBossHpPct) ||
          (calcTeamObjective(b.stats, b.mons, plan.eliteTier, false) - calcTeamObjective(a.stats, a.mons, plan.eliteTier, false))
        );
      }
      const topOut = finals.slice(0, topK);
      for (const rec of topOut) {
        rec.banTips = suggestTeamMoveBans(rec.mons, boss, rec.stats, {
          eliteTier: plan.eliteTier,
          speedPriority: plan.speedPriority,
          isNight: plan.isNight,
          weather: plan.weather,
          runs: Math.min(180, verifyRuns),
        });
      }
      return topOut;
    }

    // 异步分片版本 v2（给浏览器 UI 用，避免主线程卡顿，支持取消）
    async function findBestTeamsAsync(poolMons, boss, options = {}) {
      const yieldTick = () => new Promise((r) => setTimeout(r, 0));
      const onProgress = options.onProgress || (() => {});
      const isCancelled = options.isCancelled || (() => false);

      onProgress(5, '正在分析盒子候选宝可梦（直伤/异常/Mega/神兽）…');
      await yieldTick();
      if (isCancelled()) return [];

      const plan = buildSearchPlan(poolMons, boss, options);
      if (!plan) return [];

      const fastRuns = Math.max(24, options.fastRuns || 30);
      const midRuns = Math.max(80, options.midRuns || 100);
      const verifyRuns = options.verifyRuns || 400;
      const topK = options.topK || 3;
      const evaluated = new Map();

      function evalTeam(teamArr, runs, seed) {
        const sig = plan.teamSig(teamArr);
        const key = `${runs}:${seed}:${sig}`;
        if (evaluated.has(key)) return evaluated.get(key);
        const res = simulateTeam(teamArr.map((x) => x.mon), boss, {
          eliteTier: plan.eliteTier,
          isNight: plan.isNight,
          weather: plan.weather,
          runs,
          seed,
          meter: false,
        });
        const entry = { team: teamArr, stats: res, obj: calcTeamObjective(res, teamArr, plan.eliteTier, plan.speedPriority), sig };
        evaluated.set(key, entry);
        return entry;
      }

      onProgress(12, `初筛 ${plan.candidates.length} 只候选，评估 ${plan.seedTeams.length} 套多流派初始阵容…`);
      await yieldTick();
      if (isCancelled()) return [];

      const seedEntries = [];
      for (let i = 0; i < plan.seedTeams.length; i++) {
        seedEntries.push(evalTeam(plan.seedTeams[i], fastRuns, 202601));
      }
      seedEntries.sort((a, b) => b.obj - a.obj);

      const bestMap = new Map();
      for (const e of seedEntries) bestMap.set(e.sig, e);

      const swapPool = plan.swapPool;
      const seedsToRefine = pickDiverseTop(seedEntries, 3);
      const totalRefineSlots = seedsToRefine.length * 12;
      let doneSlots = 0;

      for (let sIdx = 0; sIdx < seedsToRefine.length; sIdx++) {
        let cur = seedsToRefine[sIdx];
        for (let round = 0; round < 2; round++) {
          let improved = false;
          for (let slot = 0; slot < cur.team.length; slot++) {
            if (isCancelled()) return [];
            const base = cur.team.filter((_, idx) => idx !== slot);
            for (const cand of swapPool) {
              if (!plan.canAdd(base, cand)) continue;
              const next = evalTeam([...base, cand], fastRuns, 202601);
              bestMap.set(next.sig, next);
              if (next.obj > cur.obj + 1e-6) {
                cur = next;
                improved = true;
              }
            }
            doneSlots++;
            const pct = 15 + Math.round((doneSlots / Math.max(1, totalRefineSlots)) * 45);
            onProgress(Math.min(62, pct), plan.speedPriority
              ? `速度优先换人优化 (${sIdx + 1}/${seedsToRefine.length})… 当前 ${(cur.stats.winRate * 100).toFixed(1)}% · 均 ${cur.stats.avgWinTurns.toFixed(1)} 回合`
              : `多流派换人优化 (${sIdx + 1}/${seedsToRefine.length})… 最高胜率 ${(cur.stats.winRate * 100).toFixed(1)}%`);
            await yieldTick();
          }
          if (!improved) break;
        }
        if (sIdx < 2 && !isCancelled()) {
          cur = tryRoleJointSwaps(cur, plan, (arr) => evalTeam(arr, fastRuns, 202601), bestMap);
        }
      }

      if (isCancelled()) return [];
      onProgress(66, `抗过拟合中精度复筛前 12 套差异化阵容（${midRuns} 场）…`);
      await yieldTick();

      const midCands = pickDiverseTop([...bestMap.values()].sort((a, b) => b.obj - a.obj), 12);
      const midTop = [];
      for (let i = 0; i < midCands.length; i++) {
        if (isCancelled()) return [];
        midTop.push(evalTeam(midCands[i].team, midRuns, 303701));
        if (i % 4 === 3) await yieldTick();
      }
      midTop.sort((a, b) => b.obj - a.obj);

      // 攻坚二阶段：常规模式下针对边缘高难首领精修；速度优先模式下若已稳过（≥95%）则做 1 轮速刷精修进一步压缩回合
      const needSpeedPolish = plan.speedPriority && midTop.length && midTop[0].stats.winRate >= 0.95;
      if (midTop.length && (needSpeedPolish || (midTop[0].stats.winRate < 0.96 && (midTop[0].stats.winRate > 0 || midTop[0].stats.avgLossBossHpPct <= 0.45))) && !isCancelled()) {
        onProgress(74, needSpeedPolish ? '速度优先：新种子精修进一步压缩回合与动作数…' : '针对高难首领执行新种子精修 + 弱槽双人协同搜索…');
        await yieldTick();
        let champ = midTop[0];
        const polishRuns = Math.min(60, midRuns);
        const polishSeed = 404903;
        champ = evalTeam(champ.team, polishRuns, polishSeed);
        for (let slot = 0; slot < champ.team.length; slot++) {
          if (isCancelled()) return [];
          const base = champ.team.filter((_, idx) => idx !== slot);
          for (const cand of swapPool.slice(0, 18)) {
            if (!plan.canAdd(base, cand)) continue;
            const next = evalTeam([...base, cand], polishRuns, polishSeed);
            if (next.obj > champ.obj + 1e-6) champ = next;
          }
          await yieldTick();
        }
        if (!needSpeedPolish && champ.stats.winRate < 0.96 && champ.team.length >= 4 && !isCancelled()) {
          const mRes = simulateTeam(champ.team.map((x) => x.mon), boss, {
            eliteTier: plan.eliteTier, isNight: plan.isNight, weather: plan.weather,
            runs: 30, seed: 505107, meter: true,
          });
          const byWeak = mRes.perMon
            .map((pm, idx) => ({ idx, val: pm.avgDealt + pm.avgDot * 1.15 - pm.koRate * mRes.bossMaxHp * 0.03 }))
            .sort((a, b) => a.val - b.val);
          const w1 = byWeak[0].idx, w2 = byWeak[1].idx;
          const core4 = champ.team.filter((_, i) => i !== w1 && i !== w2);
          const sp = plan.topSpecialists.slice(0, 10);
          for (let a = 0; a < sp.length; a++) {
            if (isCancelled()) return [];
            if (!plan.canAdd(core4, sp[a])) continue;
            const c5 = [...core4, sp[a]];
            for (let b = a + 1; b < sp.length; b++) {
              if (!plan.canAdd(c5, sp[b])) continue;
              const next = evalTeam([...c5, sp[b]], 45, polishSeed);
              if (next.obj > champ.obj + 1e-6) champ = next;
            }
            await yieldTick();
          }
        }
        const reChamp = evalTeam(champ.team, midRuns, 303701);
        if (!midTop.some((x) => x.sig === reChamp.sig)) {
          midTop.push(reChamp);
          midTop.sort((a, b) => b.obj - a.obj);
        }
      }

      const verifyList = midTop.slice(0, Math.max(topK + 2, 5));
      const finals = [];
      for (let idx = 0; idx < verifyList.length; idx++) {
        if (isCancelled()) return [];
        onProgress(80 + Math.round(((idx + 1) / verifyList.length) * 18), `精确验证第 ${idx + 1}/${verifyList.length} 套方案（${verifyRuns} 场）…`);
        await yieldTick();
        const e = verifyList[idx];
        finals.push({
          mons: e.team.map((x) => x.mon),
          scores: e.team.map((x) => plan.scoreMap.get(x.mon.uid)),
          stats: simulateTeam(e.team.map((x) => x.mon), boss, {
            eliteTier: plan.eliteTier,
            isNight: plan.isNight,
            weather: plan.weather,
            runs: verifyRuns,
            seed: 777001 + idx * 97,
            meter: true,
          }),
        });
      }

      if (plan.speedPriority) {
        finals.sort((a, b) =>
          calcTeamObjective(b.stats, b.mons, plan.eliteTier, true) -
          calcTeamObjective(a.stats, a.mons, plan.eliteTier, true)
        );
      } else {
        finals.sort((a, b) =>
          (b.stats.winRate - a.stats.winRate) ||
          (a.stats.avgLossBossHpPct - b.stats.avgLossBossHpPct) ||
          (calcTeamObjective(b.stats, b.mons, plan.eliteTier, false) - calcTeamObjective(a.stats, a.mons, plan.eliteTier, false))
        );
      }
      const topOut = finals.slice(0, topK);
      if (!isCancelled()) {
        onProgress(98, plan.speedPriority ? '检查禁用拖慢节奏的变化技可提速空间…' : '检查是否存在可禁用的干扰变化技…');
        await yieldTick();
        for (const rec of topOut) {
          if (isCancelled()) break;
          rec.banTips = suggestTeamMoveBans(rec.mons, boss, rec.stats, {
            eliteTier: plan.eliteTier,
            speedPriority: plan.speedPriority,
            isNight: plan.isNight,
            weather: plan.weather,
            runs: Math.min(160, verifyRuns),
          });
        }
      }
      onProgress(100, plan.speedPriority ? '速刷阵容搜索完成' : '自动配队搜索完成');
      return topOut;
    }

    /* ====================================================================
     * 4. 精英联盟（Ligue Élite）1:1 战斗引擎 & 自动配队
     * ================================================================== */

    function getLeagueMemberConfig(member, eliteTier, isNight = false) {
      const elite = Math.max(1, Math.min(5, eliteTier || 1));
      const leaguePow = C.ELITE.LEAGUE?.POWER?.[elite] ?? 1;
      const gymPower = (member.power || 1) * leaguePow;
      const teamIds = (isNight && member.nightTeam) ? member.nightTeam : member.team;
      const enemyHpMult = C.GYM_HP_MULT * gymPower * Math.max(1, C.TEAM_SIZE / Math.max(1, teamIds.length)) ** C.GYM_TEAM_EXP;
      const enemyDamageMult = C.GYM_DAMAGE * gymPower;
      const enemyMons = teamIds.map((id, idx) => {
        const m = {
          uid: `lg:${member.ch}:${idx}`,
          id,
          level: C.MAX_LEVEL,
          shiny: false,
          foe: true,
          rank: elite,
          elite,
          hpMult: enemyHpMult,
        };
        return {
          ...m,
          maxHp: maxHpOf(m, C.MAX_LEVEL, false),
          stats: statsOf(m, C.MAX_LEVEL),
        };
      });
      return {
        elite,
        gymPower,
        enemyHpMult,
        enemyDamageMult,
        enemyMons,
        totalHp: enemyMons.reduce((s, m) => s + m.maxHp, 0),
      };
    }

    // 1:1 复刻精英联盟单场馆主/天王战（kind:"gym", slots:1, HP_BOOST:1.1, autoSwitch）
    function simulateLeagueGym(teamInputs, member, options = {}) {
      const eliteTier = Math.max(1, Math.min(5, options.eliteTier || 1));
      const isNight = !!options.isNight;
      const autoSwitch = options.autoSwitch !== false;
      const rng = options.rng || Math.random;
      const recordMeter = !!options.meter;

      const cfg = options._cfg || getLeagueMemberConfig(member, eliteTier, isNight);
      const cn = cfg.enemyDamageMult;

      // 精英联盟均在室内（无天气加成），但夜晚仍有 NIGHT_DAMAGE（幽灵/恶 ×1.1）
      const wMultByType = options._wMultByType || (() => {
        const map = Object.create(null);
        for (const t of Object.keys(DATA.types)) map[t] = weatherMult(null, isNight, t);
        return map;
      })();

      function initFighter(src, isFoe, idx) {
        const lv = src.level;
        const st = statsOf(src, null, isFoe ? 0 : eliteTier);
        const mh = Math.floor(st.hp * hpLevelScale(lv) * C.HP_BOOST * (src.hpMult || 1));
        const compiled = getCompiledMoves(src);
        return {
          uid: src.uid || (isFoe ? `e:${idx}` : `ally:${idx}`),
          id: src.id,
          level: lv,
          shiny: !!src.shiny,
          rank: rankOf(src),
          taste: src.taste || null,
          ban: Array.isArray(src.ban) && src.ban.length ? src.ban : null,
          foe: isFoe,
          _source: src._source,
          _shinyBonus: src._shinyBonus,
          elite: src.elite || 0,
          hpMult: src.hpMult || 1,
          hp: mh,
          _maxHp: mh,
          _lv: lv,
          _st: st,
          _types: DEX[src.id].types,
          _dmg: compiled.dmg.filter((x) => x.lv <= lv),
          _sts: compiled.sts.filter((x) => x.lv <= lv),
          _slotIdx: idx,
        };
      }

      const allies = [];
      for (let i = 0; i < Math.min(C.TEAM_SIZE, teamInputs.length); i++) {
        allies.push(initFighter(teamInputs[i], false, i));
      }
      const enemies = cfg.enemyMons.map((em, idx) => initFighter(em, true, idx));

      const battle = {
        elite: eliteTier,
        turn: 0,
        calm: 0,
        queue: [],
        sr: Object.create(null),
      };

      const missPity = new WeakSet();
      const matchupCache = new Map();
      const meter = recordMeter
        ? { dealt: Object.create(null), dot: Object.create(null), taken: Object.create(null), ko: Object.create(null), dotOwner: Object.create(null) }
        : null;

      function dittoTransform(att, def) {
        if (att.id !== DITTO_ID || def.id === DITTO_ID) return att;
        const tmp = { ...att, id: def.id };
        const st = statsOf(tmp, null, att.foe ? 0 : eliteTier);
        const compiled = getCompiledMoves(tmp);
        return {
          ...tmp,
          _st: st,
          _types: DEX[tmp.id].types,
          _dmg: compiled.dmg.filter((x) => x.lv <= tmp.level),
          _sts: compiled.sts.filter((x) => x.lv <= tmp.level),
        };
      }

      function calcDamage(att, def, mv, eff, isCrit, roll, ignoreStatus = false) {
        const aSt = att._st;
        const dSt = def._st;
        const isPhys = mv.cat === 'phys';
        const off = isPhys
          ? aSt.atk * (ignoreStatus ? 1 : statusStatMult(att, 'atk'))
          : aSt.spa * (ignoreStatus ? 1 : statusStatMult(att, 'spa'));
        const defv = isPhys
          ? dSt.def * (ignoreStatus ? 1 : statusStatMult(def, 'def'))
          : dSt.spd * (ignoreStatus ? 1 : statusStatMult(def, 'spd'));
        const stabWeather = mv.typeless
          ? 1
          : (att._types.includes(mv.type) ? 1.5 : 1) * (wMultByType[mv.type] ?? 1);
        const effPow = mv.power * powerCondMult(mv.key, att, def, ignoreStatus);
        const base = (2 * att._lv / 5 + 2) * effPow * off / defv / 50 + 2;
        const lvGap = C.LEVEL_GAP ** (att._lv - def._lv);
        return Math.max(1, Math.floor(base * stabWeather * eff * lvGap * (isCrit ? C.CRIT_MULT : 1) * roll));
      }

      function pickBestMove(att, def, ignoreStatus = false) {
        const aSt = att._st;
        const aAtk = aSt.atk * (ignoreStatus ? 1 : statusStatMult(att, 'atk'));
        const aSpa = aSt.spa * (ignoreStatus ? 1 : statusStatMult(att, 'spa'));
        const dSt = def._st;
        const dDef = Math.max(1, dSt.def * (ignoreStatus ? 1 : statusStatMult(def, 'def')));
        const dSpd = Math.max(1, dSt.spd * (ignoreStatus ? 1 : statusStatMult(def, 'spd')));
        const dTypes = def._types;
        const lvTerm = 2 * att._lv / 5 + 2;
        const dmgs = att._dmg;

        let bestMv = null, bestScore = 0;
        for (let i = 0; i < dmgs.length; i++) {
          const d = dmgs[i];
          const eff = typeEff(d.type, dTypes);
          if (eff === 0) continue;
          const pMult = selectPowerMult(d.key, att, def, ignoreStatus);
          const sc = (lvTerm * d.power * pMult * (d.isPhys ? aAtk / dDef : aSpa / dSpd) / 50 + 2)
            * d.accRate * d.stab * (wMultByType[d.type] ?? 1) * eff;
          if (sc > bestScore) { bestScore = sc; bestMv = d.mv; }
        }
        if (!bestMv) {
          if (dmgs.length > 0) return STRUGGLE_OBJ;
          return bestMoveFallback(att, dTypes);
        }
        return bestMv;
      }

      // 对应游戏内 Qt(ally, foe) 换宠评估函数
      function matchupScore(ally, enemy) {
        const k = `${ally.uid}|${enemy.uid}`;
        let sc = matchupCache.get(k);
        if (sc == null) {
          const hitsToKill = (a, b) => {
            const effA = dittoTransform(a, b);
            const mv = pickBestMove(effA, b, true);
            const eff = mv.power <= 0 ? 0 : (mv.typeless ? 1 : typeEff(mv.type, b._types));
            const dmg = eff ? calcDamage(effA, b, mv, eff, false, 0.925, true) * ((mv.acc ?? 100) / 100) : 0;
            return dmg > 0 ? Math.max(1, b._maxHp / dmg) : 1000;
          };
          sc = Math.log2(hitsToKill(enemy, ally) / hitsToKill(ally, enemy));
          matchupCache.set(k, sc);
        }
        return sc;
      }

      function pickKoMove(att, def, isAlly) {
        const effAtt = dittoTransform(att, def);
        const targetHp = def.hp;
        const defTypes = def._types;
        const dmgs = effAtt._dmg;
        const aAtk = effAtt._st.atk * statusStatMult(effAtt, 'atk');
        const aSpa = effAtt._st.spa * statusStatMult(effAtt, 'spa');
        const dDef = def._st.def * statusStatMult(def, 'def');
        const dSpd = def._st.spd * statusStatMult(def, 'spd');
        const lvTerm = 2 * effAtt._lv / 5 + 2;
        const lvGap = C.LEVEL_GAP ** (effAtt._lv - def._lv);

        let best = null;
        for (let i = 0; i < dmgs.length; i++) {
          const d = dmgs[i];
          const eff = typeEff(d.type, defTypes);
          if (eff === 0) continue;
          const base = lvTerm * d.minPower * powerCondMult(d.key, effAtt, def) * (d.isPhys ? aAtk / dDef : aSpa / dSpd) / 50 + 2;
          const minDmg = Math.max(1, Math.floor(base * d.stab * (wMultByType[d.type] ?? 1) * eff * lvGap * 0.85));
          const scaled = isAlly ? minDmg : Math.max(1, Math.round(minDmg * cn));
          if (scaled < targetHp) continue;
          if (!best || d.acc > best.acc || (d.acc === best.acc && d.power > best.power)) {
            best = d.mv;
          }
        }
        return best ? { att: effAtt, mv: best } : null;
      }

      function pickStatusMove(att, def) {
        const sts = att._sts;
        if (!sts.length) return null;
        let picked = null;
        const defTypes = def._types;
        for (let i = 0; i < sts.length; i++) {
          const s = sts[i];
          if (canGetStatus(def, s.status) && typeEff(s.type, defTypes, true) !== 0) picked = s;
        }
        return picked;
      }

      function rollAttack(att, def, forcedMv, pityKey) {
        if (!forcedMv && att.id === DITTO_ID && def.id !== DITTO_ID) {
          att = dittoTransform(att, def);
        }
        const mv = forcedMv || pickBestMove(att, def);
        const res = { move: mv, damage: 0, miss: false, crit: false, eff: 1, nothing: false };
        if (mv.power <= 0) { res.nothing = true; return res; }
        if (pityKey && missPity.has(pityKey)) {
          missPity.delete(pityKey);
        } else if (rng() * 100 > mv.acc) {
          if (pityKey) missPity.add(pityKey);
          res.miss = true;
          return res;
        }
        res.eff = mv.typeless ? 1 : typeEff(mv.type, def._types);
        if (res.eff === 0) return res;
        const hpws = mv.typeless ? null : hitPowers(mv.key, rng);
        if (hpws) {
          let total = 0, anyCrit = false;
          const hits = new Array(hpws.length);
          for (let i = 0; i < hpws.length; i++) {
            const cr = rng() < C.CRIT_CHANCE;
            const d = calcDamage(att, def, { ...mv, power: hpws[i] }, res.eff, cr, 0.85 + rng() * 0.15);
            hits[i] = { d, crit: cr };
            total += d;
            if (cr) anyCrit = true;
          }
          res.hits = hits;
          res.damage = total;
          res.crit = anyCrit;
          return res;
        }
        res.crit = rng() < C.CRIT_CHANCE;
        res.damage = calcDamage(att, def, mv, res.eff, res.crit, 0.85 + rng() * 0.15);
        return res;
      }

      function scaleAttack(res, factor) {
        if (!res.damage) return;
        if (!res.hits) { res.damage = Math.max(1, Math.round(res.damage * factor)); return; }
        let sum = 0;
        for (let i = 0; i < res.hits.length; i++) {
          const d = Math.max(1, Math.round(res.hits[i].d * factor));
          res.hits[i].d = d;
          sum += d;
        }
        res.damage = sum;
      }

      function capHitsToHp(res, target) {
        if (!res.hits || !res.damage) return;
        let rem = target.hp, i = 0, sum = 0, anyCrit = false;
        while (i < res.hits.length && rem > 0) {
          const h = res.hits[i++];
          rem -= h.d; sum += h.d;
          if (h.crit) anyCrit = true;
        }
        res.hits.length = i; res.damage = sum; res.crit = anyCrit;
      }

      function preTurnStatus(mon, isAlly) {
        const st = mon.status;
        if (st === 'sleep') {
          if (mon.sleep > 0) { mon.sleep--; return true; }
          delete mon.status; delete mon.sleep;
        } else if (st === 'freeze') {
          if (rng() >= ST.thaw) return true;
          delete mon.status;
        } else if (st === 'paralysis') {
          mon.bit = (mon.bit || 0) + 1;
          if (rng() < ST.fullPara) return true;
        }
        if (mon.confused) {
          if (--mon.confused <= 0) {
            delete mon.confused;
          } else if (rng() < ST.confSelfHit) {
            const dmg = Math.max(1, Math.floor((2 * mon._lv / 5 + 2) * 40 * mon._st.atk / mon._st.def / 50 + 2));
            battle.calm = 0;
            mon.hp = Math.max(0, mon.hp - dmg);
            if (isAlly && mon.hp <= 0 && meter) meter.ko[mon.uid] = 1;
            return true;
          }
        }
        return false;
      }

      function postTurnStatus(mon, isAlly) {
        const st = mon.status;
        if (st === 'paralysis') {
          const cap = mon.stCap ?? ST.fx.PARA_TURNS;
          if (cap && (mon.bit || 0) >= cap) {
            delete mon.status; delete mon.bit; delete mon.stCap;
          }
          return;
        }
        if (st !== 'burn' && st !== 'poison') return;
        const dmg = Math.max(1, Math.floor(mon._maxHp / 8));
        battle.calm = 0;
        mon.hp = Math.max(0, mon.hp - dmg);
        if (meter && !isAlly && meter.dotOwner[mon.uid]) {
          const owner = meter.dotOwner[mon.uid];
          meter.dealt[owner] = (meter.dealt[owner] || 0) + dmg;
          meter.dot[owner] = (meter.dot[owner] || 0) + dmg;
        }
        if (isAlly && mon.hp <= 0 && meter) meter.ko[mon.uid] = 1;
        mon.bit = (mon.bit || 0) + 1;
        if (ST.fx.DOT_TURNS && mon.bit >= ST.fx.DOT_TURNS && mon.hp > 0) {
          delete mon.status; delete mon.bit;
        }
      }

      function doAttack(att, def, isAlly) {
        const ko = pickKoMove(att, def, isAlly);
        const stMv = !ko ? pickStatusMove(att, def) : null;
        if (stMv) {
          const effAtt = dittoTransform(att, def);
          if (rng() < ST.moveChance || pickBestMove(effAtt, def).typeless) {
            if (typeEff(stMv.type, def._types, true) !== 0 &&
                rng() * 100 < stMv.chance * statusResistMult(def, battle, stMv.status)) {
              inflictStatus(def, stMv.status, rng);
              recordStatusLand(battle, def, stMv.status, rng);
              battle.calm = 0;
              if (meter && isAlly && (stMv.status === 'burn' || stMv.status === 'poison')) {
                meter.dotOwner[def.uid] = att.uid;
              }
            }
            return;
          }
        }
        const res = ko ? rollAttack(ko.att, def, ko.mv, att) : rollAttack(att, def, null, att);
        if (!isAlly) scaleAttack(res, cn);
        if (res.damage) battle.calm = 0;
        capHitsToHp(res, def);
        def.hp = Math.max(0, def.hp - res.damage);
        if (meter) {
          if (isAlly && res.damage > 0) meter.dealt[att.uid] = (meter.dealt[att.uid] || 0) + res.damage;
          if (!isAlly && res.damage > 0) meter.taken[def.uid] = (meter.taken[def.uid] || 0) + res.damage;
          if (!isAlly && def.hp <= 0) meter.ko[def.uid] = 1;
        }
        if (res.damage && def.hp > 0) {
          const cureSpec = POWER_IF[res.move.key];
          if (cureSpec?.cure && cureSpec.foe?.includes(def.status)) {
            delete def.bit;
            clearBossLockStatus(def);
          }
          if (def.status === 'freeze' && res.move.type === 'fire') clearBossLockStatus(def);
          const sec = effectOfMove(res.move.key, rng);
          if (sec && rng() * 100 < sec.chance * statusResistMult(def, battle, sec.status) && canGetStatus(def, sec.status)) {
            inflictStatus(def, sec.status, rng);
            recordStatusLand(battle, def, sec.status, rng);
            if (meter && isAlly && (sec.status === 'burn' || sec.status === 'poison')) {
              meter.dotOwner[def.uid] = att.uid;
            }
          }
        }
      }

      let activeAlly = null;
      let activeEnemy = null;

      function anyEnemyAlive() {
        for (let i = 0; i < enemies.length; i++) if (enemies[i].hp > 0) return enemies[i];
        return null;
      }
      function aliveAllies() {
        const out = [];
        for (let i = 0; i < allies.length; i++) if (allies[i].hp > 0) out.push(allies[i]);
        return out;
      }

      // 对应 Bn(battle)：刷新双方上场宝可梦（含 autoSwitch）并裁剪 queue
      function syncActive() {
        const nextEnemy = anyEnemyAlive();
        const live = aliveAllies();
        let nextAlly = null;
        if (live.length && nextEnemy) {
          if (autoSwitch) {
            let best = live[0], bestS = -Infinity;
            for (let i = 0; i < live.length; i++) {
              const a = live[i];
              const s = matchupScore(a, nextEnemy) + (a === activeAlly ? 0.1 : 0);
              if (s > bestS) { bestS = s; best = a; }
            }
            nextAlly = best;
          } else {
            nextAlly = (activeAlly && activeAlly.hp > 0) ? activeAlly : live[0];
          }
        }
        let changed = false;
        if (nextAlly !== activeAlly) {
          if (activeAlly) delete activeAlly.confused;
          activeAlly = nextAlly;
          changed = true;
        }
        if (nextEnemy !== activeEnemy) {
          activeEnemy = nextEnemy;
          changed = true;
        }
        if (changed && battle.queue.length) {
          battle.queue = battle.queue.filter((q) => (q.side === 0 ? q.mon === activeAlly : q.mon === activeEnemy));
        }
        return changed;
      }

      function buildQueue() {
        const list = [];
        if (activeAlly && activeAlly.hp > 0) {
          list.push({ side: 0, mon: activeAlly, spe: activeAlly._st.spe * (activeAlly.status === 'paralysis' ? 0.25 : 1) });
        }
        if (activeEnemy && activeEnemy.hp > 0) {
          list.push({ side: 1, mon: activeEnemy, spe: activeEnemy._st.spe * (activeEnemy.status === 'paralysis' ? 0.25 : 1) });
        }
        list.sort((a, b) => (b.spe - a.spe) || (rng() - 0.5));
        battle.queue = list;
      }

      // 初始派宠 & 建队列（对应 Ls -> Bn -> pa）
      syncActive();
      buildQueue();

      let won = false;
      let reason = 'ko';

      while (true) {
        if (!anyEnemyAlive()) { won = true; reason = 'ko'; break; }
        if (!aliveAllies().length) { won = false; reason = 'wipe'; break; }

        syncActive();

        if (!battle.queue.length) {
          battle.turn++;
          if (++battle.calm > C.STALL_ROUNDS || battle.turn > C.MAX_ROUNDS) {
            won = false;
            reason = 'stall';
            break;
          }
          buildQueue();
        }

        const actor = battle.queue.shift();
        if (!actor) continue;
        const isAlly = actor.side === 0;
        const mon = actor.mon;
        if (mon.hp <= 0 || (isAlly ? mon !== activeAlly : mon !== activeEnemy)) continue;
        const target = isAlly ? activeEnemy : activeAlly;
        if (!target || target.hp <= 0) continue;

        const skipped = preTurnStatus(mon, isAlly);
        if (!skipped) {
          // 无论友军(qn)还是敌军(K)，单目标都各消耗 1 次 rng()，保持 1:1 对齐
          rng();
          doAttack(mon, target, isAlly);
        }

        if (!anyEnemyAlive()) { won = true; reason = 'ko'; break; }
        if (!aliveAllies().length) { won = false; reason = 'wipe'; break; }

        if (mon.hp > 0) {
          postTurnStatus(mon, isAlly);
          if (!anyEnemyAlive()) { won = true; reason = 'ko'; break; }
          if (!aliveAllies().length) { won = false; reason = 'wipe'; break; }
        }
      }

      const live = aliveAllies();
      const enemiesLeft = enemies.filter((e) => e.hp > 0).length;
      return {
        won,
        reason,
        turns: battle.turn,
        survivors: live.length,
        enemiesLeft,
        meter,
      };
    }

    // 批量模拟完整精英联盟连战（每战前满血回复，必须全胜才算通关）
    function simulateLeague(teamInputs, league, options = {}) {
      const runs = options.runs || 300;
      const eliteTier = Math.max(1, Math.min(5, options.eliteTier || 1));
      const isNight = !!options.isNight;
      const autoSwitch = options.autoSwitch !== false;
      const seed = options.seed ?? 1337;
      const rng = createRng(seed);
      const wantMeter = options.meter !== false;

      const wMultByType = Object.create(null);
      for (const t of Object.keys(DATA.types)) wMultByType[t] = weatherMult(null, isNight, t);
      const memberCfgs = league.members.map((m) => getLeagueMemberConfig(m, eliteTier, isNight));

      const memStats = league.members.map((m) => ({
        leader: m.leader,
        champion: m.champion,
        type: m.type,
        wins: 0,
        turns: 0,
        survivors: 0,
      }));

      const perMon = Object.create(null);
      const uids = [];
      for (let i = 0; i < teamInputs.length; i++) {
        const uid = teamInputs[i].uid || `ally:${i}`;
        uids.push(uid);
        perMon[uid] = { uid, id: teamInputs[i].id, dealt: 0, dot: 0, taken: 0, ko: 0 };
      }

      let fullWins = 0;
      let totalTurns = 0;
      let winTurns = 0;
      let winSurvivors = 0;
      let stalls = 0;

      // 独立模拟每个天王的胜率，并严格按“同场连战全胜”统计通关率
      for (let r = 0; r < runs; r++) {
        let allClear = true;
        let runTurns = 0;
        let lastSurv = 0;
        for (let mIdx = 0; mIdx < league.members.length; mIdx++) {
          const res = simulateLeagueGym(teamInputs, league.members[mIdx], {
            eliteTier,
            isNight,
            autoSwitch,
            rng,
            meter: wantMeter,
            _cfg: memberCfgs[mIdx],
            _wMultByType: wMultByType,
          });
          runTurns += res.turns;
          memStats[mIdx].turns += res.turns;
          if (res.reason === 'stall') stalls++;
          if (res.won) {
            memStats[mIdx].wins++;
            memStats[mIdx].survivors += res.survivors;
            lastSurv = res.survivors;
          } else {
            allClear = false;
          }
          if (wantMeter && res.meter) {
            for (let i = 0; i < uids.length; i++) {
              const uid = uids[i];
              const pm = perMon[uid];
              pm.dealt += res.meter.dealt[uid] || 0;
              pm.dot += res.meter.dot[uid] || 0;
              pm.taken += res.meter.taken[uid] || 0;
              pm.ko += res.meter.ko[uid] || 0;
            }
          }
        }
        totalTurns += runTurns;
        if (allClear) {
          fullWins++;
          winTurns += runTurns;
          winSurvivors += lastSurv;
        }
      }

      const winRate = fullWins / runs;
      const margin95 = 1.96 * Math.sqrt(winRate * (1 - winRate) / Math.max(1, runs));
      const membersOut = memStats.map((ms) => ({
        leader: ms.leader,
        champion: ms.champion,
        type: ms.type,
        winRate: ms.wins / runs,
        avgTurns: ms.turns / runs,
        avgSurvivors: ms.wins ? ms.survivors / ms.wins : 0,
      }));
      const minMemberWr = Math.min(...membersOut.map((x) => x.winRate));

      return {
        isLeague: true,
        runs,
        wins: fullWins,
        losses: runs - fullWins,
        stalls,
        winRate,
        margin95,
        avgTurns: totalTurns / runs,
        avgWinTurns: fullWins ? winTurns / fullWins : 0,
        avgSurvivors: fullWins ? winSurvivors / fullWins : 0,
        avgLossBossHpPct: 1 - minMemberWr, // 用于排序的辅助指标（最弱一关未过率）
        members: membersOut,
        perMon: uids.map((uid) => {
          const m = perMon[uid];
          return {
            uid: m.uid,
            id: m.id,
            avgDealt: m.dealt / runs,
            avgDot: m.dot / runs,
            avgTaken: m.taken / runs,
            koRate: m.ko / (runs * league.members.length),
          };
        }),
      };
    }

    // 单宠对精英联盟全体敌人的对位评分（用于盒子排序与自动配队初筛）
    function scoreMonAgainstLeague(mon, league, options = {}) {
      const eliteTier = Math.max(1, Math.min(5, options.eliteTier || 1));
      const isNight = !!options.isNight;
      const ally = { ...mon, foe: false };
      const allyHp = maxHpOf(ally, null, false, eliteTier);
      let weightedSum = 0;
      let totalW = 0;
      const foeScores = [];

      for (const mem of league.members) {
        const cfg = getLeagueMemberConfig(mem, eliteTier, isNight);
        const w = (mem.power || 1) * (mem.champion ? 1.5 : 1);
        for (const em of cfg.enemyMons) {
          const aDps = expectedMoveDps(ally, em, C.MAX_LEVEL, null, isNight, null, eliteTier);
          const eDps = expectedMoveDps(em, ally, C.MAX_LEVEL, null, isNight, null, eliteTier) * cfg.enemyDamageMult;
          const aHtk = aDps > 0 ? Math.max(1, em.maxHp / aDps) : 999;
          const eHtk = eDps > 0 ? Math.max(1, allyHp / eDps) : 999;
          // 提高封顶至 12 并结合击杀回合速度，避免低种族属性免疫慢磨宠与高种族一刀秒神兽同分打平
          const speedEdge = aHtk <= 2 ? 1.15 : aHtk <= 3 ? 1.05 : 1;
          const ratio = Math.min(12, (eHtk / aHtk) * speedEdge);
          foeScores.push({ ratio, w });
          weightedSum += ratio * w;
          totalW += w;
        }
      }

      const avgRatio = weightedSum / Math.max(1e-6, totalW);
      const sp = DEX[mon.id].stats;
      const bst = sp.hp + sp.atk + sp.def + sp.spa + sp.spd + sp.spe;
      // 放大到与神兽评分接近的可读区间
      return {
        mon,
        isLegend: !!DEX[mon.id].legend,
        isMega: isMegaMon(mon),
        bst,
        rank: rankOf(mon),
        effRank: effectiveRank(ally, eliteTier),
        foeScores,
        avgRatio,
        totalScore: avgRatio * 1000,
      };
    }

    function buildLeagueSearchPlan(poolMons, league, options = {}) {
      const eliteTier = Math.max(1, Math.min(5, options.eliteTier || 1));
      const isNight = !!options.isNight;
      const autoSwitch = options.autoSwitch !== false;
      const teamSize = Math.min(C.TEAM_SIZE, options.teamSize || C.TEAM_SIZE);
      const maxLegends = C.ELITE.LEGENDS ?? 1;

      const allowMegaSwap = options.allowMegaSwap ?? DEFAULT_ALLOW_MEGA_SWAP;
      const expandedPool = allowMegaSwap ? expandMegaSwapPool(poolMons) : poolMons;
      const validPool = expandedPool.filter((m) => m && DEX[m.id]);
      const scoredAll = validPool.map((m) => scoreMonAgainstLeague(m, league, { eliteTier, isNight }));

      // v0.6.0 精英联盟：按物种去重，且每队最多 1 只传说/幻之宝可梦、最多 1 只 Mega
      const bestByKey = new Map();
      for (const s of scoredAll) {
        // Mega 保留每只独立候选（进队时再限制最多 1 Mega），非 Mega 按物种去重
        const k = s.isMega ? ('m:' + s.mon.id + ':' + (s.mon.shiny ? 1 : 0)) : speciesKey(s.mon, true);
        const prev = bestByKey.get(k);
        if (!prev || s.totalScore > prev.totalScore) bestByKey.set(k, s);
      }
      const deduped = [...bestByKey.values()].sort((a, b) => b.totalScore - a.totalScore);
      if (!deduped.length) return null;

      // 候选池：分别保留非神兽主力 + 顶级神兽 + 顶级 Mega + 每个天王/冠军的最强针对手
      const candSet = new Map();
      const candKey = (x) => (x.isMega ? ('m:' + x.mon.id + ':' + (x.mon.shiny ? 1 : 0)) : speciesKey(x.mon, true));
      const addList = (arr, n, targetMap = candSet) => {
        for (let i = 0; i < Math.min(n, arr.length); i++) {
          targetMap.set(candKey(arr[i]), arr[i]);
        }
      };
      const nonLegends = deduped.filter((x) => !x.isLegend);
      const legends = deduped.filter((x) => x.isLegend);
      const megas = deduped.filter((x) => x.isMega);
      const byHighRank = [...nonLegends].filter((x) => x.rank >= 2).sort((a, b) => (b.rank - a.rank) || (b.totalScore - a.totalScore));
      const byHighBst = [...nonLegends].filter((x) => x.bst >= 530).sort((a, b) => b.totalScore - a.totalScore);
      addList(nonLegends, 22);
      addList(legends, 10);
      addList(megas, 8);
      addList(byHighRank, 8);
      addList(byHighBst, 8);

      const nFoes = deduped[0].foeScores.length;
      const topCounters = [];
      for (let f = 0; f < nFoes; f++) {
        let best = null, bestR = -1;
        for (let i = 0; i < nonLegends.length; i++) {
          const r = nonLegends[i].foeScores[f].ratio;
          if (r > bestR || (r === bestR && best && nonLegends[i].totalScore > best.totalScore)) {
            bestR = r;
            best = nonLegends[i];
          }
        }
        if (best) {
          candSet.set(candKey(best), best);
          topCounters.push(best);
        }
      }
      const candidates = [...candSet.values()].sort((a, b) => b.totalScore - a.totalScore);
      const scoreMap = new Map(candidates.map((c) => [c.mon.uid, c]));

      // 多维均衡换人池（上限 24）
      const swapSet = new Map();
      addList(nonLegends, 10, swapSet);
      addList(byHighBst, 6, swapSet);
      addList(byHighRank, 6, swapSet);
      addList(legends, 5, swapSet);
      addList(megas, 4, swapSet);
      addList(topCounters.sort((a, b) => b.totalScore - a.totalScore), 5, swapSet);
      const swapPool = [...swapSet.values()].slice(0, 24);

      function canAdd(team, item) {
        if (team.length >= teamSize) return false;
        const k = speciesKey(item.mon, true);
        const oUid = origUidOf(item.mon);
        let legCount = item.isLegend ? 1 : 0;
        let megaCount = item.isMega ? 1 : 0;
        for (let i = 0; i < team.length; i++) {
          if (oUid && origUidOf(team[i].mon) === oUid) return false;
          if (speciesKey(team[i].mon, true) === k) return false;
          if (apartConflict(team[i].mon.id, item.mon.id)) return false;
          if (team[i].isLegend) legCount++;
          if (team[i].isMega) megaCount++;
        }
        return legCount <= maxLegends && megaCount <= 1;
      }

      // 覆盖率最大化评分（每只敌宠取队内最优对位 + 次优备份，非常适合 1v1 autoSwitch 联盟战！）
      function coverageScore(teamArr, backupWeight = 0.25) {
        let sum = 0;
        for (let f = 0; f < nFoes; f++) {
          let top1 = 0, top2 = 0, w = 1;
          for (let i = 0; i < teamArr.length; i++) {
            const fs = teamArr[i].foeScores[f];
            w = fs.w;
            if (fs.ratio >= top1) { top2 = top1; top1 = fs.ratio; }
            else if (fs.ratio > top2) { top2 = fs.ratio; }
          }
          // 用 sqrt 鼓励补齐短板而不是溢出强化已经稳赢的对位
          sum += w * (Math.sqrt(top1) + backupWeight * Math.sqrt(top2));
        }
        return sum;
      }

      function greedyBuild(evalFn) {
        const team = [];
        while (team.length < teamSize) {
          let bestItem = null, bestVal = -Infinity;
          for (const c of candidates) {
            if (!canAdd(team, c)) continue;
            const v = evalFn([...team, c]);
            if (v > bestVal) { bestVal = v; bestItem = c; }
          }
          if (!bestItem) break;
          team.push(bestItem);
        }
        return team;
      }

      const seedTeams = [];
      const seen = new Set();
      const teamSig = (arr) => arr.map((x) => x.mon.uid).sort().join('|');
      const pushSeed = (arr) => {
        if (!arr.length) return;
        const sig = teamSig(arr);
        if (!seen.has(sig)) { seen.add(sig); seedTeams.push(arr); }
      };

      pushSeed(greedyBuild((a) => coverageScore(a, 0.25)));
      pushSeed(greedyBuild((a) => coverageScore(a, 0.6)));
      pushSeed(greedyBuild((a) => a.reduce((acc, x) => acc + x.totalScore, 0)));
      // 偏向冠军/高权重点的补盲阵容
      pushSeed(greedyBuild((a) => {
        let minVal = Infinity;
        for (let f = 0; f < nFoes; f++) {
          let best = 0;
          for (let i = 0; i < a.length; i++) best = Math.max(best, a[i].foeScores[f].ratio);
          if (best < minVal) minVal = best;
        }
        return minVal * 20 + coverageScore(a, 0.2);
      }));
      // 高种族/高 Rank 主力覆盖流
      if (byHighBst.length >= 4 || byHighRank.length >= 4) {
        pushSeed(greedyBuild((a) => coverageScore(a, 0.35) * (1 + teamPowerTieBreaker(a) * 0.04)));
      }

      return { eliteTier, isNight, autoSwitch, candidates, swapPool, scoreMap, seedTeams, canAdd, teamSig };
    }

    function calcLeagueObjective(res, teamArr, speedPriority = false) {
      const sumMemWr = res.members.reduce((a, m) => a + m.winRate, 0) / Math.max(1, res.members.length);
      const minMemWr = Math.min(...res.members.map((m) => m.winRate));
      if (speedPriority && res.winRate >= 0.95) {
        return 100000
          + (res.winRate - 0.95) * 4000
          - (res.avgWinTurns || res.avgTurns) * 40
          + res.avgSurvivors * 2
          + teamPowerTieBreaker(teamArr);
      }
      return res.winRate * 10000 + minMemWr * 800 + sumMemWr * 200 + res.avgSurvivors * 15 - res.avgTurns * (speedPriority ? 4.0 : 1.2) + teamPowerTieBreaker(teamArr);
    }

    async function findBestLeagueTeamsAsync(poolMons, league, options = {}) {
      const yieldTick = () => new Promise((r) => setTimeout(r, 0));
      const onProgress = options.onProgress || (() => {});
      const isCancelled = options.isCancelled || (() => false);
      const speedPriority = !!options.speedPriority;

      onProgress(5, '正在分析盒子对联盟全体天王的对位覆盖…');
      await yieldTick();
      if (isCancelled()) return [];

      const plan = buildLeagueSearchPlan(poolMons, league, options);
      if (!plan) return [];

      const fastRuns = options.fastRuns || 25;
      const midRuns = options.midRuns || 80;
      const verifyRuns = options.verifyRuns || 250;
      const topK = options.topK || 3;
      const evaluated = new Map();

      function evalTeam(teamArr, runs, seed) {
        const sig = plan.teamSig(teamArr);
        const key = `${runs}:${sig}`;
        if (evaluated.has(key)) return evaluated.get(key);
        const res = simulateLeague(teamArr.map((x) => x.mon), league, {
          eliteTier: plan.eliteTier,
          isNight: plan.isNight,
          autoSwitch: plan.autoSwitch,
          runs,
          seed,
          meter: false,
        });
        const entry = { team: teamArr, stats: res, obj: calcLeagueObjective(res, teamArr, speedPriority), sig };
        evaluated.set(key, entry);
        return entry;
      }

      onProgress(18, `评估 ${plan.seedTeams.length} 套初始覆盖阵容…`);
      await yieldTick();
      if (isCancelled()) return [];

      const seedEntries = plan.seedTeams
        .map((t) => evalTeam(t, fastRuns, 404101))
        .sort((a, b) => b.obj - a.obj);

      const bestMap = new Map();
      for (const e of seedEntries) bestMap.set(e.sig, e);

      const swapPool = plan.swapPool;
      const seedsToRefine = seedEntries.slice(0, 3);
      for (let sIdx = 0; sIdx < seedsToRefine.length; sIdx++) {
        let cur = seedsToRefine[sIdx];
        for (let round = 0; round < 2; round++) {
          let improved = false;
          for (let slot = 0; slot < cur.team.length; slot++) {
            if (isCancelled()) return [];
            const base = cur.team.filter((_, idx) => idx !== slot);
            for (const cand of swapPool) {
              if (!plan.canAdd(base, cand)) continue;
              const next = evalTeam([...base, cand], fastRuns, 404101);
              bestMap.set(next.sig, next);
              if (next.obj > cur.obj + 1e-6) {
                cur = next;
                improved = true;
              }
            }
            const pct = 22 + Math.round(((sIdx * 2 + round) * 6 + slot + 1) / (seedsToRefine.length * 12) * 46);
            onProgress(Math.min(70, pct), `联盟换人优化中… 当前通关率 ${(cur.stats.winRate * 100).toFixed(1)}%`);
            await yieldTick();
          }
          if (!improved) break;
        }
      }

      if (isCancelled()) return [];
      onProgress(74, `中精度复筛前 8 套联盟方案（${midRuns} 场）…`);
      await yieldTick();

      const midTop = [...bestMap.values()]
        .sort((a, b) => b.obj - a.obj)
        .slice(0, 8)
        .map((e) => evalTeam(e.team, midRuns, 505201))
        .sort((a, b) => b.obj - a.obj);

      const verifyList = midTop.slice(0, Math.max(topK + 2, 4));
      const finals = [];
      for (let idx = 0; idx < verifyList.length; idx++) {
        if (isCancelled()) return [];
        onProgress(80 + Math.round(((idx + 1) / verifyList.length) * 18), `精确验证第 ${idx + 1}/${verifyList.length} 套联盟方案（${verifyRuns} 场）…`);
        await yieldTick();
        const e = verifyList[idx];
        finals.push({
          mons: e.team.map((x) => x.mon),
          scores: e.team.map((x) => plan.scoreMap.get(x.mon.uid)),
          stats: simulateLeague(e.team.map((x) => x.mon), league, {
            eliteTier: plan.eliteTier,
            isNight: plan.isNight,
            autoSwitch: plan.autoSwitch,
            runs: verifyRuns,
            seed: 888001 + idx * 97,
            meter: true,
          }),
        });
      }

      if (speedPriority) {
        finals.sort((a, b) =>
          calcLeagueObjective(b.stats, b.mons, true) - calcLeagueObjective(a.stats, a.mons, true)
        );
      } else {
        finals.sort((a, b) =>
          (b.stats.winRate - a.stats.winRate) ||
          (calcLeagueObjective(b.stats, b.mons, false) - calcLeagueObjective(a.stats, a.mons, false))
        );
      }
      onProgress(100, speedPriority ? '精英联盟速刷配队完成' : '精英联盟自动配队完成');
      return finals.slice(0, topK);
    }

    /* ====================================================================
     * 5. 当前 Box 全图鉴神兽 & 精英联盟通关扫描（支持自定义胜率阈值）
     * ================================================================== */

    // 快速选出针对某个神兽/阶数的最佳阵容（用于批量全扫；v2 结合多流派种子 + 最多 2 轮精修）
    function quickBestBossTeam(poolMons, boss, eliteTier, runs, probeRuns = 28, allowMegaSwap = DEFAULT_ALLOW_MEGA_SWAP) {
      const isNight = boss.when === 'night' || !!boss.moon;
      const weather = boss.weather || null;
      const plan = buildSearchPlan(poolMons, boss, { eliteTier, isNight, weather, allowMegaSwap });
      if (!plan || !plan.seedTeams.length) return null;

      let bestTeam = plan.seedTeams[0];
      let bestObj = -Infinity;
      let bestFast = null;

      for (let i = 0; i < plan.seedTeams.length; i++) {
        const res = simulateTeam(plan.seedTeams[i].map((x) => x.mon), boss, {
          eliteTier, isNight, weather, runs: probeRuns, seed: 91001, meter: false,
        });
        const obj = calcTeamObjective(res, plan.seedTeams[i]);
        if (obj > bestObj) { bestObj = obj; bestTeam = plan.seedTeams[i]; bestFast = res; }
      }

      // 若初筛胜率不在绝对 100% 也不在绝对无望（剩血 > 62%），做最多 2 轮单人换人精修
      if (bestFast && bestFast.winRate < 0.99 && (bestFast.winRate > 0 || bestFast.avgLossBossHpPct < 0.62)) {
        const swapPool = plan.swapPool.slice(0, 22);
        for (let round = 0; round < 2; round++) {
          let improved = false;
          for (let slot = 0; slot < bestTeam.length; slot++) {
            const base = bestTeam.filter((_, idx) => idx !== slot);
            for (const cand of swapPool) {
              if (!plan.canAdd(base, cand)) continue;
              const nextTeam = [...base, cand];
              const res = simulateTeam(nextTeam.map((x) => x.mon), boss, {
                eliteTier, isNight, weather, runs: probeRuns, seed: 91001, meter: false,
              });
              const obj = calcTeamObjective(res, nextTeam);
              if (obj > bestObj + 1e-6) { bestObj = obj; bestTeam = nextTeam; bestFast = res; improved = true; }
            }
          }
          if (!improved || bestFast.winRate >= 0.99) break;
        }
      }

      const verified = simulateTeam(bestTeam.map((x) => x.mon), boss, {
        eliteTier, isNight, weather, runs, seed: 99001, meter: false,
      });
      return { mons: bestTeam.map((x) => x.mon), stats: verified };
    }

    function quickBestLeagueTeam(poolMons, league, eliteTier, runs, isNight = false, probeRuns = 20, allowMegaSwap = DEFAULT_ALLOW_MEGA_SWAP) {
      const plan = buildLeagueSearchPlan(poolMons, league, { eliteTier, isNight, allowMegaSwap });
      if (!plan || !plan.seedTeams.length) return null;

      let bestTeam = plan.seedTeams[0];
      let bestObj = -Infinity;
      let bestFast = null;

      for (let i = 0; i < plan.seedTeams.length; i++) {
        const res = simulateLeague(plan.seedTeams[i].map((x) => x.mon), league, {
          eliteTier, isNight, autoSwitch: true, runs: probeRuns, seed: 92001, meter: false,
        });
        const obj = calcLeagueObjective(res, plan.seedTeams[i]);
        if (obj > bestObj) { bestObj = obj; bestTeam = plan.seedTeams[i]; bestFast = res; }
      }

      if (bestFast && bestFast.winRate < 0.99 && bestFast.members.some((m) => m.winRate > 0.1)) {
        const swapPool = plan.swapPool.slice(0, 16);
        for (let slot = 0; slot < bestTeam.length; slot++) {
          const base = bestTeam.filter((_, idx) => idx !== slot);
          for (const cand of swapPool) {
            if (!plan.canAdd(base, cand)) continue;
            const nextTeam = [...base, cand];
            const res = simulateLeague(nextTeam.map((x) => x.mon), league, {
              eliteTier, isNight, autoSwitch: true, runs: probeRuns, seed: 92001, meter: false,
            });
            const obj = calcLeagueObjective(res, nextTeam);
            if (obj > bestObj + 1e-6) { bestObj = obj; bestTeam = nextTeam; bestFast = res; }
          }
        }
      }

      const verified = simulateLeague(bestTeam.map((x) => x.mon), league, {
        eliteTier, isNight, autoSwitch: true, runs, seed: 98001, meter: false,
      });
      return { mons: bestTeam.map((x) => x.mon), stats: verified };
    }

    // 1:1 复刻游戏 LegendZones.eliteGem：
    // 普通精英神兽：E1/E2/E4 掉主属性传说宝石(:3)，E3 掉副属性传说宝石(:3，单属性则仍为主属性)
    // 周二传说超级团战(boss.mega)：E2/E4 掉主属性至尊宝石(:4)，E5 掉副属性至尊宝石(:4，单属性则仍为主属性)
    function bossEliteGemType(boss, tier = 1) {
      if (!boss || boss.noElite || boss.wb) return null;
      const ts = DEX[boss.foeId]?.types || [];
      if (!ts.length) return null;
      if (boss.mega) {
        return (tier === 5 && ts[1]) ? ts[1] : ts[0];
      }
      return (tier === 3 && ts[1]) ? ts[1] : ts[0];
    }

    function bossEliteGemTypes(boss) {
      if (!boss || boss.noElite || boss.wb) return [];
      const ts = DEX[boss.foeId]?.types || [];
      if (!ts.length) return [];
      // 盖诺赛克特 E1~E4 全是卡带道具，无宝石掉落
      if (boss.zoneId === 649) return [];
      return [...new Set(ts)];
    }

    function leagueEliteGemTypes(league) {
      if (!league || !Array.isArray(league.members)) return [];
      return [...new Set(league.members.map((m) => m.type).filter(Boolean))];
    }

    function buildOwnedSpeciesSet(save) {
      const set = new Set();
      for (const m of save?.mons || []) {
        if (!m || !m.id) continue;
        set.add(m.id);
        const base = DEX[m.id]?.base;
        if (base) set.add(base);
      }
      return set;
    }

    // v0.6+ 精英重做进度读取（1:1 复刻游戏 LegendZones.eliteBest：优先读重做字段 rec.r.t，旧版 rec.t 仅作历史记录）
    function bossEliteCleared(zoneId, save) {
      const rec = save?.elite?.[zoneId];
      if (!rec) return 0;
      if (rec.r && typeof rec.r === 'object') return Number(rec.r.t) || 0;
      const reworkTs = C.ELITE?.REWORK_AT ? Date.parse(C.ELITE.REWORK_AT) : 0;
      if (reworkTs && rec.at && Number(rec.at) < reworkTs) return 0;
      return Number(rec.t) || 0;
    }

    function bossEliteLegacyCleared(zoneId, save) {
      const rec = save?.elite?.[zoneId];
      return rec ? (Number(rec.t) || 0) : 0;
    }

    function bossChromaStatus(zoneId, save) {
      const cx = save?.elite?.[zoneId]?.cx;
      if (!cx) return 0;
      return cx.caught ? 2 : cx.won ? 1 : 0;
    }

    // 1:1 复刻 v0.6.291+ 游戏 LegendZones.chromaStage：0=未解锁E5, 2=待1%抓闪（过E5直接开启）, 3=已捕获异色
    function bossChromaStage(boss, save) {
      if (!boss || boss.noElite || boss.wb) return 0;
      const cx = save?.elite?.[boss.zoneId]?.cx;
      const cleared = bossEliteCleared(boss.zoneId, save);
      if (boss.mega) {
        return cx?.caught ? 3 : cleared >= 5 ? 2 : 0;
      }
      return cx?.caught ? 3 : (cx?.won || cleared >= 5) ? 2 : 0;
    }

    const ELITE_ITEM_TIERS = { '487:1': 1, '720:1': 1, '649:1': 1, '649:2': 1, '649:3': 1, '649:4': 1 };

    function resolveEliteGotMap(boss, save) {
      const rec = save?.elite?.[boss.zoneId];
      if (rec?.got && typeof rec.got === 'object') return rec.got;
      if (rec && (rec.t || 0) > 0) {
        const legacyMap = boss.mega
          ? (C.ELITE?.MEGA_REWARDS || { 1: 'gem', 2: 'gem', 3: 'frame', 4: 'gem', 5: 'gem' })
          : (C.ELITE?.REWARDS || { 1: 'gem', 2: 'gem', 3: 'gem', 4: 'gem', 5: 'frame' });
        const got = {};
        for (let k = 1; k <= Math.min(5, rec.t); k++) {
          got[k] = (!boss.mega && ELITE_ITEM_TIERS[`${boss.zoneId}:${k}`]) ? 'item' : legacyMap[k];
        }
        return got;
      }
      return {};
    }

    // 返回该神兽/周二超级首领当前存档仍可领取宝石的阶数列表（默认包含第一+第二属性宝石）
    // v0.6.245+ 周二传说超级团战 E1/E2/E4 给主属性至尊宝石(:4)，E5 给副属性至尊宝石(:4)，E3 给头像框
    function bossUnclaimedGemTiers(boss, save, primaryOnly = false) {
      if (!boss || boss.noElite || boss.wb) return [];
      const ts = DEX[boss.foeId]?.types || [];
      if (!ts.length) return [];
      const got = resolveEliteGotMap(boss, save);
      const out = [];
      const gemTiers = boss.mega ? [1, 2, 4, 5] : [1, 2, 3, 4];
      const gemTier = boss.mega ? 4 : 3;
      for (const t of gemTiers) {
        if (!boss.mega && ELITE_ITEM_TIERS[`${boss.zoneId}:${t}`]) continue;
        if (got[t] === 'gem') continue;
        const isSecTier = boss.mega ? (t === 5) : (t === 3);
        const gemType = (isSecTier && ts[1]) ? ts[1] : ts[0];
        const isSecondary = isSecTier && !!ts[1] && ts[1] !== ts[0];
        if (primaryOnly && isSecondary) continue;
        out.push({ tier: t, type: gemType, isSecondary, gemTier });
      }
      return out;
    }

    // 统一返回该 Boss 当前存档所有未完成奖励（宝石[主+副属性/至尊]、专属道具、Mega 普通捕捉、头像框、✦异色捕捉）
    function bossUnclaimedRewards(boss, save) {
      if (!boss || boss.noElite || boss.wb) {
        return { gems: [], items: [], capture: false, frame: false, chroma: { stage: 0, needed: false }, hasAny: false };
      }
      const got = resolveEliteGotMap(boss, save);
      const gems = bossUnclaimedGemTiers(boss, save, false);
      const items = [];
      if (!boss.mega) {
        for (let t = 1; t <= 4; t++) {
          if (ELITE_ITEM_TIERS[`${boss.zoneId}:${t}`] && got[t] !== 'item') items.push(t);
        }
      }
      const hasDex = !!(save?.raw?.dex && save.raw.dex[boss.zoneId]);
      const capture = !!boss.mega && !hasDex && got[1] !== 'capture';
      const frameTier = boss.mega ? 3 : 5;
      const frame = got[frameTier] !== 'frame';
      const chromaStage = bossChromaStage(boss, save);
      const chromaNeeded = chromaStage < 3;
      const hasAny = gems.length > 0 || items.length > 0 || capture || frame || chromaNeeded;
      return {
        gems,
        items,
        capture,
        frame,
        frameTier,
        chroma: { stage: chromaStage, needed: chromaNeeded },
        hasAny,
      };
    }

    function leagueUnclaimedGemTiers(league, save) {
      if (!league) return [];
      const cleared = save?.eliteLeague?.[league.region]?.t || 0;
      const out = [];
      for (let t = 1; t <= 5; t++) {
        if (t > cleared) out.push(t);
      }
      return out;
    }

    function isBossEliteUnlocked(boss, save, ownedSet = null) {
      if (!boss || boss.noElite || boss.wb) return false;
      if (!save || !save.raw?.dex) return true; // 未导入真实存档（或示例盒子）时不做隐藏
      if (boss.mega) {
        // 周二传说超级团体战：通关卡洛斯联盟后解锁
        const kalosLg = (DATA.leagues || []).find((l) => l.region === 'kalos');
        return kalosLg ? isLeagueEliteUnlocked(kalosLg, save) : true;
      }
      if ((save.elite?.[boss.zoneId]?.t || 0) > 0) return true;
      const dex = save.raw.dex;
      // 多形态神兽区域（如代欧奇希斯 386）需收集齐全部 4 形态图鉴
      if (boss.zoneId === 386) {
        return [386, 38601, 38602, 38603].every((id) => !!dex[id]);
      }
      if (!dex[boss.zoneId]) return false;
      const owned = ownedSet || buildOwnedSpeciesSet(save);
      return owned.has(boss.zoneId);
    }

    function isLeagueEliteUnlocked(league, save) {
      if (!league) return false;
      if (!save || !save.raw?.adv) return true;
      if ((save.eliteLeague?.[league.region]?.t || 0) > 0) return true;
      const adv = save.raw.adv;
      const members = league.members || [];
      if (!members.length) return false;
      const lastMem = members[members.length - 1];
      const lastCh = Math.max(...members.map((m) => m.ch ?? -1));
      if (lastCh >= 0 && (adv.unlocked || 0) > lastCh) return true;
      if (lastMem?.leaderRaw && adv.paidLeaders?.[`${lastCh}:${lastMem.leaderRaw}`]) return true;
      return false;
    }

    async function scanBoxClearancesAsync(poolMons, options = {}) {
      const yieldTick = () => new Promise((r) => setTimeout(r, 0));
      const threshold = options.threshold ?? 0.8;         // 0..1，如 0.8 = 80%
      const scope = options.scope || 'all';              // 'all' | 'boss' | 'league'
      const region = options.region || 'all';            // 'all' | 'kanto' | ...
      const targetTier = options.targetTier ?? 'max';    // 'max'（探测最高可过阶）或 0..5（指定单阶）
      const gemType = options.gemType || 'all';          // 'all' | 传说宝石属性 key
      const save = options.save || null;
      const onlyUnlocked = options.onlyUnlocked !== false && !!save && !!(save.raw?.dex || save.raw?.adv);
      const onlyUnclaimed = options.onlyUnclaimed !== false && !!save && !!(save.raw?.dex || save.raw?.adv);
      const ownedSet = onlyUnlocked ? buildOwnedSpeciesSet(save) : null;
      const verifyRuns = options.verifyRuns || 120;
      const isNightLeague = !!options.isNight;
      const allowMegaSwap = options.allowMegaSwap ?? DEFAULT_ALLOW_MEGA_SWAP;
      const onMeta = options.onMeta || (() => {});
      const onItem = options.onItem || (() => {});
      const onProgress = options.onProgress || (() => {});
      const isCancelled = options.isCancelled || (() => false);

      const tasks = [];
      let skippedLocked = 0;
      let skippedClaimed = 0;
      if (scope === 'all' || scope === 'league') {
        for (const lg of DATA.leagues || []) {
          if (region !== 'all' && lg.region !== region) continue;
          if (targetTier === 0 || targetTier === 6) continue; // 精英联盟只有 E1~E5
          if (gemType !== 'all' && !leagueEliteGemTypes(lg).includes(gemType)) continue;
          if (onlyUnlocked && !isLeagueEliteUnlocked(lg, save)) {
            skippedLocked++;
            continue;
          }
          if (onlyUnclaimed) {
            const rem = leagueUnclaimedGemTiers(lg, save);
            if (!rem.length || (targetTier !== 'max' && !rem.includes(targetTier))) {
              skippedClaimed++;
              continue;
            }
          }
          tasks.push({ kind: 'league', target: lg });
        }
      }
      if (scope === 'all' || scope === 'boss') {
        for (const b of DATA.bosses || []) {
          if (region !== 'all' && b.region !== region) continue;
          if (targetTier !== 'max' && targetTier > 0 && b.noElite) continue;
          if (targetTier === 6 && b.mega) continue; // 周二超级首领通 E5 后直接 1% 抓闪，无独立 E6 战
          const bGemTypes = bossEliteGemTypes(b);
          if (gemType !== 'all' && !bGemTypes.includes(gemType)) continue;
          // 扫描精英（'max' 或 E1~E6）且开启「仅扫描已解锁」时，按游戏 LegendZones.eliteShown 规则过滤未解锁神兽
          if (onlyUnlocked && targetTier !== 0 && !isBossEliteUnlocked(b, save, ownedSet)) {
            skippedLocked++;
            continue;
          }
          if (onlyUnclaimed && targetTier !== 0) {
            const rew = bossUnclaimedRewards(b, save);
            if (targetTier === 6) {
              if (!rew.chroma.needed) { skippedClaimed++; continue; }
            } else if (gemType !== 'all') {
              const matchGems = rew.gems.filter((g) => g.type === gemType);
              if (!matchGems.length || (targetTier !== 'max' && !matchGems.some((g) => g.tier === targetTier))) {
                skippedClaimed++;
                continue;
              }
            } else if (!rew.hasAny) {
              skippedClaimed++;
              continue;
            } else if (targetTier !== 'max') {
              const tierUnclaimed =
                rew.gems.some((g) => g.tier === targetTier) ||
                rew.items.includes(targetTier) ||
                (rew.capture && targetTier === 1) ||
                (rew.frame && targetTier === rew.frameTier) ||
                (rew.chroma.needed && targetTier === 5 && bossEliteCleared(b.zoneId, save) < 5);
              if (!tierUnclaimed) {
                skippedClaimed++;
                continue;
              }
            }
          }
          tasks.push({ kind: 'boss', target: b });
        }
      }
      onMeta({ totalTasks: tasks.length, skippedLocked, skippedClaimed });

      const results = [];
      for (let idx = 0; idx < tasks.length; idx++) {
        if (isCancelled()) break;
        const t = tasks[idx];
        onProgress(Math.round((idx / Math.max(1, tasks.length)) * 100), `扫描 ${idx + 1}/${tasks.length}：${t.target.name}`);
        await yieldTick();
        if (isCancelled()) break;

        let item;
        if (t.kind === 'boss') {
          const boss = t.target;
          if (targetTier !== 'max') {
            const r = quickBestBossTeam(poolMons, boss, targetTier, verifyRuns, 28, allowMegaSwap);
            const wr = r ? r.stats.winRate : 0;
            item = {
              kind: 'boss',
              key: boss.key,
              zoneId: boss.zoneId,
              name: boss.name,
              region: boss.region,
              zoneName: boss.zoneName,
              passed: wr >= threshold,
              bestTier: wr >= threshold ? targetTier : -1,
              testedTier: targetTier,
              winRate: wr,
              mons: r ? r.mons : [],
              stats: r ? r.stats : null,
            };
          } else {
            // 最高可过阶数二分探测（精英神兽：测 E1..E5，若 E1 未过则测普通 0；noElite 仅测普通 0）
            const tiers = boss.noElite ? [0] : [0, 1, 2, 3, 4, 5];
            let bestPassTier = -1;
            let bestPassObj = null;
            let lastTestedTier = tiers[0];
            let lastTestedObj = null;

            if (tiers.length === 1) {
              const r0 = quickBestBossTeam(poolMons, boss, 0, verifyRuns, 28, allowMegaSwap);
              lastTestedTier = 0; lastTestedObj = r0;
              if (r0 && r0.stats.winRate >= threshold) { bestPassTier = 0; bestPassObj = r0; }
            } else {
              // 先探 E1（最关键分水岭：能不能打精英模式）
              const r1 = quickBestBossTeam(poolMons, boss, 1, verifyRuns, 28, allowMegaSwap);
              lastTestedTier = 1; lastTestedObj = r1;
              if (r1 && r1.stats.winRate >= threshold) {
                bestPassTier = 1; bestPassObj = r1;
                // 再探 E3，二分收窄到 E2 / E4 / E5
                const r3 = quickBestBossTeam(poolMons, boss, 3, verifyRuns, 28, allowMegaSwap);
                if (r3 && r3.stats.winRate >= threshold) {
                  bestPassTier = 3; bestPassObj = r3;
                  const r5 = quickBestBossTeam(poolMons, boss, 5, verifyRuns, 28, allowMegaSwap);
                  if (r5 && r5.stats.winRate >= threshold) {
                    bestPassTier = 5; bestPassObj = r5;
                    // 若 E5 已过且普通神兽存在 ✦ 异色挑战，继续向上探测 E6（✦ 异色）
                    if (!boss.mega && !boss.noElite && boss.chromaKnobs) {
                      const r6 = quickBestBossTeam(poolMons, boss, 6, verifyRuns, 28, allowMegaSwap);
                      if (r6 && r6.stats.winRate >= threshold) {
                        bestPassTier = 6; bestPassObj = r6;
                      }
                    }
                  } else {
                    const r4 = quickBestBossTeam(poolMons, boss, 4, verifyRuns, 28, allowMegaSwap);
                    if (r4 && r4.stats.winRate >= threshold) { bestPassTier = 4; bestPassObj = r4; }
                  }
                } else {
                  const r2 = quickBestBossTeam(poolMons, boss, 2, verifyRuns, 28, allowMegaSwap);
                  if (r2 && r2.stats.winRate >= threshold) { bestPassTier = 2; bestPassObj = r2; }
                }
              } else {
                // 精英 I 未达阈值，补测普通模式（E0）
                const r0 = quickBestBossTeam(poolMons, boss, 0, verifyRuns, 28, allowMegaSwap);
                lastTestedTier = 0; lastTestedObj = r0;
                if (r0 && r0.stats.winRate >= threshold) { bestPassTier = 0; bestPassObj = r0; }
              }
            }

            const chosen = bestPassObj || lastTestedObj;
            item = {
              kind: 'boss',
              key: boss.key,
              zoneId: boss.zoneId,
              name: boss.name,
              region: boss.region,
              zoneName: boss.zoneName,
              passed: bestPassTier >= 0,
              bestTier: bestPassTier,
              testedTier: bestPassTier >= 0 ? bestPassTier : lastTestedTier,
              winRate: chosen ? chosen.stats.winRate : 0,
              mons: chosen ? chosen.mons : [],
              stats: chosen ? chosen.stats : null,
            };
          }
        } else {
          // 精英联盟（E1..E5）
          const lg = t.target;
          if (targetTier !== 'max') {
            const r = quickBestLeagueTeam(poolMons, lg, targetTier, verifyRuns, isNightLeague, 20, allowMegaSwap);
            const wr = r ? r.stats.winRate : 0;
            item = {
              kind: 'league',
              key: lg.key,
              region: lg.region,
              name: lg.name,
              zoneName: `${lg.members.length} 场连战`,
              passed: wr >= threshold,
              bestTier: wr >= threshold ? targetTier : -1,
              testedTier: targetTier,
              winRate: wr,
              mons: r ? r.mons : [],
              stats: r ? r.stats : null,
            };
          } else {
            let bestPassTier = -1;
            let bestPassObj = null;
            let lastTestedObj = null;
            const r1 = quickBestLeagueTeam(poolMons, lg, 1, verifyRuns, isNightLeague, 20, allowMegaSwap);
            lastTestedObj = r1;
            if (r1 && r1.stats.winRate >= threshold) {
              bestPassTier = 1; bestPassObj = r1;
              const r3 = quickBestLeagueTeam(poolMons, lg, 3, verifyRuns, isNightLeague, 20, allowMegaSwap);
              if (r3 && r3.stats.winRate >= threshold) {
                bestPassTier = 3; bestPassObj = r3;
                const r5 = quickBestLeagueTeam(poolMons, lg, 5, verifyRuns, isNightLeague, 20, allowMegaSwap);
                if (r5 && r5.stats.winRate >= threshold) {
                  bestPassTier = 5; bestPassObj = r5;
                } else {
                  const r4 = quickBestLeagueTeam(poolMons, lg, 4, verifyRuns, isNightLeague, 20, allowMegaSwap);
                  if (r4 && r4.stats.winRate >= threshold) { bestPassTier = 4; bestPassObj = r4; }
                }
              } else {
                const r2 = quickBestLeagueTeam(poolMons, lg, 2, verifyRuns, isNightLeague, 20, allowMegaSwap);
                if (r2 && r2.stats.winRate >= threshold) { bestPassTier = 2; bestPassObj = r2; }
              }
            }
            const chosen = bestPassObj || lastTestedObj;
            item = {
              kind: 'league',
              key: lg.key,
              region: lg.region,
              name: lg.name,
              zoneName: `${lg.members.length} 场连战`,
              passed: bestPassTier >= 0,
              bestTier: bestPassTier,
              testedTier: bestPassTier >= 0 ? bestPassTier : 1,
              winRate: chosen ? chosen.stats.winRate : 0,
              mons: chosen ? chosen.mons : [],
              stats: chosen ? chosen.stats : null,
            };
          }
        }

        results.push(item);
        onItem(item, idx + 1, tasks.length);
      }

      onProgress(100, isCancelled() ? '已取消扫描' : `扫描完成（共 ${results.length} 项）`);
      return results;
    }

    return {
      DATA,
      unpackSave,
      createRng,
      tasteEff,
      tasteMult,
      tasteSummary,
      setShinyDexSave,
      setShinyDexOverride,
      setShinyCustomPct,
      shinyDexInfo,
      shinyBonusOf,
      isMegaMon,
      origUidOf,
      expandMegaSwapPool,
      DEFAULT_ALLOW_MEGA_SWAP,
      rankOf,
      effectiveRank,
      statScale,
      lvlOf,
      statsOf,
      maxHpOf,
      typeEff,
      weatherMult,
      movePower,
      moveAcc,
      powerCondMult,
      selectPowerMult,
      learnOf,
      calcNormalAura,
      getBossConfig,
      getLeagueMemberConfig,
      validateTeam,
      simulateOneBattle,
      simulateTeam,
      simulateLeagueGym,
      simulateLeague,
      scoreMonAgainstBoss,
      scoreMonAgainstLeague,
      findBestTeams,
      findBestTeamsAsync,
      findBestLeagueTeamsAsync,
      bossEliteGemType,
      bossEliteGemTypes,
      bossUnclaimedGemTiers,
      bossUnclaimedRewards,
      leagueUnclaimedGemTiers,
      bossEliteCleared,
      bossEliteLegacyCleared,
      bossChromaStatus,
      bossChromaStage,
      leagueEliteGemTypes,
      suggestTeamMoveBans,
      isBossEliteUnlocked,
      isLeagueEliteUnlocked,
      scanBoxClearancesAsync,
    };
  }

  return {
    unpackSave,
    createRng,
    createEngine,
  };
});
