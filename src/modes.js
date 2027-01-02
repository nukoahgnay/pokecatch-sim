// PokeCatch 地下通道（Underground）、糖果工厂（CandyRun）、方块首领（BlocBoss）
// 1:1 战斗模拟器与阵容推荐器（零依赖，Node 与浏览器通用）

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PCModes = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // FNV-1a 哈希与 Park-Miller RNG（与游戏 BlocBoss / CandyRun 完全一致）
  function fnv32(str) {
    let h = 2166136261;
    const s = String(str);
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
  }

  function lcgRng(seed) {
    let s = (seed % 2147483647) || 1;
    if (s < 0) s += 2147483646;
    return function () {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
  }

  function createModes(engine) {
    const DATA = engine.DATA;
    const C = DATA.config;
    const DEX = DATA.pokedex;
    const MOVES = DATA.moves;
    const TYPE_CHART = DATA.typeChart;
    const ST = DATA.status;
    const U = DATA.underground;
    const CR = DATA.candyRun;
    const BB = DATA.blocBoss;
    const BLACKLIST = new Set(C.MOVE_BLACKLIST || []);
    const SIG_STATUS = new Set(ST.signature || []);
    const RESIST_ON = new Set(ST.resist?.ON || []);
    const DITTO_ID = 132;
    const TASTE_KEYS = ['atk', 'def', 'spa', 'spd', 'spe'];
    const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

    function capOfKey(key) {
      if (SIG_STATUS.has(key)) return ST.cap?.signature ?? 50;
      const m = MOVES[key];
      return m?.power ? (ST.cap?.damaging ?? 30) : (ST.cap?.status ?? 75);
    }

    /* ---------------- 通用辅助 ---------------- */

    function origUidOf(mon) {
      return engine.origUidOf ? engine.origUidOf(mon) : (mon?._origUid || mon?.uid || '');
    }

    function expandPool(poolMons, options = {}) {
      const allow = options.allowMegaSwap ?? !!engine.DEFAULT_ALLOW_MEGA_SWAP;
      if (!allow || !engine.expandMegaSwapPool) return poolMons;
      return engine.expandMegaSwapPool(poolMons, options.saveRaw || null);
    }

    function apartConflict(idA, idB) {
      for (const [leader, group] of C.TEAM_APART || []) {
        if ((idA === leader && group.includes(idB)) || (idB === leader && group.includes(idA))) return true;
      }
      return false;
    }

    // 与游戏 a.Game.Tt 一致（eventTeam 去重键：每队限 1 只 Mega，同物种非闪/闪分别算，单形态组共享键）
    function eventTeamKey(mon) {
      if (DEX[mon.id]?.mega) return 'mega';
      const single = DEX[mon.id]?.single;
      return single || ((mon.shiny ? 'shiny:' : 'mon:') + mon.id);
    }

    function rawTypeEff(moveType, defTypes) {
      let eff = 1;
      const row = TYPE_CHART[moveType];
      if (row) {
        for (let i = 0; i < defTypes.length; i++) {
          const v = row[defTypes[i]];
          if (v !== undefined) eff *= v;
        }
      }
      return eff;
    }

    // 对应游戏 a.Game.bestMoveAgainst（供 BlocBoss 1:1 使用）
    function bestMoveAgainst(mon, defTypes) {
      const spec = DEX[mon.id];
      let bestKey = null, bestSc = -1;
      for (const [lv, key] of engine.learnOf(mon)) {
        if (lv > mon.level || BLACKLIST.has(key)) continue;
        const m = MOVES[key];
        if (!m) continue;
        const pw = engine.movePower(key);
        if (pw <= 0) continue;
        const eff = rawTypeEff(m.type, defTypes);
        const off = m.cat === 'phys' ? spec.stats.atk : spec.stats.spa;
        const sc = pw * (engine.moveAcc(key) / 100) * (spec.types.includes(m.type) ? 1.5 : 1) * eff * off;
        if (sc > bestSc) { bestSc = sc; bestKey = key; }
      }
      if (!bestKey || bestSc <= 0) {
        // fallback bestMove(mon)
        let k2 = null, s2 = -1, last = null;
        for (const [lv, key] of engine.learnOf(mon)) {
          if (lv > mon.level) continue;
          last = key;
          if (BLACKLIST.has(key)) continue;
          const m = MOVES[key];
          if (!m) continue;
          const pw = engine.movePower(key);
          if (pw <= 0) continue;
          const off = m.cat === 'phys' ? spec.stats.atk : spec.stats.spa;
          const sc = pw * (engine.moveAcc(key) / 100) * (spec.types.includes(m.type) ? 1.5 : 1) * off;
          if (sc > s2) { s2 = sc; k2 = key; }
        }
        const chosen = k2 || last || 'struggle';
        const m = MOVES[chosen];
        return { key: chosen, name: m.name, type: m.type, cat: m.cat, power: k2 || !last ? engine.movePower(chosen) : 0, acc: engine.moveAcc(chosen) };
      }
      const m = MOVES[bestKey];
      return { key: bestKey, name: m.name, type: m.type, cat: m.cat, power: engine.movePower(bestKey), acc: engine.moveAcc(bestKey) };
    }

    /* ======================================================================
     * 1. 方块首领（BlocBoss）—— 与 a.BlocBoss.plan 100% 逐事件一致
     * ==================================================================== */

    function blocStepsOf(taste) {
      return taste === BB.MULTI.TASTE ? BB.MULTI.STEPS : BB.STEPS;
    }

    function blocStepName(stepIdx, taste) {
      const st = blocStepsOf(taste)[stepIdx];
      if (!st) return `阶 ${stepIdx}`;
      if (st.r) {
        const rom = ROMAN[Math.floor(st.r) - 1] || String(Math.floor(st.r));
        return `R${rom}${st.r % 1 ? '+' : ''}`;
      }
      return `Lv.${st.lv}`;
    }

    function blocBossAt(bossId, stepIdx, taste) {
      const st = blocStepsOf(taste)[stepIdx];
      const base = DEX[bossId].stats;
      const bst = base.hp + base.atk + base.def + base.spa + base.spd + base.spe;
      const norm = BB.BST / bst;
      const lv = st.lv;
      const rScale = C.RANK_STAT ** (st.r || 0);
      const calc = (k) => Math.floor((Math.floor(2 * base[k] * norm * lv / 100) + 5) * rScale * (k === taste ? 1 + BB.LIKE : 1));
      const hpStat = Math.floor((Math.floor(2 * base.hp * norm * lv / 100) + lv + 10) * rScale);
      return {
        id: bossId,
        level: lv,
        rank: st.r || 0,
        types: DEX[bossId].types,
        stats: { atk: calc('atk'), def: calc('def'), spa: calc('spa'), spd: calc('spd'), spe: calc('spe') },
        hp: Math.round(hpStat * BB.HP_K * (st.hp ?? 1)),
      };
    }

    function blocBaseDmg(lv, power, off, def) {
      return Math.floor(Math.floor(Math.floor(2 * lv / 5 + 2) * power * off / Math.max(1, def)) / 50) + 2;
    }

    // 与游戏 a.BlocBoss.plan 完全一致的单场 150 秒实时模拟
    function simulateBlocBoss(teamMons, bossId, taste = 'atk', seed = 123456) {
      const rng = lcgRng(seed);
      const steps = blocStepsOf(taste);
      const n = teamMons.length;
      if (!n) return { boss: bossId, taste, step: 0, pct: 1, dmg: 0, got: 0, rb: 0, dur: 0, allKo: true, perMonDmg: [] };

      let step = 0;
      let curBoss = blocBossAt(bossId, 0, taste);
      let bossHp = curBoss.hp;
      let totalDmg = 0;

      const allies = teamMons.slice(0, BB.TEAM).map((m) => {
        const st = engine.statsOf(m, null);
        const mv = bestMoveAgainst(m, curBoss.types);
        const cat = mv.cat === 'spec' ? 'spa' : 'atk';
        const mh = engine.maxHpOf(m, null, false); // HP_BOOST = 1.1
        return {
          m,
          st,
          mv,
          cat,
          L: Math.min(100, m.level),
          stab: DEX[m.id].types.includes(mv.type) ? 1.5 : 1,
          hp: mh,
          max: mh,
          ko: null,
          dealt: 0,
        };
      });

      const bossInterval = BB.BOSS_S / (taste === 'spe' ? 1 + BB.LIKE : 1);
      const bossMoves = BB.MOVES[bossId];
      let nextBossT = bossInterval;
      let moveIdx = Math.floor(rng() * bossMoves.length);
      const timers = allies.map((_, idx) => ({
        hit: 0.3 + idx * BB.HIT_S / allies.length,
        sp: BB.SPECIAL_S * (0.35 + 0.65 * idx / allies.length),
      }));

      let lastT = 0;

      function allyStrike(ally, mult) {
        const defv = ally.cat === 'atk' ? curBoss.stats.def : curBoss.stats.spd;
        const crit = rng() < 1 / 16;
        const roll = 0.85 + 0.15 * rng();
        const eff = Math.max(0.25, rawTypeEff(ally.mv.type, curBoss.types));
        const dmg = Math.round(blocBaseDmg(ally.L, ally.mv.power, ally.st[ally.cat], defv) * ally.stab * eff * roll * (crit ? 1.5 : 1) * mult * BB.TEAM_K);
        totalDmg += dmg;
        ally.dealt += dmg;
        let rem = dmg;
        while (rem >= bossHp && step < steps.length - 1) {
          rem -= bossHp;
          step++;
          curBoss = blocBossAt(bossId, step, taste);
          bossHp = curBoss.hp;
        }
        bossHp = Math.max(0, bossHp - rem);
      }

      for (let iter = 0; iter < 20000; iter++) {
        const alive = [];
        for (let i = 0; i < allies.length; i++) if (allies[i].ko == null) alive.push(allies[i]);
        if (!alive.length) break;

        let t = nextBossT;
        let actorIdx = -1;
        let kind = 'boss';
        for (let i = 0; i < allies.length; i++) {
          if (allies[i].ko != null) continue;
          if (timers[i].sp < t) { t = timers[i].sp; actorIdx = i; kind = 'sp'; }
          if (timers[i].hit < t) { t = timers[i].hit; actorIdx = i; kind = 'hit'; }
        }
        if (t >= BB.RIPOSTE_S) break;
        lastT = t;

        if (kind === 'hit') {
          allyStrike(allies[actorIdx], 1);
          timers[actorIdx].hit = t + BB.HIT_S * (0.92 + 0.16 * rng());
        } else if (kind === 'sp') {
          allyStrike(allies[actorIdx], BB.SPECIAL_X);
          timers[actorIdx].sp = t + BB.SPECIAL_S;
          timers[actorIdx].hit = Math.max(timers[actorIdx].hit, t + 1);
        } else {
          const mvKey = bossMoves[moveIdx++ % bossMoves.length];
          const mvInfo = MOVES[mvKey];
          const pw = engine.movePower(mvKey);
          const isSpread = BB.SPREAD.includes(mvKey);
          const off = mvInfo.cat === 'spec' ? curBoss.stats.spa : curBoss.stats.atk;
          const stab = DEX[bossId].types.includes(mvInfo.type) ? 1.5 : 1;
          const targets = isSpread ? alive : [alive[Math.floor(rng() * alive.length)]];
          for (let j = 0; j < targets.length; j++) {
            const tg = targets[j];
            const defv = mvInfo.cat === 'spec' ? tg.st.spd : tg.st.def;
            const dmg = Math.round(blocBaseDmg(curBoss.level, pw, off, defv) * stab * rawTypeEff(mvInfo.type, DEX[tg.m.id].types) * (0.85 + 0.15 * rng()) * (isSpread ? BB.SPREAD_X : 1) * BB.BOSS_K);
            tg.hp = Math.max(0, tg.hp - dmg);
            if (!tg.hp) tg.ko = t;
          }
          nextBossT = t + bossInterval;
        }
      }

      const allKo = allies.every((a) => a.ko != null);
      let got = 0, rb = 0;
      for (let i = 1; i <= step; i++) {
        got += steps[i].g || 0;
        rb += steps[i].rb || 0;
      }

      return {
        boss: bossId,
        taste,
        step,
        stepName: blocStepName(step, taste),
        pct: bossHp / Math.max(1, curBoss.hp),
        dmg: totalDmg,
        got,
        rb,
        dur: allKo ? lastT : BB.RIPOSTE_S,
        allKo,
        perMon: allies.map((a) => ({ uid: a.m.uid, id: a.m.id, dealt: a.dealt, ko: a.ko != null, koAt: a.ko, move: a.mv.key })),
      };
    }

    function evaluateBlocBossTeam(teamMons, options = {}) {
      const bossId = options.bossId || 'all';
      const taste = options.taste || 'all';
      const runs = options.runs || 8;
      const bossList = bossId === 'all' ? BB.BOSSES : [Number(bossId)];
      const tasteList = taste === 'single-avg' ? TASTE_KEYS : [taste];

      let totalStep = 0, totalGot = 0, totalRb = 0, totalDmg = 0, totalPct = 0, count = 0;
      const perMonAcc = Object.create(null);
      for (const m of teamMons) perMonAcc[m.uid] = { uid: m.uid, id: m.id, dealt: 0, ko: 0 };

      for (const bId of bossList) {
        for (const tKey of tasteList) {
          for (let r = 0; r < runs; r++) {
            const res = simulateBlocBoss(teamMons, bId, tKey, fnv32(`bb|${bId}|${tKey}|${r}`));
            totalStep += res.step;
            totalGot += res.got;
            totalRb += res.rb;
            totalDmg += res.dmg;
            totalPct += (1 - res.pct);
            count++;
            for (const pm of res.perMon) {
              if (perMonAcc[pm.uid]) {
                perMonAcc[pm.uid].dealt += pm.dealt;
                perMonAcc[pm.uid].ko += pm.ko ? 1 : 0;
              }
            }
          }
        }
      }

      const avgStep = totalStep / Math.max(1, count);
      const avgGot = totalGot / Math.max(1, count);
      const avgRb = totalRb / Math.max(1, count);
      const avgDmg = totalDmg / Math.max(1, count);
      // 综合奖励分：普通方块 + 彩虹方块×12 + 进度微调（用于在相同阶数内区分伤害差距）
      const rewardValue = avgGot + avgRb * 12 + avgStep * 0.2 + (totalPct / Math.max(1, count)) * 0.15;

      return {
        avgStep,
        stepName: blocStepName(Math.floor(avgStep), tasteList[0]),
        avgGot,
        avgRb,
        avgDmg,
        rewardValue,
        samples: count,
        perMon: teamMons.map((m) => ({
          uid: m.uid,
          id: m.id,
          avgDealt: perMonAcc[m.uid].dealt / Math.max(1, count),
          koRate: perMonAcc[m.uid].ko / Math.max(1, count),
        })),
      };
    }

    function scoreMonForBlocBoss(mon, bossId = 'all', taste = 'all') {
      const bossList = bossId === 'all' ? BB.BOSSES : [Number(bossId)];
      const tKey = taste === 'single-avg' ? 'atk' : taste;
      const st = engine.statsOf(mon, null);
      const hp = engine.maxHpOf(mon, null, false);
      const lv = Math.min(100, mon.level);
      let sum = 0;

      for (let i = 0; i < bossList.length; i++) {
        const bId = bossList[i];
        // 以中后期 R4 阶 Boss 作为衡量标准（既考验 DPS 又考验抗伤）
        const refIdx = tKey === 'all' ? 11 : 7;
        const b = blocBossAt(bId, Math.min(refIdx, blocStepsOf(tKey).length - 1), tKey);
        const mv = bestMoveAgainst(mon, b.types);
        const isSpec = mv.cat === 'spec';
        const off = isSpec ? st.spa : st.atk;
        const defv = isSpec ? b.stats.spd : b.stats.def;
        const stab = DEX[mon.id].types.includes(mv.type) ? 1.5 : 1;
        const eff = Math.max(0.25, rawTypeEff(mv.type, b.types));
        const hitDmg = blocBaseDmg(lv, mv.power, off, defv) * stab * eff;
        // 150s 内期望攻击速率：1/1.1 + 3/12 ≈ 1.16 普攻/秒
        const dps = hitDmg * (1 / BB.HIT_S + BB.SPECIAL_X / BB.SPECIAL_S);

        // 估算承伤生存时长
        const moves = BB.MOVES[bId];
        let avgTaken = 0;
        for (const mk of moves) {
          const mi = MOVES[mk];
          const bOff = mi.cat === 'spec' ? b.stats.spa : b.stats.atk;
          const aDef = mi.cat === 'spec' ? st.spd : st.def;
          const bStab = DEX[bId].types.includes(mi.type) ? 1.5 : 1;
          const isSp = BB.SPREAD.includes(mk);
          const share = isSp ? BB.SPREAD_X : 0.1; // 单体均摊 1/10，AOE 全吃 ×0.5
          avgTaken += blocBaseDmg(b.level, engine.movePower(mk), bOff, aDef) * bStab * rawTypeEff(mi.type, DEX[mon.id].types) * share;
        }
        avgTaken /= moves.length;
        const bossDps = avgTaken / BB.BOSS_S;
        const surviveS = Math.min(BB.RIPOSTE_S, hp / Math.max(1, bossDps));
        sum += dps * surviveS;
      }
      return sum / bossList.length;
    }

    function recommendBlocBossTeam(poolMons, options = {}) {
      const bossId = options.bossId || 'all';
      const taste = options.taste || 'all';
      const evalRuns = options.runs || (bossId === 'all' ? 2 : 12);
      const expanded = expandPool(poolMons, options);

      const dedup = new Map();
      for (const m of expanded) {
        if (!m || !DEX[m.id]) continue;
        const sc = scoreMonForBlocBoss(m, bossId, taste);
        // 保留不同 Mega 候选以便组合「A戴石 + B拆石」或「A拆石 + B戴石」，单队仍严格限 1 只 Mega
        const k = DEX[m.id]?.mega ? `mega:${m.id}:${m.shiny ? 1 : 0}` : eventTeamKey(m);
        const prev = dedup.get(k);
        if (!prev || sc > prev.score) dedup.set(k, { mon: m, score: sc });
      }
      const ranked = [...dedup.values()].sort((a, b) => b.score - a.score);
      if (!ranked.length) return { mons: [], stats: null };

      const canAdd = (team, m) => {
        if (team.length >= BB.TEAM) return false;
        const k = eventTeamKey(m);
        const ou = origUidOf(m);
        for (const t of team) {
          if (ou && origUidOf(t) === ou) return false;
          if (eventTeamKey(t) === k || apartConflict(t.id, m.id)) return false;
        }
        return true;
      };

      const team = [];
      for (const item of ranked) {
        if (canAdd(team, item.mon)) team.push(item.mon);
        if (team.length >= BB.TEAM) break;
      }

      // 若队中同时包含「戴石 Mega A」和「拆石成员 B」，尝试互换超级石（A拆石 + B戴石）择优
      const byOrigId = new Map();
      for (const item of ranked) {
        const ou = origUidOf(item.mon);
        if (!ou) continue;
        if (!byOrigId.has(ou)) byOrigId.set(ou, []);
        byOrigId.get(ou).push(item.mon);
      }

      const tryMegaFlip = (curTeam, curEv, runs) => {
        const megaIdx = curTeam.findIndex((m) => DEX[m.id]?.mega);
        if (megaIdx < 0) return { team: curTeam, ev: curEv };
        const curMega = curTeam[megaIdx];
        const altNonMega = (byOrigId.get(origUidOf(curMega)) || []).find((x) => !DEX[x.id]?.mega);
        if (!altNonMega) return { team: curTeam, ev: curEv };
        let bestT = curTeam, bestE = curEv;
        for (let i = 0; i < curTeam.length; i++) {
          if (i === megaIdx) continue;
          const altMega = (byOrigId.get(origUidOf(curTeam[i])) || []).find((x) => DEX[x.id]?.mega);
          if (!altMega) continue;
          const rest = curTeam.filter((_, idx) => idx !== megaIdx && idx !== i);
          if (!canAdd(rest, altNonMega)) continue;
          const withBase = [...rest, altNonMega];
          if (!canAdd(withBase, altMega)) continue;
          const next = [...withBase, altMega];
          const ev = evaluateBlocBossTeam(next, { bossId, taste, runs });
          if (ev.rewardValue > bestE.rewardValue + 1e-6 || (Math.abs(ev.rewardValue - bestE.rewardValue) < 1e-6 && ev.avgDmg > bestE.avgDmg)) {
            bestT = next;
            bestE = ev;
          }
        }
        return { team: bestT, ev: bestE };
      };

      // 针对单一 Boss 时，用真实 1:1 模拟器做一轮局部换人精修（前 20 候选替换后 4 槽）
      if (bossId !== 'all' && ranked.length > team.length) {
        let curEval = evaluateBlocBossTeam(team, { bossId, taste, runs: 5 });
        const flipped = tryMegaFlip(team, curEval, 5);
        if (flipped.team !== team) { team.splice(0, team.length, ...flipped.team); curEval = flipped.ev; }
        const swapPool = ranked.slice(0, Math.min(20, ranked.length)).map((x) => x.mon);
        for (let slot = team.length - 1; slot >= Math.max(0, team.length - 5); slot--) {
          const base = team.filter((_, idx) => idx !== slot);
          for (const cand of swapPool) {
            if (!canAdd(base, cand)) continue;
            const nextTeam = [...base, cand];
            const ev = evaluateBlocBossTeam(nextTeam, { bossId, taste, runs: 5 });
            if (ev.rewardValue > curEval.rewardValue + 1e-6 || (Math.abs(ev.rewardValue - curEval.rewardValue) < 1e-6 && ev.avgDmg > curEval.avgDmg)) {
              team.splice(0, team.length, ...nextTeam);
              curEval = ev;
            }
          }
        }
      }

      const finalStats = evaluateBlocBossTeam(team, { bossId, taste, runs: evalRuns });
      const rankedUnique = [];
      const seenRankedOrig = new Set();
      for (const item of ranked) {
        const ou = origUidOf(item.mon);
        if (ou && seenRankedOrig.has(ou)) continue;
        if (ou) seenRankedOrig.add(ou);
        rankedUnique.push(item);
        if (rankedUnique.length >= 18) break;
      }
      return { mons: team, stats: finalStats, ranked: rankedUnique };
    }

    /* ======================================================================
     * 2. 持久血量 1v1 训练家战斗内核（供地下通道 & 糖果工厂共用，1:1 真实规则）
     * ==================================================================== */

    function createPersistentAlly(src) {
      const lv = Math.min(100, src.level);
      const st = engine.statsOf({ ...src, level: lv }, null);
      const mh = Math.floor(st.hp * Math.min(C.HP_LEVEL_MAX, 1 + C.HP_LEVEL_SCALE * lv / 100) * C.HP_BOOST);
      const dmg = [];
      const sts = [];
      const types = DEX[src.id].types;
      for (const [reqLv, key] of engine.learnOf(src)) {
        if (reqLv > lv) continue;
        const m = MOVES[key];
        if (!m) continue;
        const pw = engine.movePower(key);
        if (pw > 0) {
          if (!BLACKLIST.has(key)) {
            dmg.push({ key, type: m.type, isPhys: m.cat === 'phys', power: pw, acc: engine.moveAcc(key), stab: types.includes(m.type) ? 1.5 : 1 });
          }
        } else if (ST.moves[key]) {
          sts.push({ key, type: m.type, status: ST.moves[key][0], chance: Math.min(m.acc || ST.moves[key][1], capOfKey(key)) });
        }
      }
      return {
        uid: src.uid,
        id: src.id,
        level: lv,
        shiny: !!src.shiny,
        rank: engine.rankOf(src),
        hp: mh,
        maxHp: mh,
        st,
        types,
        dmg,
        sts,
        status: null,
        sleep: 0,
        bit: 0,
        confused: 0,
      };
    }

    function createTrainerEnemy(id, level, rank, statMult, isShiny = false, sb = null) {
      const mock = { id, level, rank: rank || 0, statMult: statMult || 1, shiny: !!isShiny, ...(sb != null ? { sb } : {}), foe: true };
      const st = engine.statsOf(mock, null);
      const mh = Math.floor(st.hp * Math.min(C.HP_LEVEL_MAX, 1 + C.HP_LEVEL_SCALE * level / 100) * C.HP_BOOST);
      const dmg = [];
      const sts = [];
      const types = DEX[id].types;
      for (const [reqLv, key] of DEX[id].learnAll) {
        if (reqLv > level) continue;
        const m = MOVES[key];
        if (!m) continue;
        const pw = engine.movePower(key);
        if (pw > 0) {
          if (!BLACKLIST.has(key)) {
            dmg.push({ key, type: m.type, isPhys: m.cat === 'phys', power: pw, acc: engine.moveAcc(key), stab: types.includes(m.type) ? 1.5 : 1 });
          }
        } else if (ST.moves[key]) {
          sts.push({ key, type: m.type, status: ST.moves[key][0], chance: Math.min(m.acc || ST.moves[key][1], capOfKey(key)) });
        }
      }
      return { id, level, hp: mh, maxHp: mh, st, types, dmg, sts, status: null, sleep: 0, bit: 0, confused: 0 };
    }

    // 1:1 精确 1v1 训练家遭遇战（含 0 威力异常变化技、状态递减抗性、专属技能异常上限、斩杀高命中优先、autoSwitch、血量状态跨层保留）
    function fightTrainerBattle(allies, enemies, rng) {
      const cn = C.ENEMY_DAMAGE.trainer ?? 0.9;
      const moveChance = ST.moveChance ?? 0.3;
      const resStep = ST.resist?.STEP ?? 0.6;
      const resFloor = ST.resist?.FLOOR ?? 0.25;
      const stStat = (m, k) => {
        const fx = ST.fx.STAT[m.status];
        return fx && fx[0] === k ? fx[1] : 1;
      };
      const canGetSt = (def, st) => {
        const imm = ST.immune[st] || [];
        return st === 'confusion' ? !def.confused : (!def.status && !imm.some((t) => def.types.includes(t)));
      };
      const bestMv = (att, def, ignoreSt = false) => {
        const aAtk = att.st.atk * (ignoreSt ? 1 : stStat(att, 'atk'));
        const aSpa = att.st.spa * (ignoreSt ? 1 : stStat(att, 'spa'));
        const dDef = Math.max(1, def.st.def * (ignoreSt ? 1 : stStat(def, 'def')));
        const dSpd = Math.max(1, def.st.spd * (ignoreSt ? 1 : stStat(def, 'spd')));
        const lvTerm = 2 * att.level / 5 + 2;
        let best = null, bestSc = 0;
        for (let i = 0; i < att.dmg.length; i++) {
          const d = att.dmg[i];
          const eff = engine.typeEff(d.type, def.types);
          if (eff === 0) continue;
          const sc = (lvTerm * d.power * engine.selectPowerMult(d.key, att, def, ignoreSt) * (d.isPhys ? aAtk / dDef : aSpa / dSpd) / 50 + 2) * (d.acc / 100) * d.stab * eff;
          if (sc > bestSc) { bestSc = sc; best = d; }
        }
        return best || { key: 'struggle', type: 'normal', isPhys: true, power: 50, acc: 100, stab: 1, typeless: true };
      };
      const calcDmg = (att, def, mv, roll, crit, ignoreSt = false) => {
        const off = mv.isPhys ? att.st.atk * (ignoreSt ? 1 : stStat(att, 'atk')) : att.st.spa * (ignoreSt ? 1 : stStat(att, 'spa'));
        const defv = Math.max(1, mv.isPhys ? def.st.def * (ignoreSt ? 1 : stStat(def, 'def')) : def.st.spd * (ignoreSt ? 1 : stStat(def, 'spd')));
        const eff = mv.typeless ? 1 : engine.typeEff(mv.type, def.types);
        if (eff === 0) return 0;
        const effPow = mv.power * engine.powerCondMult(mv.key, att, def, ignoreSt);
        const base = (2 * att.level / 5 + 2) * effPow * off / defv / 50 + 2;
        const lvGap = C.LEVEL_GAP ** (att.level - def.level);
        return Math.max(1, Math.floor(base * (mv.typeless ? 1 : mv.stab) * eff * lvGap * (crit ? C.CRIT_MULT : 1) * roll));
      };
      // 与游戏 En() 一致：若存在 0.85 最低浮动即可必杀的招式，优先选命中率最高者
      const pickKoMove = (att, def, isAlly) => {
        let best = null;
        for (let i = 0; i < att.dmg.length; i++) {
          const d = att.dmg[i];
          let dmg = calcDmg(att, def, d, 0.85, false, false);
          if (!isAlly && dmg > 0) dmg = Math.max(1, Math.round(dmg * cn));
          if (dmg >= def.hp) {
            if (!best || d.acc > best.acc || (d.acc === best.acc && d.power > best.power)) best = d;
          }
        }
        return best;
      };
      // 与游戏 Es() 一致：返回技能表最后（最高等级）学到的对目标有效的 0 威力变化技
      const pickStatusMv = (att, def) => {
        let picked = null;
        for (let i = 0; i < att.sts.length; i++) {
          const s = att.sts[i];
          if (canGetSt(def, s.status) && engine.typeEff(s.type, def.types, true) !== 0) picked = s;
        }
        return picked;
      };
      const pickBestAlly = (enemy, curAlly) => {
        let best = null, bestS = -Infinity;
        for (let i = 0; i < allies.length; i++) {
          const a = allies[i];
          if (a.hp <= 0) continue;
          const aMv = bestMv(a, enemy, true);
          const eMv = bestMv(enemy, a, true);
          const aDmg = calcDmg(a, enemy, aMv, 0.925, false, true) * (aMv.acc / 100);
          const eDmg = calcDmg(enemy, a, eMv, 0.925, false, true) * (eMv.acc / 100);
          const aHtk = aDmg > 0 ? Math.max(1, enemy.maxHp / aDmg) : 1000;
          const eHtk = eDmg > 0 ? Math.max(1, a.maxHp / eDmg) : 1000;
          const s = Math.log2(eHtk / aHtk) + (a === curAlly ? 0.1 : 0);
          if (s > bestS) { bestS = s; best = a; }
        }
        return best;
      };

      const missPity = new WeakSet();
      const srCount = new WeakMap();
      const resistMult = (def, st) => {
        if (!RESIST_ON.has(st)) return 1;
        const c = srCount.get(def) || 0;
        return Math.max(resFloor, resStep ** c);
      };
      const applySt = (def, st) => {
        if (st === 'confusion') {
          def.confused = 2 + Math.floor(rng() * 4);
        } else {
          def.status = st;
          def.bit = 0;
          if (st === 'sleep') def.sleep = 1 + Math.floor(rng() * 3);
          if (RESIST_ON.has(st)) srCount.set(def, (srCount.get(def) || 0) + 1);
        }
      };

      let eIdx = 0;
      let curAlly = null;
      let turn = 0;
      let calm = 0;

      while (eIdx < enemies.length) {
        const enemy = enemies[eIdx];
        if (enemy.hp <= 0) { eIdx++; continue; }
        const nextAlly = pickBestAlly(enemy, curAlly);
        if (!nextAlly) return false;
        if (nextAlly !== curAlly) {
          if (curAlly) curAlly.confused = 0;
          curAlly = nextAlly;
        }
        turn++;
        if (++calm > C.STALL_ROUNDS || turn > C.MAX_ROUNDS) {
          const aRatio = allies.reduce((s, m) => s + m.hp, 0) / allies.reduce((s, m) => s + m.maxHp, 0);
          const eRatio = enemies.reduce((s, m) => s + m.hp, 0) / enemies.reduce((s, m) => s + m.maxHp, 0);
          return aRatio > eRatio;
        }

        const aSpe = curAlly.st.spe * (curAlly.status === 'paralysis' ? 0.25 : 1);
        const eSpe = enemy.st.spe * (enemy.status === 'paralysis' ? 0.25 : 1);
        const order = aSpe > eSpe || (aSpe === eSpe && rng() < 0.5)
          ? [[curAlly, enemy, true], [enemy, curAlly, false]]
          : [[enemy, curAlly, false], [curAlly, enemy, true]];

        for (let k = 0; k < 2; k++) {
          const [att, def, isAlly] = order[k];
          if (att.hp <= 0 || def.hp <= 0) continue;

          // Pre-turn status
          let skip = false;
          if (att.status === 'sleep') {
            if (att.sleep > 0) { att.sleep--; skip = true; }
            else att.status = null;
          } else if (att.status === 'freeze') {
            if (rng() >= ST.thaw) skip = true;
            else att.status = null;
          } else if (att.status === 'paralysis') {
            att.bit++;
            if (rng() < ST.fullPara) skip = true;
          }
          if (!skip && att.confused > 0) {
            if (--att.confused <= 0) att.confused = 0;
            else if (rng() < ST.confSelfHit) {
              const selfD = Math.max(1, Math.floor((2 * att.level / 5 + 2) * 40 * att.st.atk / att.st.def / 50 + 2));
              att.hp = Math.max(0, att.hp - selfD);
              calm = 0;
              skip = true;
            }
          }

          if (!skip && att.hp > 0) {
            const koMv = pickKoMove(att, def, isAlly);
            const stMv = !koMv ? pickStatusMv(att, def) : null;
            let didStatusMove = false;
            if (stMv) {
              const fallbackMv = bestMv(att, def, false);
              if (rng() < moveChance || fallbackMv.typeless) {
                didStatusMove = true;
                if (engine.typeEff(stMv.type, def.types, true) !== 0 &&
                    rng() * 100 < stMv.chance * resistMult(def, stMv.status)) {
                  applySt(def, stMv.status);
                  calm = 0;
                }
              }
            }

            if (!didStatusMove) {
              const mv = koMv || bestMv(att, def, false);
              let miss = false;
              if (missPity.has(att)) missPity.delete(att);
              else if (rng() * 100 > mv.acc) { missPity.add(att); miss = true; }

              if (!miss) {
                const crit = rng() < C.CRIT_CHANCE;
                let dmg = calcDmg(att, def, mv, 0.85 + rng() * 0.15, crit, false);
                if (!isAlly && dmg > 0) dmg = Math.max(1, Math.round(dmg * cn));
                if (dmg > 0) {
                  def.hp = Math.max(0, def.hp - dmg);
                  calm = 0;
                  if (def.hp > 0) {
                    const cureSpec = C.POWER_IF?.[mv.key];
                    if (cureSpec?.cure && cureSpec.foe?.includes(def.status)) {
                      def.status = null;
                      def.bit = 0;
                      def.sleep = 0;
                    }
                  }
                  if (def.hp > 0 && def.status === 'freeze' && mv.type === 'fire') def.status = null;
                  if (def.hp > 0 && ST.moves[mv.key]) {
                    const row = ST.moves[mv.key];
                    const st = row[0] === 'tri' ? ['burn', 'paralysis', 'freeze'][Math.floor(rng() * 3)] : row[0];
                    if (canGetSt(def, st) && rng() * 100 < Math.min(row[1], capOfKey(mv.key)) * resistMult(def, st)) {
                      applySt(def, st);
                    }
                  }
                }
              }
            }
          }

          // Post-turn status
          if (att.hp > 0 && def.hp > 0) {
            if (att.status === 'paralysis' && att.bit >= ST.fx.PARA_TURNS) {
              att.status = null; att.bit = 0;
            } else if (att.status === 'burn' || att.status === 'poison') {
              const dot = Math.max(1, Math.floor(att.maxHp / 8));
              att.hp = Math.max(0, att.hp - dot);
              calm = 0;
              att.bit++;
              if (att.bit >= ST.fx.DOT_TURNS && att.hp > 0) { att.status = null; att.bit = 0; }
            }
          }
        }
      }
      return true;
    }

    function healAllies(allies) {
      for (let i = 0; i < allies.length; i++) {
        allies[i].hp = allies[i].maxHp;
        allies[i].status = null;
        allies[i].sleep = 0;
        allies[i].bit = 0;
        allies[i].confused = 0;
      }
    }

    /* ======================================================================
     * 3. 地下通道（Underground）1:1 爬层模拟与多队推荐
     * ==================================================================== */

    const UNDER_LV100_FLOOR = Math.ceil((100 - U.LV0) / U.STEP) + 1;
    function underLevelOf(floor) { return Math.min(100, Math.round(U.LV0 + (floor - 1) * U.STEP)); }
    function underFoeRankBand(floor) {
      const fr = U.FOE_RANKS;
      if (!fr || floor < fr.FROM) return null;
      const ratio = (floor - fr.FROM) / fr.EVERY;
      const rMax = C.RANK_MAX;
      if (ratio >= rMax) return { low: rMax, high: rMax, p: 1 };
      const hi = Math.floor(ratio) + 1;
      return { low: hi - 1, high: hi, p: ratio % 1 };
    }
    function underStatMult(floor) {
      const fr = U.FOE_RANKS;
      if (fr) {
        return 1 + Math.max(0, floor - (fr.FROM + C.RANK_MAX * fr.EVERY)) * (fr.AFTER || 0);
      }
      const deep = U.DEEP_FROM || Infinity;
      const deep2 = Math.max(deep, U.DEEP2_FROM || Infinity);
      const deepOver = U.DEEP_OVER ?? U.OVER;
      return 1
        + Math.max(0, Math.min(floor, deep) - UNDER_LV100_FLOOR) * U.OVER
        + Math.max(0, Math.min(floor, deep2) - deep) * deepOver
        + Math.max(0, floor - deep2) * (U.DEEP2_OVER ?? deepOver);
    }

    function simulateUndergroundRun(teamMons, themeKey, options = {}) {
      const theme = U.THEMES.find((t) => t.key === themeKey) || U.THEMES[0];
      const startFloor = options.startFloor || 1;
      const maxFloor = options.maxFloor || U.FLOORS;
      const rng = options.rng || Math.random;

      const allies = teamMons.slice(0, U.TEAM).map(createPersistentAlly);
      if (!allies.length) return { floors: 0, guards: 0, lostOnGuard: false };

      let cleared = startFloor - 1;
      let guards = 0;
      let lostOnGuard = false;
      let killerId = null;

      const rollWildRank = (band) => {
        if (!band) return 0;
        if (band.p >= 1 || band.low === band.high || rng() < band.p) return band.high;
        return band.low;
      };

      for (let fl = startFloor; fl <= maxFloor; fl++) {
        const lv = underLevelOf(fl);
        const mult = underStatMult(fl);
        const rkBand = underFoeRankBand(fl);

        // 基础野怪战
        const wildId = theme.wild[Math.floor(rng() * theme.wild.length)];
        const wonWild = fightTrainerBattle(allies, [createTrainerEnemy(wildId, lv, rollWildRank(rkBand), mult)], rng);
        if (!wonWild) { killerId = wildId; break; }

        // v0.6.0: 250 层起每层额外野怪战（400 层起每层最多额外 +2 场，共 3 场）
        const ef = U.EXTRA_FIGHTS;
        if (ef && fl > ef.FROM) {
          const ft = ef.MAX * Math.min(1, (fl - ef.FROM) / Math.max(1, ef.TO - ef.FROM));
          const extraCnt = Math.floor(ft) + ((ft % 1) && rng() < (ft % 1) ? 1 : 0);
          let deadExtra = false;
          for (let ex = 0; ex < extraCnt; ex++) {
            const exId = theme.wild[Math.floor(rng() * theme.wild.length)];
            const wonEx = fightTrainerBattle(allies, [createTrainerEnemy(exId, lv, rollWildRank(rkBand), mult)], rng);
            if (!wonEx) { killerId = exId; deadExtra = true; break; }
          }
          if (deadExtra) break;
        }

        if (rng() < U.CAMP) healAllies(allies);

        if (U.GUARD_EVERY && fl % U.GUARD_EVERY === 0) {
          healAllies(allies);
          const guardId = theme.guard[Math.floor(rng() * theme.guard.length)];
          const guardRank = rkBand?.high || 0;
          const wonGuard = fightTrainerBattle(allies, [createTrainerEnemy(guardId, lv, guardRank, mult * U.GUARD_MULT)], rng);
          if (!wonGuard) { lostOnGuard = true; killerId = guardId; break; }
          guards++;
        }
        cleared = fl;
      }

      return { floors: cleared, guards, lostOnGuard, killerId };
    }

    function calcUndergroundLoot(startFloor, endFloor) {
      const startBonus = U.START_BONUS?.[startFloor] || 1;
      const bonus = startBonus * (U.LOOT_MULT ?? 1);
      const evTable = U.bandEv || [];
      const cleared = Math.max(0, Math.floor(endFloor) - startFloor + 1);
      let g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, geoVal = 0, shards = 0, money = 0, starf = 0, plate = 0;

      for (let b = 0; b < evTable.length; b++) {
        const lo = Math.max(startFloor, evTable[b].minFloor);
        const nextMin = evTable[b + 1]?.minFloor ?? (U.FLOORS + 1);
        const hi = Math.min(Math.floor(endFloor), nextMin - 1);
        if (hi < lo) continue;
        const cnt = hi - lo + 1;
        const row = evTable[b];
        g0 += cnt * row.g0 * bonus;
        g1 += cnt * row.g1 * bonus;
        g2 += cnt * row.g2 * bonus;
        g3 += cnt * row.g3 * bonus;
        g4 += cnt * (row.g4 || 0) * bonus;
        geoVal += cnt * row.geoVal * bonus;
        shards += cnt * row.shards * bonus;
        money += cnt * row.money * bonus;
        starf += cnt * row.starf * bonus;
        plate += cnt * row.plate * bonus;
      }

      const endFl = Math.floor(endFloor);
      const baseWallMs = U.WALL_FROM?.[startFloor] ?? U.WALL_MS ?? 30000;
      const deepFrom = U.WALL_DEEP?.FROM ?? Infinity;
      const deepWallMs = U.WALL_DEEP?.MS ?? baseWallMs;
      const shallowCnt = Math.max(0, Math.min(endFl, deepFrom - 1) - startFloor + 1);
      const deepCnt = Math.max(0, endFl - Math.max(startFloor, deepFrom) + 1);
      const stepOverheadMs = 5000;
      const estMin = Math.round((shallowCnt * (baseWallMs + stepOverheadMs) + deepCnt * (deepWallMs + stepOverheadMs)) / 60000);
      // 综合掉落评分：以超级晶洞 + 传说晶洞 + 综合晶洞价值为核心，辅以碎片价值
      const lootScore = geoVal + g4 * 12 + g3 * 8 + shards * 0.08;
      return {
        cleared,
        bonus,
        g0, g1, g2, g3, g4,
        geoVal,
        shards,
        money: Math.round(money),
        starf,
        plate,
        estMin,
        lootScore,
      };
    }

    function evaluateUndergroundTeam(teamMons, themeKey, options = {}) {
      const startFloor = options.startFloor || 1;
      const runs = options.runs || 8;
      const seed = options.seed || 5151;
      const themes = themeKey === 'all' ? U.THEMES.map((t) => t.key) : [themeKey];
      const rng = engine.createRng(seed);

      let sumFloor = 0, minFloor = Infinity, maxFloor = 0, sumGuards = 0, guardLoss = 0, total = 0;
      for (const tk of themes) {
        for (let r = 0; r < runs; r++) {
          const res = simulateUndergroundRun(teamMons, tk, { startFloor, rng });
          sumFloor += res.floors;
          if (res.floors < minFloor) minFloor = res.floors;
          if (res.floors > maxFloor) maxFloor = res.floors;
          sumGuards += res.guards;
          if (res.lostOnGuard) guardLoss++;
          total++;
        }
      }
      const avgFloor = sumFloor / Math.max(1, total);
      const loot = calcUndergroundLoot(startFloor, avgFloor);

      return {
        startFloor,
        avgFloor,
        minFloor: minFloor === Infinity ? 0 : minFloor,
        maxFloor,
        avgGuards: sumGuards / Math.max(1, total),
        guardLossRate: guardLoss / Math.max(1, total),
        estShards: Math.round(loot.shards),
        estMoney: loot.money,
        loot,
      };
    }

    // 自定义 1~3 宠地下通道高精度异步模拟（支持 50~1000 场，输出中位数/均值/最大最小/500层率/分布/高频翻车守卫）
    async function simulateUndergroundCustomAsync(teamMons, themeKey, options = {}) {
      const yieldTick = () => new Promise((r) => setTimeout(r, 0));
      const startFloor = options.startFloor || 150;
      const runs = Math.max(10, Math.min(2000, options.runs || 200));
      const seed = options.seed || 202612;
      const onProgress = options.onProgress || (() => {});
      const isCancelled = options.isCancelled || (() => false);
      const themes = themeKey === 'all' ? U.THEMES.map((t) => t.key) : [themeKey];
      const rng = engine.createRng(seed);

      const floors = [];
      let sumFloor = 0, sumGuards = 0, guardLosses = 0, clear500 = 0, clearMax = 0;
      const killerMap = new Map();
      const lootSum = { cleared: 0, g0: 0, g1: 0, g2: 0, g3: 0, g4: 0, geoVal: 0, shards: 0, money: 0, starf: 0, plate: 0, estMin: 0 };
      const chunk = 20;

      for (let r = 0; r < runs; r++) {
        if (isCancelled()) return null;
        const tk = themes[r % themes.length];
        const res = simulateUndergroundRun(teamMons, tk, { startFloor, rng });
        floors.push(res.floors);
        sumFloor += res.floors;
        sumGuards += res.guards;
        if (res.floors >= 500) clear500++;
        if (res.floors >= U.FLOORS) clearMax++;
        if (res.lostOnGuard) guardLosses++;
        if (res.killerId != null) {
          const kk = `${res.lostOnGuard ? 'g' : 'w'}:${res.killerId}`;
          const prev = killerMap.get(kk) || { id: res.killerId, isGuard: res.lostOnGuard, count: 0 };
          prev.count++;
          killerMap.set(kk, prev);
        }
        const l = calcUndergroundLoot(startFloor, res.floors);
        lootSum.cleared += l.cleared;
        lootSum.g0 += l.g0; lootSum.g1 += l.g1; lootSum.g2 += l.g2; lootSum.g3 += l.g3; lootSum.g4 += l.g4;
        lootSum.geoVal += l.geoVal; lootSum.shards += l.shards; lootSum.money += l.money;
        lootSum.starf += l.starf; lootSum.plate += l.plate; lootSum.estMin += l.estMin;

        if ((r + 1) % chunk === 0 || r === runs - 1) {
          onProgress(Math.round(((r + 1) / runs) * 100), `正在模拟第 ${r + 1}/${runs} 场…`);
          await yieldTick();
        }
      }

      floors.sort((a, b) => a - b);
      const n = floors.length;
      const pctAt = (p) => floors[Math.min(n - 1, Math.max(0, Math.floor((n - 1) * p)))];
      const medianFloor = n % 2 === 1 ? floors[(n - 1) >> 1] : (floors[(n >> 1) - 1] + floors[n >> 1]) / 2;
      const avgFloor = sumFloor / Math.max(1, n);
      const bonus = (U.START_BONUS?.[startFloor] || 1) * (U.LOOT_MULT ?? 1);
      const loot = {
        cleared: lootSum.cleared / n,
        bonus,
        g0: lootSum.g0 / n,
        g1: lootSum.g1 / n,
        g2: lootSum.g2 / n,
        g3: lootSum.g3 / n,
        g4: lootSum.g4 / n,
        geoVal: lootSum.geoVal / n,
        shards: lootSum.shards / n,
        money: Math.round(lootSum.money / n),
        starf: lootSum.starf / n,
        plate: lootSum.plate / n,
        estMin: Math.round(lootSum.estMin / n),
      };

      const bucketDefs = [
        { label: '<150F', test: (f) => f < 150 },
        { label: '150~249F', test: (f) => f >= 150 && f < 250 },
        { label: '250~349F', test: (f) => f >= 250 && f < 350 },
        { label: '350~499F', test: (f) => f >= 350 && f < 500 },
        { label: '500~699F', test: (f) => f >= 500 && f < 700 },
        { label: '700F+', test: (f) => f >= 700 },
      ];
      const buckets = bucketDefs.map((b) => {
        const cnt = floors.filter(b.test).length;
        return { label: b.label, count: cnt, pct: cnt / n };
      });
      const totalLosses = n - clearMax;
      const topKillers = [...killerMap.values()]
        .sort((a, b) => b.count - a.count)
        .slice(0, 6)
        .map((k) => ({
          id: k.id,
          name: DEX[k.id]?.name || String(k.id),
          isGuard: k.isGuard,
          count: k.count,
          pct: k.count / Math.max(1, totalLosses),
        }));

      return {
        runs: n,
        startFloor,
        themeKey,
        medianFloor,
        avgFloor,
        minFloor: floors[0] || 0,
        maxFloor: floors[n - 1] || 0,
        p25Floor: pctAt(0.25),
        p75Floor: pctAt(0.75),
        clear500Rate: clear500 / n,
        clearMaxRate: clearMax / n,
        avgGuards: sumGuards / n,
        guardLossRate: guardLosses / Math.max(1, totalLosses),
        loot,
        buckets,
        topKillers,
      };
    }

    // 自定义 1~6 宠糖果工厂高精度异步模拟
    async function simulateCandyCustomAsync(teamMons, typeKey, options = {}) {
      const yieldTick = () => new Promise((r) => setTimeout(r, 0));
      const runs = Math.max(10, Math.min(1000, options.runs || 200));
      const seed = options.seed || 202613;
      const onProgress = options.onProgress || (() => {});
      const isCancelled = options.isCancelled || (() => false);
      const types = typeKey === 'all' ? Object.keys(DATA.types) : [typeKey];
      const rng = engine.createRng(seed);

      const floors = [];
      let sumFloor = 0, sumXl = 0, sumBig = 0, sumRare = 0, sumXp = 0;
      const chunk = 20;

      for (let r = 0; r < runs; r++) {
        if (isCancelled()) return null;
        const tk = types[r % types.length];
        const res = simulateCandyRun(teamMons, tk, { rng });
        floors.push(res.floors);
        sumFloor += res.floors;
        sumXl += res.rewards.xl;
        sumBig += res.rewards.big;
        sumRare += res.rewards.rare;
        sumXp += res.rewards.totalXp;

        if ((r + 1) % chunk === 0 || r === runs - 1) {
          onProgress(Math.round(((r + 1) / runs) * 100), `正在模拟糖果工厂第 ${r + 1}/${runs} 场…`);
          await yieldTick();
        }
      }

      floors.sort((a, b) => a - b);
      const n = floors.length;
      const pctAt = (p) => floors[Math.min(n - 1, Math.max(0, Math.floor((n - 1) * p)))];
      const medianFloor = n % 2 === 1 ? floors[(n - 1) >> 1] : (floors[(n >> 1) - 1] + floors[n >> 1]) / 2;
      const bucketDefs = [
        { label: '<40F', test: (f) => f < 40 },
        { label: '40~59F', test: (f) => f >= 40 && f < 60 },
        { label: '60~79F', test: (f) => f >= 60 && f < 80 },
        { label: '80~99F', test: (f) => f >= 80 && f < 100 },
        { label: '100F+', test: (f) => f >= 100 },
      ];
      return {
        runs: n,
        typeKey,
        medianFloor,
        avgFloor: sumFloor / n,
        minFloor: floors[0] || 0,
        maxFloor: floors[n - 1] || 0,
        p25Floor: pctAt(0.25),
        p75Floor: pctAt(0.75),
        avgXl: sumXl / n,
        avgBig: sumBig / n,
        avgRare: sumRare / n,
        avgTotalXp: sumXp / n,
        buckets: bucketDefs.map((b) => {
          const cnt = floors.filter(b.test).length;
          return { label: b.label, count: cnt, pct: cnt / n };
        }),
      };
    }

    function scoreMonForUnderground(mon, themeKey) {
      const themes = themeKey === 'all' ? U.THEMES : [U.THEMES.find((t) => t.key === themeKey) || U.THEMES[0]];
      const ally = createPersistentAlly(mon);
      let totalScore = 0;
      for (const th of themes) {
        // 守卫权重 70%（守卫 2× 面板 + v0.6.35 等阶加成是主要卡点），普通野怪权重 30%
        const evalPool = (ids, rank, mult) => {
          let sum = 0;
          const sample = ids.slice(0, 12);
          for (const id of sample) {
            const foe = createTrainerEnemy(id, 100, rank, mult);
            const aDps = bestSingleDps(ally, foe);
            const eDps = bestSingleDps(foe, ally) * (C.ENEMY_DAMAGE.trainer ?? 0.9);
            const aHtk = aDps > 0 ? Math.max(1, foe.maxHp / aDps) : 999;
            const eHtk = eDps > 0 ? Math.max(1, ally.maxHp / eDps) : 999;
            sum += Math.min(8, eHtk / aHtk);
          }
          return sum / Math.max(1, sample.length);
        };
        const refRk = U.FOE_RANKS ? 3 : 0;
        const guardMult = U.FOE_RANKS ? (U.GUARD_MULT || 2) : 2.2;
        const wildMult = U.FOE_RANKS ? 1.0 : 1.2;
        totalScore += evalPool(th.guard, refRk, guardMult) * 0.7 + evalPool(th.wild, refRk, wildMult) * 0.3;
      }
      return (totalScore / themes.length) * 1000;
    }

    function bestSingleDps(att, def) {
      let best = 0;
      const lvTerm = 2 * att.level / 5 + 2;
      for (let i = 0; i < att.dmg.length; i++) {
        const d = att.dmg[i];
        const eff = engine.typeEff(d.type, def.types);
        if (eff === 0) continue;
        const off = d.isPhys ? att.st.atk : att.st.spa;
        const defv = Math.max(1, d.isPhys ? def.st.def : def.st.spd);
        const val = (lvTerm * d.power * off / defv / 50 + 2) * (d.acc / 100) * d.stab * eff;
        if (val > best) best = val;
      }
      return best * (C.LEVEL_GAP ** (att.level - def.level));
    }

    // 推荐地下通道 3 宠编队（支持按每日限制输出多支不重叠队伍）
    function recommendUndergroundTeams(poolMons, themeKey, options = {}) {
      const startFloor = options.startFloor || 1;
      const numTeams = options.numTeams || 3;
      const evalRuns = options.runs || 8;
      const expanded = expandPool(poolMons, options);
      const scored = expanded
        .filter((m) => m && DEX[m.id])
        .map((m) => ({ mon: m, score: scoreMonForUnderground(m, themeKey) }))
        .sort((a, b) => b.score - a.score);

      const ugConflict = (arr, cand) => {
        const ou = origUidOf(cand);
        const cKey = eventTeamKey(cand);
        for (let i = 0; i < arr.length; i++) {
          const p = arr[i];
          if (ou && origUidOf(p) === ou) return true;
          if (p.uid === cand.uid) return true;
          // 1:1 复刻游戏 a.Game.beingOf：限 1 只 Mega、同形态组(single)限 1 只、禁止双普通/双闪同种，允许同种「闪光 + 普通原体」同队
          if (eventTeamKey(p) === cKey) return true;
          if (apartConflict(p.id, cand.id)) return true;
        }
        return false;
      };

      const usedUids = new Set();
      const teams = [];

      for (let t = 0; t < numTeams; t++) {
        const avail = scored.filter((x) => !usedUids.has(origUidOf(x.mon)));
        if (avail.length < U.TEAM) break;

        // 从高分候选中挑 3 只属性互补的组合（优先避免 3 只同一弱点）
        const picked = [avail[0].mon];
        const cands = avail.slice(1, 24);
        while (picked.length < U.TEAM && cands.length) {
          let bestIdx = -1, bestVal = -Infinity;
          for (let i = 0; i < cands.length; i++) {
            const c = cands[i];
            if (ugConflict(picked, c.mon)) continue;
            const dupType = picked.some((p) => DEX[p.id].types[0] === DEX[c.mon.id].types[0]);
            const v = c.score * (dupType ? 0.92 : 1.0);
            if (v > bestVal) { bestVal = v; bestIdx = i; }
          }
          if (bestIdx < 0) break;
          picked.push(cands.splice(bestIdx, 1)[0].mon);
        }
        if (picked.length < U.TEAM) break;

        // 第 1 队用真实模拟器精修一次换人
        if (t === 0 && avail.length > U.TEAM) {
          let curEv = evaluateUndergroundTeam(picked, themeKey, { startFloor, runs: 5, seed: 6001 });
          const swapPool = avail.slice(0, 16).map((x) => x.mon);
          for (let slot = 0; slot < picked.length; slot++) {
            const base = picked.filter((_, idx) => idx !== slot);
            for (const cand of swapPool) {
              if (ugConflict(base, cand)) continue;
              const next = [...base, cand];
              const ev = evaluateUndergroundTeam(next, themeKey, { startFloor, runs: 5, seed: 6001 });
              if (ev.avgFloor > curEv.avgFloor + 0.5) {
                picked.splice(0, picked.length, ...next);
                curEv = ev;
              }
            }
          }
        }

        const stats = evaluateUndergroundTeam(picked, themeKey, { startFloor, runs: evalRuns, seed: 7001 + t * 31 });
        for (const m of picked) usedUids.add(origUidOf(m));
        teams.push({ mons: picked, stats });
      }
      const rankedUnique = [];
      const seenOrig = new Set();
      for (const item of scored) {
        const ou = origUidOf(item.mon);
        if (ou && seenOrig.has(ou)) continue;
        if (ou) seenOrig.add(ou);
        rankedUnique.push(item);
        if (rankedUnique.length >= 18) break;
      }
      return { teams, ranked: rankedUnique };
    }

    const MEGA_LEGEND_IDS = new Set([71501, 71502, 73801, 73811, 73821, 73831, 73841, 77191]);
    function isMegaLegend(mon) {
      if (!mon) return false;
      return MEGA_LEGEND_IDS.has(mon.id) || !!(DEX[mon.id]?.mega && DEX[mon.id]?.legend);
    }

    // 实测高胜率非神兽可借宠池（故意排除超级巨沼怪 72601 的启发式虚高偏差）
    const UG_BORROW_IDS = [
      74451, 73761, 73061, 72481, 72141, 74751, 74601, 70801, 71811, 72121,
      70062, 70061, 71301, 73731, 72081, 70091, 70031, 72291, 74481, 72821,
      71421, 71271, 55501, 637, 445, 289, 464, 376, 462, 589, 248, 471, 598,
    ];
    // 各主题经 1:1 实测验证的最强借宠优先序（确保超级赫拉克罗斯/超级烈咬陆鲨/达摩狒狒等必入候选）
    const UG_THEME_BONUS_BORS = {
      lush: [55501, 72121, 70062, 637, 589],
      flooded: [72141, 74601, 74451, 70031, 55501],
      galleries: [72481, 73061, 73761, 55501, 464],
      volcanic: [74451, 70801, 74601, 71301, 445],
      frozen: [462, 71811, 72481, 55501, 289],
      industrial: [74451, 72081, 445, 74751, 72141],
      ossuary: [74601, 74451, 70801, 71301, 70091],
      crystal: [72141, 74751, 55501, 71301, 73761],
      hideout: [55501, 74451, 73761, 70801, 74751],
      meteor: [74451, 71301, 55501, 73731, 445],
      dark: [72481, 72291, 73761, 55501, 248],
      ancient: [55501, 70801, 73761, 74451, 70062],
    };

    function isBorrowedMon(m) {
      return !!(m && (m._borrowed || m.lent || m._source === 'lent' || String(m.uid || '').startsWith('bor:')));
    }

    function normalizeMegaLegMode(val) {
      if (val === 'unowned' || val === 'all' || val === 'none') return val;
      return val ? 'all' : 'none';
    }

    function filterMegaLegByMode(mons, mode) {
      const m = normalizeMegaLegMode(mode);
      if (m === 'none') return mons;
      if (m === 'all') return mons.filter((x) => !isMegaLegend(x));
      // 'unowned': 保留候选池/存档中已拥有的 Mega 神兽，仅排除未拥有的
      return mons;
    }

    const UG_CATCHABLE_SHINY_IDS = [646, 64903, 64501, 639, 48701, 384, 494, 146, 145, 647, 721, 243, 245, 64201];
    function ugGemTierOf(sp) {
      if (!sp) return 2;
      if (sp.mega && sp.legend) return 4;
      if (sp.mega) return 2; // 普通 Mega 吃对应基础种/T2 或 T4；这里仅作提示标注
      if (sp.legend || sp.mythical) return 3;
      const bst = Object.values(sp.stats || {}).reduce((a, b) => a + b, 0);
      return bst >= 540 ? 2 : 1;
    }
    function ugGemNoteFor(sp, curRank, saveRaw) {
      const gems = saveRaw?.under?.gems || {};
      const need = (() => { let s = 0; for (let k = (curRank || 0) + 1; k <= (C.RANK_MAX || 5); k++) s += k; return s; })();
      const t = sp.mega && sp.legend ? 4 : (sp.legend || sp.mythical ? 3 : 2);
      const types = [...new Set(sp.types || [])];
      const haveParts = types.map((tp) => `${(DATA.types?.[tp]?.name || tp)}:${gems[tp + ':' + t] || 0}`);
      const haveSum = types.reduce((a, tp) => a + (gems[tp + ':' + t] || 0), 0);
      const tagT = t === 4 ? '至尊' : t === 3 ? '神兽' : 'T2';
      return need > 0 ? `需${need}颗${tagT}宝石（现有 ${haveParts.join('+')} = ${haveSum}）` : '已满阶';
    }

    // 生成「可现场拉满 + 装现成闪石 + 短时间可抓新闪神兽」预演池（严格排除未拥有 Mega 神兽）
    function buildUndergroundUpgradePool(poolMons, saveRaw, options = {}) {
      const megaLegMode = normalizeMegaLegMode(options.excludeMegaLegends ?? 'unowned');
      const allSrc = (poolMons || []).filter((m) => m && DEX[m.id] && !isBorrowedMon(m));
      const megaStones = DATA.megaGems || [];
      const unusedShinyStoneByBase = new Map();
      const sMap = saveRaw?.mega?.s || {};
      for (const g of megaStones) {
        const arr = sMap[g.key];
        if (Array.isArray(arr) && arr[0] >= 1 && arr[1] === 0 && g.base && g.mega && DEX[g.mega]) {
          unusedShinyStoneByBase.set(g.base, g);
        }
      }

      const bossByFoe = new Map();
      for (const b of DATA.bosses || []) {
        if (b?.foeId != null && !bossByFoe.has(b.foeId)) bossByFoe.set(b.foeId, b);
      }

      const makeIdeal = (id, shiny, uidOverride, meta = {}) => {
        const sp = DEX[id];
        if (!sp) return null;
        const main = sp.stats.spa > sp.stats.atk ? 'spa' : 'atk';
        const dump = [383, 74601, 487, 48701, 384, 73821].includes(id) ? 'spe' : (main === 'spa' ? 'atk' : 'spa');
        const m = {
          uid: uidOverride || `up:${id}:${shiny ? 1 : 0}`,
          _origUid: uidOverride || undefined,
          id,
          level: 100,
          rank: C.RANK_MAX || 5,
          shiny: !!shiny && !sp.noShiny,
          taste: { h: dump, up: { [main]: 25 }, sw: {}, n: 25 },
          _source: meta._source || 'upgrade',
          _upgradeKind: meta.kind,
          _upgradeTag: meta.tag,
          _gemNote: meta.gemNote,
        };
        const stMoves = engine.learnOf(m).filter(([lv, k]) => lv <= 100 && ST.moves?.[k] && engine.movePower(k) === 0).map(([, k]) => k);
        if (stMoves.length) m.ban = [...new Set(stMoves)];
        return m;
      };

      const out = [];
      const seenKey = new Set();
      const pushMon = (m) => {
        if (!m || !DEX[m.id]) return;
        if (megaLegMode === 'all' && isMegaLegend(m)) return;
        const k = `${m.id}:${m.shiny ? 1 : 0}`;
        if (seenKey.has(k)) return;
        seenKey.add(k);
        out.push(m);
      };

      // A. 现有 R5（若为异色基础种且背包有闲置闪超级石，直接升级预览为 Mega 形态）
      const r5List = allSrc.filter((m) => (m.rank || 0) >= (C.RANK_MAX || 5));
      for (const m of r5List) {
        if (m.shiny && unusedShinyStoneByBase.has(m.id)) {
          const g = unusedShinyStoneByBase.get(m.id);
          const up = makeIdeal(g.mega, true, m.uid, {
            kind: 'stone',
            tag: '装现成闪石',
            gemNote: `背包已有 ${g.key} 闪石（0 成本立刻进化）`,
            _source: m._source || 'pc',
          });
          if (up && !(megaLegMode === 'all' && isMegaLegend(up))) {
            pushMon(up);
            continue;
          }
        }
        if (!(megaLegMode === 'all' && isMegaLegend(m))) pushMon(m);
      }

      // B. 现有 < R5 强力胚子（全部神兽 + 全部 Mega + 闪光 BST>=540）
      const bestSub = new Map();
      for (const m of allSrc) {
        if ((m.rank || 0) >= (C.RANK_MAX || 5)) continue;
        const sp = DEX[m.id];
        if (!sp) continue;
        const bst = Object.values(sp.stats || {}).reduce((a, b) => a + b, 0);
        const keep = sp.legend || sp.mythical || sp.mega || (m.shiny && bst >= 540);
        if (!keep) continue;
        const k = `${m.id}:${m.shiny ? 1 : 0}`;
        const prev = bestSub.get(k);
        if (!prev || (m.rank || 0) > (prev.rank || 0) || (m.level || 0) > (prev.level || 0)) bestSub.set(k, m);
      }
      for (const m of bestSub.values()) {
        if (megaLegMode === 'all' && isMegaLegend(m)) continue;
        const sp = DEX[m.id];
        const up = makeIdeal(m.id, m.shiny, m.uid, {
          kind: 'train',
          tag: `已有R${m.rank || 0}→R5`,
          gemNote: ugGemNoteFor(sp, m.rank || 0, saveRaw),
          _source: m._source || 'pc',
        });
        pushMon(up);
      }

      // C. 短时间可抓的未闪神兽（严格排除 Mega 神兽）
      const ownedShinyIds = new Set(allSrc.filter((m) => m.shiny).map((m) => m.id));
      // 盖诺赛克特与火焰卡带共用同一只物理闪胚 uid
      const geneUid = 'up:649:1';
      for (const id of UG_CATCHABLE_SHINY_IDS) {
        const sp = DEX[id];
        if (!sp || isMegaLegend({ id })) continue;
        if (ownedShinyIds.has(id)) continue;
        const baseId = id === 64903 ? 649 : id;
        const boss = bossByFoe.get(id) || bossByFoe.get(baseId);
        const stage = (boss && saveRaw && engine.bossChromaStage) ? engine.bossChromaStage(boss, saveRaw) : 0;
        const zoneName = boss?.zoneName || (DATA.regions?.find((r) => r.key === sp.region)?.name || '');
        const tag = stage === 2 ? '已过闪直接抓!' : (zoneName ? `去抓闪(${zoneName})` : '去抓闪');
        const up = makeIdeal(id, true, id === 64903 ? geneUid : `up:${id}:1`, {
          kind: 'catch',
          tag,
          gemNote: ugGemNoteFor(sp, 0, saveRaw),
        });
        pushMon(up);
      }

      return out;
    }

    function buildUndergroundBorrowPool() {
      const out = [];
      for (const id of UG_BORROW_IDS) {
        const sp = DEX[id];
        if (!sp || sp.legend || sp.mythical || isMegaLegend({ id })) continue;
        const main = sp.stats.spa >= sp.stats.atk ? 'spa' : 'atk';
        const dump = main === 'spa' ? 'atk' : 'spa';
        out.push({
          uid: 'bor:' + id,
          _borrowed: true,
          _source: 'borrow',
          id,
          level: 100,
          rank: C.RANK_MAX,
          shiny: !sp.noShiny,
          taste: { h: dump, up: { [main]: 25 }, sw: {}, n: 25 },
        });
      }
      return out;
    }

    function isLegalUgTeam(team) {
      if (!Array.isArray(team) || team.length !== U.TEAM) return false;
      let borCnt = 0;
      let megaCnt = 0;
      const uids = new Set();
      const origs = new Set();
      const evKeys = new Set();
      for (let i = 0; i < team.length; i++) {
        const m = team[i];
        if (!m || !DEX[m.id]) return false;
        if (isBorrowedMon(m)) borCnt++;
        if (DEX[m.id].mega) megaCnt++;
        if (uids.has(m.uid)) return false;
        uids.add(m.uid);
        const ou = origUidOf(m);
        if (ou) {
          if (origs.has(ou)) return false;
          origs.add(ou);
        }
        const ek = eventTeamKey(m);
        if (evKeys.has(ek)) return false;
        evKeys.add(ek);
        for (let j = i + 1; j < team.length; j++) {
          if (apartConflict(m.id, team[j].id)) return false;
        }
      }
      return borCnt <= 1 && megaCnt <= 1;
    }

    function ugEvalTeamStats(teamMons, themeKey, startFloor, runs, seedBase) {
      const n = Math.max(1, runs || 8);
      const floors = [];
      let sumFloor = 0, sumGuards = 0, guardLoss = 0;
      for (let r = 0; r < n; r++) {
        const res = simulateUndergroundRun(teamMons, themeKey, { startFloor, rng: lcgRng(seedBase + r * 7919) });
        floors.push(res.floors);
        sumFloor += res.floors;
        sumGuards += res.guards;
        if (res.lostOnGuard) guardLoss++;
      }
      floors.sort((a, b) => a - b);
      const avgFloor = sumFloor / n;
      const pct = (p) => floors[Math.min(n - 1, Math.max(0, Math.floor(n * p)))];
      const loot = calcUndergroundLoot(startFloor, avgFloor);
      return {
        startFloor,
        avgFloor,
        minFloor: floors[0] || 0,
        maxFloor: floors[n - 1] || 0,
        p50Floor: pct(0.5),
        p90Floor: pct(0.9),
        p95Floor: pct(0.95),
        ge400Rate: floors.filter((x) => x >= 400).length / n,
        avgGuards: sumGuards / n,
        guardLossRate: guardLoss / n,
        estShards: Math.round(loot.shards),
        estMoney: loot.money,
        loot,
      };
    }

    const ugRecordCache = new Map();

    // 扫描各主题寻找单队冲高纪录天花板（纯 3 自备 + 可选 2 自备 1 借宠）
    async function findUndergroundRecordTeamAsync(poolMons, options = {}) {
      const yieldTick = () => new Promise((r) => setTimeout(r, 0));
      const startFloor = options.startFloor || 150;
      const allowBorrow = options.allowBorrow !== false;
      const megaLegMode = normalizeMegaLegMode(options.excludeMegaLegends);
      const precision = options.precision || 'std';
      const onProgress = options.onProgress || (() => {});
      const isCancelled = options.isCancelled || (() => false);
      const allThemes = U.THEMES || [];
      const themeByKey = Object.fromEntries(allThemes.map((th) => [th.key, th]));
      const targetKeys = Array.isArray(options.allowedThemes) && options.allowedThemes.length
        ? options.allowedThemes.filter((k) => themeByKey[k])
        : allThemes.map((th) => th.key);

      const seenOrig = new Set();
      const ownMons = [];
      for (const m of poolMons || []) {
        if (!m || !DEX[m.id]) continue;
        if (megaLegMode === 'all' && isMegaLegend(m)) continue;
        if (isBorrowedMon(m)) continue;
        const ou = origUidOf(m);
        if (ou && seenOrig.has(ou)) continue;
        if (ou) seenOrig.add(ou);
        ownMons.push(m);
      }
      if (ownMons.length < (allowBorrow ? 2 : 3)) return null;

      const cacheKey = [
        startFloor,
        allowBorrow ? 1 : 0,
        megaLegMode,
        options.borrowSource || 'ideal',
        precision,
        targetKeys.join(','),
        ownMons.length,
        ownMons.slice(0, 25).map((m) => `${m.uid}:${m.id}:${m.rank || 0}:${m.level || 0}:${m.shiny ? 1 : 0}`).join(','),
      ].join('|');
      if (ugRecordCache.has(cacheKey)) {
        const cached = ugRecordCache.get(cacheKey);
        return { ...cached, mons: cached.mons.slice(), top3Themes: cached.top3Themes.slice() };
      }

      const borPool = allowBorrow
        ? (options.borrowSource === 'real' ? (Array.isArray(options.realBorrows) ? options.realBorrows : []) : buildUndergroundBorrowPool())
        : [];
      const screenRuns = precision === 'high' ? 6 : precision === 'fast' ? 2 : 3;
      const finalRuns = precision === 'high' ? 32 : precision === 'fast' ? 10 : 16;

      const allFinalists = [];
      for (let ti = 0; ti < targetKeys.length; ti++) {
        if (isCancelled()) return null;
        const tk = targetKeys[ti];
        const thObj = themeByKey[tk];
        onProgress(
          Math.round(5 + (ti / Math.max(1, targetKeys.length)) * 20),
          `正在扫描冲高天花板（${thObj?.name || tk}）…`
        );
        await yieldTick();

        const ownSc = new Map(ownMons.map((m) => [m, scoreMonForUnderground(m, tk)]));
        const sortedOwn = [...ownMons].sort((a, b) => ownSc.get(b) - ownSc.get(a));
        const topPool = sortedOwn.slice(0, 12);
        // 补入高种族神兽/特化手（如凤王★、席多蓝恩★、莱希拉姆★、焰白★、帝牙★、捷克★），防止启发式漏掉强互补 3 人组
        for (const m of sortedOwn.slice(12, 24)) {
          if (topPool.length >= 14) break;
          if (DEX[m.id]?.legend && m.shiny) topPool.push(m);
        }

        const pureCands = [];
        for (let i = 0; i < topPool.length; i++) {
          for (let j = i + 1; j < topPool.length; j++) {
            for (let k = j + 1; k < topPool.length; k++) {
              const t = [topPool[i], topPool[j], topPool[k]];
              if (!isLegalUgTeam(t)) continue;
              const h = ownSc.get(t[0]) + ownSc.get(t[1]) + ownSc.get(t[2]);
              pureCands.push({ mons: t, h, tk });
            }
          }
        }
        pureCands.sort((a, b) => b.h - a.h);

        // 选取兼具最高分与多样性的纯自备候选（确保第 1~6 名及含非同系第 3 宠组合如 席+莱+凤 都能进入初筛）
        const picked = [];
        const sigs = new Set();
        const pushCand = (c) => {
          const sig = c.mons.map((m) => m.uid).sort().join('|');
          if (sigs.has(sig)) return false;
          sigs.add(sig);
          picked.push(c);
          return true;
        };
        for (const c of pureCands.slice(0, 4)) pushCand(c);
        // 额外补充含“非前 2 主核”的互补强组（覆盖如 席多蓝恩★+莱希拉姆★+凤王★）
        for (const c of pureCands) {
          if (picked.length >= 9) break;
          const uniqTypes = new Set(c.mons.flatMap((m) => DEX[m.id]?.types || []));
          if (uniqTypes.size >= 4 && c.mons.every((m) => (ownSc.get(m) || 0) >= (ownSc.get(topPool[0]) || 1) * 0.72)) {
            pushCand(c);
          }
        }
        for (const c of pureCands) {
          if (picked.length >= 10) break;
          pushCand(c);
        }

        if (allowBorrow && borPool.length) {
          const borSc = new Map(borPool.map((b) => [b, scoreMonForUnderground(b, tk)]));
          const bonusIds = UG_THEME_BONUS_BORS[tk] || [];
          const thBors = [
            ...bonusIds.map((id) => borPool.find((b) => b.id === id)).filter(Boolean),
            ...[...borPool].sort((a, b) => borSc.get(b) - borSc.get(a)).slice(0, 3),
          ];
          const uniqBors = [...new Map(thBors.map((b) => [b.id, b])).values()].slice(0, 5);
          const borCands = [];
          for (let i = 0; i < Math.min(8, topPool.length); i++) {
            for (let j = i + 1; j < Math.min(8, topPool.length); j++) {
              for (const b of uniqBors) {
                const t = [topPool[i], topPool[j], b];
                if (!isLegalUgTeam(t)) continue;
                const bIdx = bonusIds.indexOf(b.id);
                const h = ownSc.get(t[0]) + ownSc.get(t[1]) + borSc.get(b) + (bIdx >= 0 ? (5 - bIdx) * 180 : 0);
                borCands.push({ mons: t, h, tk });
              }
            }
          }
          borCands.sort((a, b) => b.h - a.h);
          for (const c of borCands) {
            if (picked.length >= 14) break;
            pushCand(c);
          }
        }

        // 初筛：优先挑出同主题 Top 1（精简候选以兼顾浏览器 20s 内完成）
        const screened = [];
        const thMaxScreen = precision === 'high' ? 10 : precision === 'fast' ? 5 : 6;
        const toScreen = [
          ...picked.slice(0, Math.min(6, thMaxScreen)),
          ...picked.filter((c) => c.mons.some(isBorrowedMon)).slice(0, 2),
        ];
        // 若仍有配额补足互补候选（包含 席+莱+凤）
        const scSet = new Set(toScreen);
        for (const c of picked) {
          if (toScreen.length >= thMaxScreen) break;
          if (!scSet.has(c)) { toScreen.push(c); scSet.add(c); }
        }
        // 特殊保证：若存在同时包含 3 只不同高分单体的纯自备火/钢/飞/冰组合，优先纳入
        const fireFly = pureCands.find((c) => c.mons.some((m) => DEX[m.id]?.types?.includes('steel')) && c.mons.some((m) => DEX[m.id]?.types?.includes('flying')) && c.mons.some((m) => DEX[m.id]?.types?.includes('fire')) && c.mons.every((m) => DEX[m.id]?.types?.includes('fire')));
        if (fireFly && !toScreen.some((c) => c.mons.map((m) => m.uid).sort().join('|') === fireFly.mons.map((m) => m.uid).sort().join('|'))) {
          toScreen[toScreen.length - 1] = fireFly;
        }
        for (const c of toScreen) {
          const st = ugEvalTeamStats(c.mons, tk, startFloor, screenRuns, 17001 + ti * 31);
          screened.push({ ...c, avg1: st.avgFloor });
        }
        screened.sort((a, b) => b.avg1 - a.avg1);
        for (const c of screened.slice(0, 2)) allFinalists.push(c);
      }

      if (!allFinalists.length) return null;
      allFinalists.sort((a, b) => b.avg1 - a.avg1);
      const topN = allFinalists.slice(0, precision === 'high' ? 6 : precision === 'fast' ? 3 : 4);
      const verified = [];
      for (let i = 0; i < topN.length; i++) {
        if (isCancelled()) return null;
        const f = topN[i];
        const stats = ugEvalTeamStats(f.mons, f.tk, startFloor, finalRuns, 81001 + i * 17);
        verified.push({ ...f, stats });
      }
      verified.sort((a, b) => b.stats.avgFloor - a.stats.avgFloor || b.stats.p95Floor - a.stats.p95Floor);
      const win = verified[0];
      const thObj = themeByKey[win.tk] || allThemes[0];

      // 汇总各主题最高分前 3
      const seenTh = new Set();
      const top3Themes = [];
      for (const v of verified) {
        if (seenTh.has(v.tk)) continue;
        seenTh.add(v.tk);
        top3Themes.push({
          themeKey: v.tk,
          themeName: themeByKey[v.tk]?.name || v.tk,
          avgFloor: v.stats.avgFloor,
          maxFloor: v.stats.maxFloor,
          mons: v.mons,
        });
        if (top3Themes.length >= 3) break;
      }

      const resultObj = {
        themeKey: win.tk,
        themeName: thObj.name,
        themeTypes: thObj.types || [],
        mons: win.mons,
        stats: win.stats,
        p90Floor: win.stats.p90Floor,
        p95Floor: win.stats.p95Floor,
        maxFloor: win.stats.maxFloor,
        ge400Rate: win.stats.ge400Rate,
        top3Themes,
      };
      if (ugRecordCache.size >= 8) {
        ugRecordCache.delete(ugRecordCache.keys().next().value);
      }
      ugRecordCache.set(cacheKey, resultObj);
      return resultObj;
    }

    // 多主题不重叠联合求解（多起点随机贪心 + 1-swap / 2-swap 局部搜索，< 5ms）
    function solveUgDisjoint(slotThemes, pools, restarts = 250) {
      let bestScore = -1;
      let bestAssign = null;
      const n = slotThemes.length;
      if (!n) return { score: 0, assign: [] };

      for (let r = 0; r < restarts; r++) {
        const order = Array.from({ length: n }, (_, i) => i);
        if (r > 0) order.sort(() => Math.random() - 0.5);
        const used = new Set();
        const assign = new Array(n).fill(null);
        let ok = true;
        for (let oi = 0; oi < n; oi++) {
          const si = order[oi];
          const pool = pools[slotThemes[si]] || [];
          const feas = [];
          for (let pi = 0; pi < pool.length; pi++) {
            const c = pool[pi];
            let conflict = false;
            for (let u = 0; u < c.ownUids.length; u++) {
              if (used.has(c.ownUids[u])) { conflict = true; break; }
            }
            if (!conflict) {
              feas.push(c);
              if (feas.length >= (r === 0 ? 1 : 4)) break;
            }
          }
          if (!feas.length) { ok = false; break; }
          const pick = feas[r === 0 ? 0 : Math.floor(Math.random() * feas.length)];
          assign[si] = pick;
          for (let u = 0; u < pick.ownUids.length; u++) used.add(pick.ownUids[u]);
        }
        if (!ok) continue;

        let improved = true;
        let guard = 0;
        while (improved && guard++ < 25) {
          improved = false;
          for (let i = 0; i < n; i++) {
            const cur = assign[i];
            for (let u = 0; u < cur.ownUids.length; u++) used.delete(cur.ownUids[u]);
            const pool = pools[slotThemes[i]] || [];
            for (let pi = 0; pi < pool.length; pi++) {
              const c = pool[pi];
              if (c.avg <= cur.avg + 1e-6) break;
              let conflict = false;
              for (let u = 0; u < c.ownUids.length; u++) {
                if (used.has(c.ownUids[u])) { conflict = true; break; }
              }
              if (!conflict) { assign[i] = c; improved = true; break; }
            }
            for (let u = 0; u < assign[i].ownUids.length; u++) used.add(assign[i].ownUids[u]);
          }
          for (let i = 0; i < n; i++) {
            for (let j = i + 1; j < n; j++) {
              const ci = assign[i];
              const cj = assign[j];
              const curVal = ci.avg + cj.avg;
              for (let u = 0; u < ci.ownUids.length; u++) used.delete(ci.ownUids[u]);
              for (let u = 0; u < cj.ownUids.length; u++) used.delete(cj.ownUids[u]);
              let bp = null;
              let bv = curVal + 1e-6;
              const piList = pools[slotThemes[i]] || [];
              const pjList = pools[slotThemes[j]] || [];
              const capI = Math.min(24, piList.length);
              const capJ = Math.min(24, pjList.length);
              for (let a = 0; a < capI; a++) {
                const ca = piList[a];
                if (ca.ownUids.some((u) => used.has(u))) continue;
                for (let b = 0; b < capJ; b++) {
                  const cb = pjList[b];
                  if (cb.ownUids.some((u) => used.has(u) || ca.ownUids.includes(u))) continue;
                  if (ca.avg + cb.avg > bv) { bv = ca.avg + cb.avg; bp = [ca, cb]; }
                }
              }
              if (bp) { assign[i] = bp[0]; assign[j] = bp[1]; improved = true; }
              for (let u = 0; u < assign[i].ownUids.length; u++) used.add(assign[i].ownUids[u]);
              for (let u = 0; u < assign[j].ownUids.length; u++) used.add(assign[j].ownUids[u]);
            }
          }
        }
        const sc = assign.reduce((s, c) => s + c.avg, 0);
        if (sc > bestScore) { bestScore = sc; bestAssign = assign.slice(); }
      }
      return { score: bestScore, assign: bestAssign };
    }

    // 每日 8~18 队全局最优规划（支持：好友借宠、冲高队锁定、排除 8 只 Mega 神兽、自动/手动停靠 3 图、实时动态派队）
    async function recommendUndergroundDailyPlanAsync(poolMons, themeKey, options = {}) {
      const yieldTick = () => new Promise((r) => setTimeout(r, 0));
      const numTeams = Math.max(1, Math.min(18, options.numTeams || 10));
      const startMode = options.startMode || 'auto-fast'; // 'auto-fast' | 'auto-max' | 固定层数
      const maxStartFloor = options.maxStartFloor || 150;
      const isMultiTerrain = themeKey === 'all';
      const evalRuns = options.runs || 6;
      const activeThemes = Array.isArray(options.activeThemes) ? options.activeThemes : [];
      const openWaitingThemes = Array.isArray(options.openWaitingThemes) ? options.openWaitingThemes : activeThemes;
      const onProgress = options.onProgress || (() => {});
      const isCancelled = options.isCancelled || (() => false);

      const allowBorrow = !!options.allowBorrow;
      const borrowSource = options.borrowSource || 'ideal'; // 'ideal' | 'real'
      const realBorrows = Array.isArray(options.realBorrows) ? options.realBorrows : [];
      const excludeMegaLegends = normalizeMegaLegMode(options.excludeMegaLegends);
      const includeUpgrades = !!options.includeUpgrades;
      const reserveRecordTeam = !!options.reserveRecordTeam;
      const parkMode = options.parkMode || 'none'; // 'auto-2' | 'auto' | 'auto-1' | 'auto-3' | 'custom' | 'none'
      const customParked = Array.isArray(options.parkedThemes) ? options.parkedThemes : [];
      const planMode = options.planMode || 'global'; // 'global' | 'dynamic'
      const precision = options.precision || 'std'; // 'fast' | 'std' | 'high'
      const remainingRuns = options.remainingRuns != null ? Number(options.remainingRuns) : 10;
      const recordAlreadyUsed = !!options.recordAlreadyUsed;

      const useUpgraded = allowBorrow || excludeMegaLegends !== 'none' || includeUpgrades || reserveRecordTeam || parkMode !== 'none' || planMode === 'dynamic';
      if (useUpgraded) {
        return await recommendUndergroundUpgradedAsync(poolMons, themeKey, {
          numTeams,
          startMode,
          maxStartFloor,
          isMultiTerrain,
          activeThemes,
          openWaitingThemes,
          allowBorrow,
          borrowSource,
          realBorrows,
          excludeMegaLegends,
          includeUpgrades,
          reserveRecordTeam,
          parkMode,
          customParked,
          planMode,
          precision,
          remainingRuns,
          recordAlreadyUsed,
          allowMegaSwap: options.allowMegaSwap,
          saveRaw: options.saveRaw,
          onProgress,
          isCancelled,
        });
      }

      const allThemes = U.THEMES || [];
      const themeByKey = Object.fromEntries(allThemes.map((th) => [th.key, th]));

      onProgress(5, isMultiTerrain ? `正在构建全盒子 × ${allThemes.length} 大地形守卫战力矩阵…` : '正在评估盒子里所有精灵的地下通道守卫战力…');
      await yieldTick();
      if (isCancelled()) return null;

      const rawValidMons = poolMons.filter((m) => m && DEX[m.id]);
      const isTemplatePool = rawValidMons.length > 0 && rawValidMons.every((m) => m._source === 'tpl');
      const validMons = expandPool(rawValidMons, options).filter((m) => m && DEX[m.id]);
      const targetThemes = isMultiTerrain ? allThemes : [themeByKey[themeKey] || allThemes[0]];

      // 预构建各目标地形的 2× 守卫模板与野怪样本（采用 v0.6.35 高阶守卫基准，用于 3 宠 autoSwitch 守卫覆盖矩阵）
      const refRk = U.FOE_RANKS ? 3 : 0;
      const refGuardMult = U.FOE_RANKS ? (U.GUARD_MULT || 2) : 2.2;
      const refWildMult = U.FOE_RANKS ? 1.0 : 1.2;
      const themeFoes = {};
      for (const th of targetThemes) {
        themeFoes[th.key] = {
          guards: (th.guard || []).map((id) => createTrainerEnemy(id, 100, refRk, refGuardMult)),
          wilds: (th.wild || []).slice(0, 10).map((id) => createTrainerEnemy(id, 100, refRk, refWildMult)),
        };
      }
      const enemyDmgMult = C.ENEMY_DAMAGE.trainer ?? 0.9;

      // 预计算每只精灵在目标地形的「单守卫对位比向量」与综合分（支持 3 宠 autoSwitch 互补覆盖寻优）
      const entries = validMons.map((m) => {
        const ally = createPersistentAlly(m);
        const byTheme = {};
        const guardRatios = {};
        let sum = 0, bestKey = targetThemes[0]?.key || 'flooded', bestVal = -Infinity;
        for (let tIdx = 0; tIdx < targetThemes.length; tIdx++) {
          const tk = targetThemes[tIdx].key;
          const { guards, wilds } = themeFoes[tk];
          const gArr = new Float32Array(guards.length);
          let gSum = 0;
          for (let g = 0; g < guards.length; g++) {
            const foe = guards[g];
            const aDps = bestSingleDps(ally, foe);
            const eDps = bestSingleDps(foe, ally) * enemyDmgMult;
            const aHtk = aDps > 0 ? Math.max(1, foe.maxHp / aDps) : 999;
            const eHtk = eDps > 0 ? Math.max(1, ally.maxHp / eDps) : 999;
            const r = Math.min(12, eHtk / aHtk);
            gArr[g] = r;
            gSum += r;
          }
          let wSum = 0;
          for (let w = 0; w < wilds.length; w++) {
            const foe = wilds[w];
            const aDps = bestSingleDps(ally, foe);
            const eDps = bestSingleDps(foe, ally) * enemyDmgMult;
            const aHtk = aDps > 0 ? Math.max(1, foe.maxHp / aDps) : 999;
            const eHtk = eDps > 0 ? Math.max(1, ally.maxHp / eDps) : 999;
            wSum += Math.min(10, eHtk / aHtk);
          }
          const sc = ((gSum / Math.max(1, guards.length)) * 0.72 + (wSum / Math.max(1, wilds.length)) * 0.28) * 1000;
          byTheme[tk] = sc;
          guardRatios[tk] = gArr;
          sum += sc;
          if (sc > bestVal) { bestVal = sc; bestKey = tk; }
        }
        return { mon: m, score: sum / Math.max(1, targetThemes.length), byTheme, guardRatios, sum, avg: sum / Math.max(1, targetThemes.length), bestTheme: bestKey };
      });

      const allowedStarts = (U.START_FLOORS || [1, 25, 50, 75, 100, 150])
        .filter((sf) => sf <= maxStartFloor)
        .sort((a, b) => b - a); // 从高往低排：[150, 100, 75, 50, 25, 1]

      const pickBestStart = (teamMons, tk, seedBase, fastRuns) => {
        if (startMode !== 'auto-fast' && startMode !== 'auto-max' && startMode !== 'auto') {
          const sf = Number(startMode) || 1;
          return evaluateUndergroundTeam(teamMons, tk, { startFloor: sf, runs: fastRuns, seed: seedBase });
        }
        const isFast = startMode !== 'auto-max';
        const scoreEv = (ev) => {
          const l = ev.loot;
          if (!isFast) return l.lootScore;
          // 高效模式：重至尊/传说/稀有晶洞与起始层倍率，结合挂机耗时折算效率，并避免高起始层刚出门就暴毙（<12层）
          const rawVal = (l.g4 || 0) * 45 + l.g3 * 30 + l.g2 * 4.5 + l.g1 * 0.8 + l.g0 * 0.15 + l.shards * 0.08 + l.starf * 0.35 + l.plate * 0.5;
          const timeFactor = Math.pow(Math.max(20, l.estMin) / 30, 0.35);
          const suicidePenalty = l.cleared < 12 ? (12 - l.cleared) * 1.8 : 0;
          return rawVal / timeFactor - suicidePenalty;
        };
        let best = null, bestSc = -Infinity;
        for (let i = 0; i < allowedStarts.length; i++) {
          const sf = allowedStarts[i];
          const ev = evaluateUndergroundTeam(teamMons, tk, { startFloor: sf, runs: fastRuns, seed: seedBase });
          const sc = scoreEv(ev);
          if (sc > bestSc) { bestSc = sc; best = ev; }
          if (isFast && sf >= 150 && ev.avgFloor >= 220) break;
          if (isFast && sf >= 100 && ev.avgFloor >= 185 && allowedStarts[i + 1] <= 50) break;
        }
        return best;
      };

      // 生成每日远征地形排班表（适配 v0.6.35 全部 12 地形，优先排存档当前已刷出的坑位，再按难度友好顺序轮换）
      const schedule = [];
      if (!isMultiTerrain) {
        const activeSet = new Set(activeThemes);
        for (let t = 0; t < numTeams; t++) {
          schedule.push({ themeKey, wave: 1, isActiveBay: t === 0 && activeSet.has(themeKey) });
        }
      } else {
        const preferredOrder = [
          'flooded', 'galleries', 'lush', 'frozen', 'industrial', 'crystal',
          'volcanic', 'hideout', 'ossuary', 'dark', 'ancient', 'meteor',
        ];
        const basePriority = [
          ...preferredOrder.filter((k) => themeByKey[k]),
          ...allThemes.map((th) => th.key).filter((k) => !preferredOrder.includes(k)),
        ];
        const activeValid = [...new Set(activeThemes.filter((k) => themeByKey[k]))];
        const wave1Order = [...activeValid, ...basePriority.filter((k) => !activeValid.includes(k))];
        const wave2Order = [...basePriority];
        const activeSet = new Set(activeValid);
        for (let t = 0; t < numTeams; t++) {
          const waveIdx = Math.floor(t / wave1Order.length);
          const list = waveIdx === 0 ? wave1Order : wave2Order;
          const tk = list[t % list.length];
          schedule.push({ themeKey: tk, wave: waveIdx + 1, isActiveBay: waveIdx === 0 && activeSet.has(tk) });
        }
      }

      // 游戏规则（1:1 复刻 EventTeam + a.Game.beingOf）：
      // - 跨队：仅同一只物理个体(uid)不可同日出征两次（同日不同队可用不同形态/不同个体）
      // - 单支 3 宠小队内：按 beingOf 去重（允许同种「闪光 + 普通原体」同队！禁止双普通/双闪同种、同形态组 single 重复、双 Mega 及 TEAM_APART）
      const usedUids = new Set();
      const sameTeamConflict = (teamArr, candMon) => {
        const cOrig = origUidOf(candMon);
        const cKey = eventTeamKey(candMon);
        for (let i = 0; i < teamArr.length; i++) {
          const p = teamArr[i];
          if (cOrig && origUidOf(p) === cOrig) return true;
          if (p.uid === candMon.uid) return true;
          if (eventTeamKey(p) === cKey) return true;
          if (apartConflict(p.id, candMon.id)) return true;
        }
        return false;
      };

      const teams = [];
      for (let t = 0; t < schedule.length; t++) {
        if (isCancelled()) return null;
        const slot = schedule[t];
        const tk = slot.themeKey;
        const thObj = themeByKey[tk] || allThemes[0];
        const avail = entries.filter((e) => !usedUids.has(origUidOf(e.mon)));
        if (avail.length < U.TEAM) break;

        onProgress(
          10 + Math.round(((t + 1) / schedule.length) * 85),
          isMultiTerrain
            ? `正在规划第 ${t + 1}/${schedule.length} 队（第${slot.wave}轮 · ${thObj.name}地形）…`
            : `正在规划第 ${t + 1}/${schedule.length} 支远征队…`
        );
        await yieldTick();
        if (isCancelled()) return null;

        const nGuards = themeFoes[tk].guards.length;
        const specWeight = !isMultiTerrain ? 0 : (slot.wave === 1 ? 0.16 : 0.30);
        const ranked = avail.map((e) => {
          const sc = e.byTheme[tk] ?? e.score;
          const othersAvg = isMultiTerrain && targetThemes.length > 1
            ? (e.sum - sc) / (targetThemes.length - 1)
            : sc;
          const rankScore = sc + (sc - othersAvg) * specWeight;
          return { entry: e, mon: e.mon, sc, rankScore };
        }).sort((a, b) => b.rankScore - a.rankScore);

        // 构造「守卫覆盖 + 综合战力」均衡候选池（确保像骑拉帝纳@水晶、巨金怪@坑道、拉普拉斯@火山这类互补强手必进池）
        const candMap = new Map();
        const addCand = (x) => { if (!candMap.has(x.mon.uid)) candMap.set(x.mon.uid, x); };
        for (let i = 0; i < Math.min(14, ranked.length); i++) addCand(ranked[i]);
        for (let g = 0; g < nGuards; g++) {
          const byG = [...ranked].sort((a, b) => (b.entry.guardRatios[tk][g] - a.entry.guardRatios[tk][g]) || (b.sc - a.sc));
          for (let i = 0; i < Math.min(2, byG.length); i++) addCand(byG[i]);
        }
        const candList = [...candMap.values()];

        // 3 宠 autoSwitch 守卫覆盖评分（每个守卫取队内最优对位 + 次优备份，完美契合地下通道自动换宠）
        const covScore = (arr, backupW = 0.28) => {
          let sum = 0;
          for (let g = 0; g < nGuards; g++) {
            let t1 = 0, t2 = 0;
            for (let i = 0; i < arr.length; i++) {
              const r = arr[i].entry.guardRatios[tk][g];
              if (r >= t1) { t2 = t1; t1 = r; }
              else if (r > t2) { t2 = r; }
            }
            sum += Math.sqrt(t1) + backupW * Math.sqrt(t2);
          }
          const baseAvg = arr.reduce((a, x) => a + x.rankScore, 0) / (arr.length * 1000);
          return sum + baseAvg * 0.45;
        };
        const minCovScore = (arr) => {
          let worst = Infinity;
          for (let g = 0; g < nGuards; g++) {
            let best = 0;
            for (let i = 0; i < arr.length; i++) best = Math.max(best, arr[i].entry.guardRatios[tk][g]);
            if (best < worst) worst = best;
          }
          return worst * 4.5 + covScore(arr, 0.22);
        };
        const greedySeed = (evalFn) => {
          const chosen = [];
          while (chosen.length < U.TEAM) {
            let bestItem = null, bestV = -Infinity;
            for (const c of candList) {
              if (sameTeamConflict(chosen.map((x) => x.mon), c.mon)) continue;
              const v = evalFn([...chosen, c]);
              if (v > bestV) { bestV = v; bestItem = c; }
            }
            if (!bestItem) break;
            chosen.push(bestItem);
          }
          return chosen.map((x) => x.mon);
        };

        const seedTeams = [];
        const seenSig = new Set();
        const pushSeed = (arr) => {
          if (arr.length < U.TEAM) return;
          const sig = arr.map((m) => m.uid).sort().join('|');
          if (!seenSig.has(sig)) { seenSig.add(sig); seedTeams.push(arr); }
        };
        pushSeed(greedySeed((a) => covScore(a, 0.28)));
        pushSeed(greedySeed((a) => minCovScore(a)));
        pushSeed(greedySeed((a) => a.reduce((acc, x) => acc + x.rankScore, 0)));
        if (!seedTeams.length) break;

        // 对 3 套覆盖/瓶颈/战力种子跑快速真实模拟，并保留全部已测候选以便中精度复验（消除 4 场小样本随机抖动）
        const seedBase = 7100 + t * 53;
        const fastRuns = Math.min(4, evalRuns);
        const candEvalMap = new Map();
        const recordCand = (teamArr, evObj) => {
          const sig = teamArr.map((m) => m.uid).sort().join('|');
          const prev = candEvalMap.get(sig);
          if (!prev || evObj.avgFloor > prev.ev.avgFloor) {
            candEvalMap.set(sig, { mons: [...teamArr], ev: evObj });
          }
        };

        let picked = seedTeams[0];
        let bestEv = pickBestStart(picked, tk, seedBase, fastRuns);
        recordCand(picked, bestEv);
        for (let s = 1; s < seedTeams.length; s++) {
          const ev = pickBestStart(seedTeams[s], tk, seedBase, fastRuns);
          recordCand(seedTeams[s], ev);
          if (ev.avgFloor > bestEv.avgFloor + 2 || (Math.abs(ev.avgFloor - bestEv.avgFloor) <= 2 && ev.loot.lootScore > bestEv.loot.lootScore)) {
            picked = seedTeams[s];
            bestEv = ev;
          }
        }
        picked = [...picked];

        // 全 3 槽（0, 1, 2）真实模拟换人精修（多地形模式精修第 1 轮全部 6 队与第 2 轮前 2 队；单地形模式精修前 3 队）
        const shouldRefine = isMultiTerrain ? (t < 8) : (t < 3);
        let preVerifiedStats = null;
        if (shouldRefine && candList.length > U.TEAM && bestEv.avgFloor < U.FLOORS - 30) {
          const swapPool = [...candList]
            .sort((a, b) => b.rankScore - a.rankScore)
            .slice(0, Math.min(14, candList.length))
            .map((x) => x.mon);
          for (let sIdx = 0; sIdx < picked.length; sIdx++) {
            const base = picked.filter((_, idx) => idx !== sIdx);
            for (const cand of swapPool) {
              if (sameTeamConflict(base, cand)) continue;
              const next = [...base, cand];
              const ev = evaluateUndergroundTeam(next, tk, { startFloor: bestEv.startFloor, runs: fastRuns, seed: seedBase });
              recordCand(next, ev);
              if (ev.avgFloor > bestEv.avgFloor + 3 || ev.loot.lootScore > bestEv.loot.lootScore + 0.6) {
                picked.splice(0, picked.length, ...next);
                bestEv = ev;
              }
            }
          }

          // 对初筛前 5 套高分候选做中精度（16 场）复验，防止 4 场偶然高波动（如 4 倍弱冰的烈咬陆鲨偶发闪避暴雪王）误压稳健强手（如捷克罗姆）
          const topShortlist = [...candEvalMap.values()]
            .sort((a, b) => b.ev.avgFloor - a.ev.avgFloor)
            .slice(0, 5);
          if (topShortlist.length > 1) {
            const midRuns = (isMultiTerrain ? t < 6 : t < 2) ? 16 : 10;
            let bestMid = null;
            for (const item of topShortlist) {
              const mv = evaluateUndergroundTeam(item.mons, tk, { startFloor: item.ev.startFloor, runs: midRuns, seed: 7900 + t * 41 });
              if (!bestMid || mv.avgFloor > bestMid.ev.avgFloor + 0.5 || (Math.abs(mv.avgFloor - bestMid.ev.avgFloor) <= 0.5 && mv.loot.lootScore > bestMid.ev.loot.lootScore)) {
                bestMid = { mons: item.mons, ev: mv };
              }
            }
            if (bestMid) {
              picked = [...bestMid.mons];
              bestEv = bestMid.ev;
              preVerifiedStats = bestMid.ev;
            }
          }
        }

        // 满层封顶防溢出检测（v0.6.0 上限 1000 层）：若当前队在该地形已接近满层，尝试把第 3 只顶配强宠留给后续地形队
        let overflowSaved = null;
        const capFloor = U.FLOORS || 1000;
        if (bestEv.avgFloor >= capFloor - 30 && ranked.length >= U.TEAM + 3) {
          const thirdMon = picked[2];
          const midIdx = Math.min(ranked.length - 1, Math.max(4, Math.floor(ranked.length * 0.35)));
          const subMon = ranked[midIdx].mon;
          if (!sameTeamConflict([picked[0], picked[1]], subMon)) {
            const testTeam = [picked[0], picked[1], subMon];
            const testEv = evaluateUndergroundTeam(testTeam, tk, { startFloor: bestEv.startFloor, runs: fastRuns, seed: seedBase });
            if (testEv.avgFloor >= capFloor - 45) {
              picked[2] = subMon;
              bestEv = testEv;
              overflowSaved = thirdMon;
              preVerifiedStats = null;
            }
          }
        }

        // 最终使用目标起始层在该地形做高精度统计（若已跑过 ≥ evalRuns 的 16 场复验则直接复用）
        const finalStats = (preVerifiedStats && !overflowSaved)
          ? preVerifiedStats
          : evaluateUndergroundTeam(picked, tk, {
              startFloor: bestEv.startFloor,
              runs: evalRuns,
              seed: 7900 + t * 41,
            });

        const role = finalStats.avgFloor >= 200 ? 'spearhead' : finalStats.avgFloor >= 120 ? 'core' : 'filler';
        for (const m of picked) usedUids.add(origUidOf(m));
        teams.push({
          mons: picked,
          stats: finalStats,
          role,
          overflowSaved,
          themeKey: tk,
          themeName: thObj.name,
          themeTypes: thObj.types || [],
          wave: slot.wave,
          isActiveBay: slot.isActiveBay,
        });
      }

      const totals = teams.reduce((acc, t) => {
        const l = t.stats.loot;
        acc.cleared += l.cleared;
        acc.g0 += l.g0; acc.g1 += l.g1; acc.g2 += l.g2; acc.g3 += l.g3; acc.g4 += (l.g4 || 0);
        acc.geoVal += l.geoVal;
        acc.shards += l.shards;
        acc.money += l.money;
        acc.starf += l.starf;
        acc.plate += l.plate;
        acc.estMin += l.estMin;
        acc[t.role] = (acc[t.role] || 0) + 1;
        return acc;
      }, { cleared: 0, g0: 0, g1: 0, g2: 0, g3: 0, g4: 0, geoVal: 0, shards: 0, money: 0, starf: 0, plate: 0, estMin: 0, spearhead: 0, core: 0, filler: 0 });

      const rankedTop = [];
      const seenTopOrig = new Set();
      for (const e of [...entries].sort((a, b) => b.score - a.score)) {
        const ou = origUidOf(e.mon);
        if (ou && seenTopOrig.has(ou)) continue;
        if (ou) seenTopOrig.add(ou);
        rankedTop.push({ mon: e.mon, score: e.score, bestTheme: e.bestTheme, bestThemeName: themeByKey[e.bestTheme]?.name || e.bestTheme });
        if (rankedTop.length >= 18) break;
      }

      onProgress(100, `已完成 ${teams.length} 支每日远征队规划`);
      return { teams, totals, ranked: rankedTop, maxStartFloor, isMultiTerrain };
    }

    // 升级版地下通道推荐器：好友借宠（Top-3 替补）、冲高队锁定、排除 Mega 神兽、自动/手动停靠 3 图、9A+9B 联合优化、动态派队
    async function recommendUndergroundUpgradedAsync(poolMons, themeKey, opts) {
      const yieldTick = () => new Promise((r) => setTimeout(r, 0));
      const nowPerf = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
      let _lastYield = nowPerf();
      const maybeYield = async () => {
        if (nowPerf() - _lastYield >= 14) {
          await yieldTick();
          _lastYield = nowPerf();
        }
      };
      const {
        numTeams, startMode, maxStartFloor, isMultiTerrain, activeThemes, openWaitingThemes = activeThemes,
        allowBorrow, borrowSource = 'ideal', realBorrows = [], excludeMegaLegends, includeUpgrades = false,
        reserveRecordTeam, parkMode, customParked,
        planMode, precision, remainingRuns, recordAlreadyUsed, onProgress, isCancelled,
      } = opts;
      const megaLegMode = normalizeMegaLegMode(excludeMegaLegends);
      const isAutoPark = parkMode === 'auto' || parkMode === 'auto-1' || parkMode === 'auto-2' || parkMode === 'auto-3';
      const autoParkCount = parkMode === 'auto-1' ? 1 : parkMode === 'auto-3' ? 3 : 2;

      const allThemes = U.THEMES || [];
      const themeByKey = Object.fromEntries(allThemes.map((th) => [th.key, th]));
      const allThemeKeys = allThemes.map((th) => th.key);

      const pCfg = precision === 'high'
        ? { screenRuns: 8, poolRuns: 10, verifyRuns: 30, altRuns: 12, maxPoolPerTh: 26, bMaxPoolPerTh: 30 }
        : precision === 'fast'
          ? { screenRuns: 3, poolRuns: 0, verifyRuns: 10, altRuns: 4, maxPoolPerTh: 16, bMaxPoolPerTh: 20 }
          : { screenRuns: 4, poolRuns: 0, verifyRuns: 14, altRuns: 6, maxPoolPerTh: 18, bMaxPoolPerTh: 22 };

      const effStartFloor = (startMode !== 'auto-fast' && startMode !== 'auto-max' && startMode !== 'auto')
        ? (Number(startMode) || 150)
        : Math.min(maxStartFloor || 150, 150);

      // 预处理候选池（排除未拥有/全部 Mega 神兽、可选纳入可现场拉满/可抓闪神兽预演池、去重物理个体）
      const basePool = includeUpgrades
        ? buildUndergroundUpgradePool(poolMons, opts.saveRaw, { excludeMegaLegends: megaLegMode })
        : (poolMons || []);
      const rawValid = basePool.filter((m) => m && DEX[m.id] && !(megaLegMode === 'all' && isMegaLegend(m)) && !isBorrowedMon(m));
      const validMons = expandPool(rawValid, opts).filter((m) => m && DEX[m.id] && !(megaLegMode === 'all' && isMegaLegend(m)));
      const seenOwn = new Set();
      const ownPool = [];
      for (const m of validMons) {
        if (!opts.allowMegaSwap && !includeUpgrades) {
          const ou = origUidOf(m);
          if (ou && seenOwn.has(ou)) continue;
          if (ou) seenOwn.add(ou);
        }
        ownPool.push(m);
      }
      if (ownPool.length < (allowBorrow ? 2 : 3)) {
        return {
          teams: [], totals: { cleared: 0, g0: 0, g1: 0, g2: 0, g3: 0, g4: 0, geoVal: 0, shards: 0, money: 0, starf: 0, plate: 0, estMin: 0, spearhead: 0, core: 0, filler: 0 },
          ranked: [], maxStartFloor, isMultiTerrain, planMode, recordInfo: null, parkedThemes: [], parkedBackups: [], upgradeChecklist: [], allowBorrow, excludeMegaLegends: megaLegMode,
        };
      }

      const idealBorPool = buildUndergroundBorrowPool();
      const borPool = allowBorrow
        ? (borrowSource === 'real' ? realBorrows.filter((m) => m && DEX[m.id]) : idealBorPool)
        : [];

      // 缓存各精灵在各主题的启发式分（分片预热，避免大盒子在 sort() 内一次性阻塞数秒）
      const scoreCache = new Map();
      const getSc = (m, tk) => {
        const k = m.uid + '|' + tk;
        let v = scoreCache.get(k);
        if (v === undefined) { v = scoreMonForUnderground(m, tk); scoreCache.set(k, v); }
        return v;
      };
      const prewarmThemes = isMultiTerrain ? allThemeKeys : (themeByKey[themeKey] ? [themeKey] : allThemeKeys.slice(0, 1));
      if (ownPool.length > 60) {
        for (let i = 0; i < ownPool.length; i++) {
          for (let ti = 0; ti < prewarmThemes.length; ti++) {
            getSc(ownPool[i], prewarmThemes[ti]);
          }
          if ((i & 31) === 31) await maybeYield();
        }
      }

      // 生成某主题下候选队（2自备+1借宠 或 纯3自备），保证 pool 内每个精灵都至少出现若干次以便互斥求解
      const buildThemeCands = (tk, monList, limit, allowPureFallback = false) => {
        const sorted = [...monList].sort((a, b) => getSc(b, tk) - getSc(a, tk));
        const bonusIds = UG_THEME_BONUS_BORS[tk] || [];
        const borSorted = [...borPool].sort((a, b) => getSc(b, tk) - getSc(a, tk));
        const thBors = allowBorrow
          ? [...new Map([
              ...bonusIds.map((id) => borPool.find((b) => b.id === id)).filter(Boolean),
              ...borSorted.slice(0, 4),
            ].map((b) => [b.id, b])).values()].slice(0, 6)
          : [];

        const pairs = [];
        if (allowBorrow && thBors.length && !allowPureFallback) {
          const cap = Math.min(26, sorted.length);
          for (let i = 0; i < cap; i++) {
            for (let j = i + 1; j < cap; j++) {
              let best = null;
              for (const b of thBors) {
                const t = [sorted[i], sorted[j], b];
                if (!isLegalUgTeam(t)) continue;
                const bIdx = bonusIds.indexOf(b.id);
                const h = getSc(sorted[i], tk) + getSc(sorted[j], tk) + getSc(b, tk) + (bIdx >= 0 ? (6 - bIdx) * 140 : 0);
                if (!best || h > best.h) {
                  best = { mons: t, h, ownUids: [origUidOf(sorted[i]) || sorted[i].uid, origUidOf(sorted[j]) || sorted[j].uid], tk };
                }
              }
              if (best) pairs.push(best);
            }
          }
        } else {
          const cap = Math.min(14, sorted.length);
          for (let i = 0; i < cap; i++) {
            for (let j = i + 1; j < cap; j++) {
              for (let k = j + 1; k < cap; k++) {
                const t = [sorted[i], sorted[j], sorted[k]];
                if (!isLegalUgTeam(t)) continue;
                const h = getSc(t[0], tk) + getSc(t[1], tk) + getSc(t[2], tk);
                pairs.push({
                  mons: t,
                  h,
                  ownUids: t.map((m) => origUidOf(m) || m.uid),
                  tk,
                });
              }
            }
          }
        }
        pairs.sort((a, b) => b.h - a.h);
        const picked = [];
        const seen = new Set();
        const mCnt = new Map();
        const add = (c) => {
          const sig = c.ownUids.slice().sort().join('|');
          if (seen.has(sig)) return false;
          seen.add(sig);
          picked.push(c);
          for (const u of c.ownUids) mCnt.set(u, (mCnt.get(u) || 0) + 1);
          return true;
        };
        // 先拿最强的前 35%，再强制做一轮“完全不重复宠”的梯队配对（确保互斥求解永远有解），最后补齐
        for (const c of pairs.slice(0, Math.max(3, Math.floor(limit * 0.35)))) add(c);
        const covUsed = new Set();
        for (const c of pairs) {
          if (picked.length >= Math.floor(limit * 0.85)) break;
          if (c.ownUids.every((u) => !covUsed.has(u))) {
            if (add(c)) for (const u of c.ownUids) covUsed.add(u);
          }
        }
        for (const c of pairs) {
          if (picked.length >= limit) break;
          if (c.ownUids.some((u) => (mCnt.get(u) || 0) < 2)) add(c);
        }
        for (const c of pairs) {
          if (picked.length >= limit) break;
          add(c);
        }
        return picked;
      };

      // 对借宠队测试合法替代借宠，返回按真实模拟排序的 Top 3；同时在真实借宠/无借宠时补充「建议向好友借」Top 3
      const auditAltBorrows = (teamMons, tk, seedBase) => {
        const borIdx = teamMons.findIndex(isBorrowedMon);
        const computeIdealHint = (pair) => {
          const bonusIds = UG_THEME_BONUS_BORS[tk] || [];
          const legalIdeal = idealBorPool
            .filter((b) => isLegalUgTeam([...pair, b]))
            .sort((a, b) => getSc(b, tk) - getSc(a, tk));
          const cands = [...new Map([
            ...bonusIds.map((id) => legalIdeal.find((b) => b.id === id)).filter(Boolean),
            ...legalIdeal,
          ].map((b) => [b.id, b])).values()].slice(0, 3);
          return cands.map((b) => ({
            id: b.id,
            name: DEX[b.id]?.name || String(b.id),
            shiny: !!b.shiny,
            avgFloor: ugEvalTeamStats([...pair, b], tk, effStartFloor, Math.min(4, pCfg.altRuns), seedBase + 13).avgFloor,
          })).sort((a, b) => b.avgFloor - a.avgFloor);
        };

        if (borIdx < 0) {
          const hint = (borrowSource === 'real' && teamMons.length === 3)
            ? computeIdealHint(teamMons.slice(0, 2))
            : [];
          return { bestMons: teamMons, altBorrows: [], idealAltBorrows: hint, bestAvg: null };
        }
        if (!allowBorrow || !borPool.length) return { bestMons: teamMons, altBorrows: [], idealAltBorrows: [], bestAvg: null };
        const ownPair = teamMons.filter((_, idx) => idx !== borIdx);
        const bonusIds = UG_THEME_BONUS_BORS[tk] || [];
        const legalBors = borPool
          .filter((b) => isLegalUgTeam([...ownPair, b]))
          .sort((a, b) => getSc(b, tk) - getSc(a, tk));
        const candBors = [...new Map([
          teamMons[borIdx],
          ...bonusIds.map((id) => legalBors.find((b) => b.id === id)).filter(Boolean),
          ...legalBors,
        ].map((b) => [b.id, b])).values()].slice(0, 4);
        const tested = [];
        for (const b of candBors) {
          const candTeam = [...ownPair, b];
          const st = ugEvalTeamStats(candTeam, tk, effStartFloor, pCfg.altRuns, seedBase);
          tested.push({ mon: b, team: candTeam, avgFloor: st.avgFloor });
        }
        tested.sort((a, b) => b.avgFloor - a.avgFloor);
        const altBorrows = tested.slice(0, 3).map((x) => ({
          id: x.mon.id,
          name: DEX[x.mon.id]?.name || String(x.mon.id),
          shiny: !!x.mon.shiny,
          avgFloor: x.avgFloor,
        }));
        const idealAltBorrows = borrowSource === 'real' ? computeIdealHint(ownPair) : [];
        return { bestMons: tested[0]?.team || teamMons, altBorrows, idealAltBorrows, bestAvg: tested[0]?.avgFloor ?? null };
      };

      const makeTeamRecord = (mons, tk, stats, meta = {}) => {
        const thObj = themeByKey[tk] || allThemes[0];
        const role = meta.isRecordTeam ? 'record' : (stats.avgFloor >= 200 ? 'spearhead' : stats.avgFloor >= 120 ? 'core' : 'filler');
        return {
          mons,
          stats,
          role,
          isRecordTeam: !!meta.isRecordTeam,
          overflowSaved: null,
          altBorrows: meta.altBorrows || [],
          idealAltBorrows: meta.idealAltBorrows || [],
          themeKey: tk,
          themeName: thObj.name,
          themeTypes: thObj.types || [],
          wave: meta.wave || 1,
          isActiveBay: !!meta.isActiveBay,
          isOpenBay: !!meta.isOpenBay,
          label: meta.label || '',
        };
      };

      const sumTotals = (teamsArr) => teamsArr.reduce((acc, t) => {
        const l = t.stats.loot;
        acc.cleared += l.cleared;
        acc.g0 += l.g0; acc.g1 += l.g1; acc.g2 += l.g2; acc.g3 += l.g3; acc.g4 += (l.g4 || 0);
        acc.geoVal += l.geoVal; acc.shards += l.shards; acc.money += l.money;
        acc.starf += l.starf; acc.plate += l.plate; acc.estMin += l.estMin;
        acc[t.role] = (acc[t.role] || 0) + 1;
        return acc;
      }, { cleared: 0, g0: 0, g1: 0, g2: 0, g3: 0, g4: 0, geoVal: 0, shards: 0, money: 0, starf: 0, plate: 0, estMin: 0, record: 0, spearhead: 0, core: 0, filler: 0 });

      const buildRankedTop = () => {
        const refThemes = isMultiTerrain ? allThemeKeys : [themeByKey[themeKey] ? themeKey : allThemeKeys[0]];
        const rows = ownPool.map((m) => {
          let sum = 0; let bestK = refThemes[0]; let bestV = -Infinity;
          for (const tk of refThemes) {
            const v = getSc(m, tk);
            sum += v;
            if (v > bestV) { bestV = v; bestK = tk; }
          }
          return { mon: m, score: sum / Math.max(1, refThemes.length), bestTheme: bestK, bestThemeName: themeByKey[bestK]?.name || bestK };
        }).sort((a, b) => b.score - a.score);
        const out = [];
        const seen = new Set();
        for (const r of rows) {
          const ou = origUidOf(r.mon);
          if (ou && seen.has(ou)) continue;
          if (ou) seen.add(ou);
          out.push(r);
          if (out.length >= 18) break;
        }
        return out;
      };

      // Step A: 若勾选「保留 1 队专冲最高层」，先全图（剔除手动停靠图）锁定冲高纪录队
      let recordInfo = null;
      const customParkSet = new Set(parkMode === 'custom' ? customParked.filter((k) => themeByKey[k]) : []);
      if (reserveRecordTeam) {
        const recAllowed = (isMultiTerrain || planMode === 'dynamic')
          ? allThemeKeys.filter((k) => !customParkSet.has(k))
          : (themeByKey[themeKey] ? [themeKey] : allThemeKeys);
        recordInfo = await findUndergroundRecordTeamAsync(ownPool, {
          startFloor: effStartFloor,
          allowBorrow,
          borrowSource,
          realBorrows,
          excludeMegaLegends: megaLegMode,
          allowedThemes: recAllowed.length ? recAllowed : allThemeKeys,
          precision,
          onProgress,
          isCancelled,
        });
        if (isCancelled()) return null;
      }
      const recOwnedUids = new Set(
        recordInfo ? recordInfo.mons.filter((m) => !isBorrowedMon(m)).map((m) => origUidOf(m) || m.uid) : []
      );

      // Step B: 实时动态派队模式（针对当前选定单图输出 Top 3 方案）
      if (planMode === 'dynamic') {
        const defaultDynPark = parkMode === 'custom'
          ? customParkSet
          : parkMode === 'auto-3'
            ? new Set(['ancient', 'dark', 'ossuary'])
            : parkMode === 'auto-1'
              ? new Set(['dark'])
              : parkMode === 'none'
                ? new Set()
                : new Set(['ancient', 'dark']);
        const firstPlayableOpen = (openWaitingThemes || []).find((k) => themeByKey[k] && !defaultDynPark.has(k));
        const tk = themeKey === 'all'
          ? (firstPlayableOpen
            || (openWaitingThemes || []).find((k) => themeByKey[k])
            || (activeThemes || []).find((k) => themeByKey[k])
            || recordInfo?.themeKey
            || 'lush')
          : themeKey;
        const thObj = themeByKey[tk] || allThemes[0];
        const isRecTheme = !!(recordInfo && recordInfo.themeKey === tk);
        const holdRec = !!(reserveRecordTeam && recordInfo && !recordAlreadyUsed && remainingRuns > 1 && !isRecTheme);
        const recReleased = !!(reserveRecordTeam && recordInfo && !recordAlreadyUsed && remainingRuns <= 1 && !isRecTheme);

        onProgress(35, `正在为【${thObj.name}】动态评估最优派队方案…`);
        await yieldTick();
        if (isCancelled()) return null;

        const dynOwn = ownPool.filter((m) => !(holdRec && recOwnedUids.has(origUidOf(m) || m.uid)));
        const cands = buildThemeCands(tk, dynOwn, Math.max(24, pCfg.maxPoolPerTh), !allowBorrow);
        const screened = [];
        for (let i = 0; i < cands.length; i++) {
          if (isCancelled()) return null;
          const st = ugEvalTeamStats(cands[i].mons, tk, effStartFloor, pCfg.screenRuns, 33001 + i * 7);
          screened.push({ ...cands[i], avg: st.avgFloor });
          await maybeYield();
        }
        screened.sort((a, b) => b.avg - a.avg);

        const teams = [];
        const pickedSigs = new Set();

        // 若正好刷出冲高图且冲高队全员可用、今日未用，则第 1 方案直接给冲高队！
        if (isRecTheme && !recordAlreadyUsed && recordInfo) {
          const allAvail = recordInfo.mons.every((m) => isBorrowedMon(m) || ownPool.some((x) => (origUidOf(x) || x.uid) === (origUidOf(m) || m.uid)));
          if (allAvail) {
            const sig = recordInfo.mons.map((m) => origUidOf(m) || m.uid).sort().join('|');
            pickedSigs.add(sig);
            teams.push(makeTeamRecord(recordInfo.mons, tk, recordInfo.stats, {
              isRecordTeam: true,
              isActiveBay: activeThemes.includes(tk),
              isOpenBay: openWaitingThemes.includes(tk),
              label: '方案 1 · 冲高纪录队',
            }));
          }
        }

        const topVerify = screened.slice(0, 8);
        const verified = [];
        for (let i = 0; i < topVerify.length; i++) {
          if (isCancelled()) return null;
          const c = topVerify[i];
          const sig = c.ownUids.slice().sort().join('|');
          if (pickedSigs.has(sig)) continue;
          const aud = auditAltBorrows(c.mons, tk, 44001 + i * 13);
          const stats = ugEvalTeamStats(aud.bestMons, tk, effStartFloor, pCfg.verifyRuns, 66001 + i * 19);
          verified.push({ mons: aud.bestMons, ownUids: c.ownUids, altBorrows: aud.altBorrows, idealAltBorrows: aud.idealAltBorrows, stats });
          await maybeYield();
        }
        verified.sort((a, b) => b.stats.avgFloor - a.stats.avgFloor);

        // 选出最多 3 个方案（优先第 1 最强，后 2 个尽可能与前面有不同核心宠方便用户灵活留宠）
        for (const v of verified) {
          if (teams.length >= 3) break;
          const sig = v.ownUids.slice().sort().join('|');
          if (pickedSigs.has(sig)) continue;
          pickedSigs.add(sig);
          teams.push(makeTeamRecord(v.mons, tk, v.stats, {
            isActiveBay: activeThemes.includes(tk),
            isOpenBay: openWaitingThemes.includes(tk),
            altBorrows: v.altBorrows,
            idealAltBorrows: v.idealAltBorrows,
            label: `方案 ${teams.length + 1}`,
          }));
        }

        onProgress(100, `已完成【${thObj.name}】实时动态派队（${teams.length} 个方案）`);
        return {
          teams,
          totals: sumTotals(teams),
          ranked: buildRankedTop(),
          maxStartFloor,
          isMultiTerrain: false,
          planMode: 'dynamic',
          dynamicThemeKey: tk,
          dynamicThemeName: thObj.name,
          recordInfo,
          recHeld: holdRec,
          recReleased,
          parkedThemes: [],
          parkedBackups: [],
          allowBorrow,
          excludeMegaLegends,
        };
      }

      // Step C: 全局排班模式
      const nonRecOwn = ownPool.filter((m) => !recOwnedUids.has(origUidOf(m) || m.uid));
      const nonRecCandidates = isMultiTerrain
        ? allThemeKeys.filter((k) => (!recordInfo || k !== recordInfo.themeKey) && !customParkSet.has(k))
        : (themeByKey[themeKey] ? [themeKey] : allThemeKeys);

      // 挑选每个主题用于构建池的主力子集（避免 O(N^2) 过大）
      const topOwnA = [...nonRecOwn].sort((a, b) => {
        let sa = 0; let sb = 0;
        for (const tk of nonRecCandidates) { sa += getSc(a, tk); sb += getSc(b, tk); }
        return sb - sa;
      }).slice(0, 26);

      let parkedThemeKeys = [];
      let activeNonRecKeys = [...nonRecCandidates];
      const poolsA = {};

      if (isMultiTerrain && isAutoPark && nonRecCandidates.length > autoParkCount + 2) {
        // 先在所有非冲高主题上快速建池 + 初筛，用于按设定数量自动选出最差 1/2/3 图
        for (let ti = 0; ti < nonRecCandidates.length; ti++) {
          if (isCancelled()) return null;
          const tk = nonRecCandidates[ti];
          onProgress(
            26 + Math.round((ti / nonRecCandidates.length) * 32),
            `正在评估各主题战力与最优停靠槽（${themeByKey[tk]?.name || tk}）…`
          );
          await yieldTick();
          const cands = buildThemeCands(tk, topOwnA, pCfg.maxPoolPerTh, !allowBorrow);
          const screened = [];
          for (let i = 0; i < cands.length; i++) {
            const st = ugEvalTeamStats(cands[i].mons, tk, effStartFloor, pCfg.screenRuns, 21001 + ti * 29);
            screened.push({ ...cands[i], avg: st.avgFloor });
            await maybeYield();
          }
          screened.sort((a, b) => b.avg - a.avg);
          // 对各主题 Top 2 候选加测至 >=8 局，消除小样本抖动导致误判停靠槽
          const parkVerifyRuns = Math.max(8, pCfg.screenRuns);
          for (let i = 0; i < Math.min(2, screened.length); i++) {
            const st = ugEvalTeamStats(screened[i].mons, tk, effStartFloor, parkVerifyRuns, 29001 + ti * 31);
            screened[i].avg = st.avgFloor;
            await maybeYield();
          }
          screened.sort((a, b) => b.avg - a.avg);
          poolsA[tk] = screened;
        }
        // 根据各图 Top 3 团队均层排升序（防止单队偶发高分波动）
        const top3Mean = (tk) => {
          const arr = poolsA[tk] || [];
          const n = Math.min(3, arr.length);
          if (!n) return 0;
          let sum = 0;
          for (let i = 0; i < n; i++) sum += arr[i].avg;
          return sum / n;
        };
        const byBest = [...nonRecCandidates].sort((a, b) => top3Mean(a) - top3Mean(b));
        if (autoParkCount === 1) {
          let bestP1 = byBest[0];
          let bestSum = -1;
          for (const p1 of byBest.slice(0, Math.min(3, byBest.length))) {
            const sol = solveUgDisjoint(byBest.filter((k) => k !== p1), poolsA, 150);
            if (sol.score > bestSum) { bestSum = sol.score; bestP1 = p1; }
          }
          parkedThemeKeys = [bestP1].filter(Boolean);
        } else if (autoParkCount === 2) {
          const p1 = byBest[0];
          const rest1 = byBest.slice(1);
          let bestP2 = rest1[0];
          let bestSum = -1;
          for (const p2 of rest1.slice(0, Math.min(4, rest1.length))) {
            const sol = solveUgDisjoint(rest1.filter((k) => k !== p2), poolsA, 150);
            if (sol.score > bestSum) { bestSum = sol.score; bestP2 = p2; }
          }
          parkedThemeKeys = [p1, bestP2].filter(Boolean);
        } else {
          const p1 = byBest[0];
          const p2 = byBest[1];
          const restAfter2 = byBest.slice(2);
          const p3Cands = restAfter2.slice(0, Math.min(5, restAfter2.length));
          let bestP3 = p3Cands[0];
          let bestSum = -1;
          for (const p3 of p3Cands) {
            const tryRest = restAfter2.filter((k) => k !== p3);
            const sol = solveUgDisjoint(tryRest, poolsA, 150);
            if (sol.score > bestSum) { bestSum = sol.score; bestP3 = p3; }
          }
          parkedThemeKeys = [p1, p2, bestP3].filter(Boolean);
        }
        activeNonRecKeys = nonRecCandidates.filter((k) => !parkedThemeKeys.includes(k));
      } else {
        if (parkMode === 'custom') parkedThemeKeys = [...customParkSet];
        if (isMultiTerrain) {
          for (let ti = 0; ti < activeNonRecKeys.length; ti++) {
            if (isCancelled()) return null;
            const tk = activeNonRecKeys[ti];
            onProgress(
              26 + Math.round((ti / Math.max(1, activeNonRecKeys.length)) * 32),
              `正在构建 ${themeByKey[tk]?.name || tk} 候选队池…`
            );
            await yieldTick();
            const cands = buildThemeCands(tk, topOwnA, pCfg.maxPoolPerTh, !allowBorrow);
            const screened = [];
            for (let i = 0; i < cands.length; i++) {
              const st = ugEvalTeamStats(cands[i].mons, tk, effStartFloor, pCfg.screenRuns, 21001 + ti * 29);
              screened.push({ ...cands[i], avg: st.avgFloor });
            }
            screened.sort((a, b) => b.avg - a.avg);
            poolsA[tk] = screened;
          }
        }
      }

      // 若精度为 std/high，对活跃非冲高主题的 Top 10 候选再做一轮 poolRuns 复验，减少随机抖动
      if (isMultiTerrain && pCfg.poolRuns > 0) {
        for (let ti = 0; ti < activeNonRecKeys.length; ti++) {
          if (isCancelled()) return null;
          const tk = activeNonRecKeys[ti];
          const topList = (poolsA[tk] || []).slice(0, 8);
          for (let i = 0; i < topList.length; i++) {
            const st = ugEvalTeamStats(topList[i].mons, tk, effStartFloor, pCfg.poolRuns, 51001 + ti * 37);
            topList[i].avg = st.avgFloor;
          }
          (poolsA[tk] || []).sort((a, b) => b.avg - a.avg);
        }
      }

      const finalTeams = [];
      const usedOwned = new Set();

      if (isMultiTerrain) {
        const activeAllKeys = recordInfo ? [recordInfo.themeKey, ...activeNonRecKeys] : [...activeNonRecKeys];
        const openPlayableSet = new Set((openWaitingThemes || []).filter((k) => !parkedThemeKeys.includes(k)));
        // Wave 1: 冲高队 + 活跃非冲高 A 队联合互斥最优（若仅剩 1 次且 remainingRuns<=1，则允许释放冲高宠）
        const recReleasedForLast = !!(numTeams === 1 && remainingRuns <= 1 && recordInfo && !openPlayableSet.has(recordInfo.themeKey));
        const holdRecGlobal = !!(recordInfo && !recReleasedForLast);
        const recEntry = holdRecGlobal
          ? { tk: recordInfo.themeKey, wave: 1, mons: recordInfo.mons, ownUids: [...recOwnedUids], isRecordTeam: true, preStats: recordInfo.stats }
          : null;
        if (recEntry) {
          for (const u of recOwnedUids) usedOwned.add(u);
        }
        // 多起点求解若偶发无解，则逐槽贪心补齐，保证绝不丢队
        const fillMissingGreedy = (themeList, poolsMap, baseUsedSet) => {
          const pickedAssign = new Array(themeList.length).fill(null);
          const uSet = new Set(baseUsedSet);
          for (let ti = 0; ti < themeList.length; ti++) {
            const pool = poolsMap[themeList[ti]] || [];
            const hit = pool.find((c) => c.ownUids.every((u) => !uSet.has(u)));
            if (hit) {
              pickedAssign[ti] = hit;
              for (const u of hit.ownUids) uSet.add(u);
            }
          }
          // 若池子内仍缺位，直接从全量剩余精灵快速凑一合法强队
          for (let ti = 0; ti < themeList.length; ti++) {
            if (pickedAssign[ti]) continue;
            const tk = themeList[ti];
            const rem = ownPool.filter((m) => !uSet.has(origUidOf(m) || m.uid));
            if (rem.length < (allowBorrow ? 2 : 3)) continue;
            const fbCands = buildThemeCands(tk, rem, 4, !allowBorrow);
            if (!fbCands.length) continue;
            let bestC = fbCands[0]; let bestA = -1;
            for (const c of fbCands) {
              const st = ugEvalTeamStats(c.mons, tk, effStartFloor, Math.min(3, pCfg.screenRuns), 61001 + ti * 13);
              if (st.avgFloor > bestA) { bestA = st.avgFloor; bestC = c; }
            }
            pickedAssign[ti] = { ...bestC, avg: bestA };
            for (const u of bestC.ownUids) uSet.add(u);
          }
          return pickedAssign;
        };

        const solA = solveUgDisjoint(activeNonRecKeys, poolsA, 250);
        const assignA = solA.assign || fillMissingGreedy(activeNonRecKeys, poolsA, usedOwned);
        const aEntries = assignA
          .map((c, idx) => (c ? { tk: activeNonRecKeys[idx], wave: 1, mons: c.mons, ownUids: c.ownUids, estAvg: c.avg } : null))
          .filter(Boolean)
          .sort((a, b) => (openPlayableSet.has(b.tk) ? 1 : 0) - (openPlayableSet.has(a.tk) ? 1 : 0) || (b.estAvg - a.estAvg));

        const openEntries = aEntries.filter((e) => openPlayableSet.has(e.tk));
        const otherEntries = aEntries.filter((e) => !openPlayableSet.has(e.tk));

        // 排班顺序：
        // - 当 numTeams < 活跃主题总数（如“仅排今日剩余 3 队”）：优先展示当前槽位可直接打的地形，再排冲高队与其余地形；
        // - 当 numTeams >= 活跃主题总数（如 9/10/18 队全量排班）：冲高队置顶 #1，紧接着当前槽位可直接打的地形，再排其余与 B 队。
        const orderedWave1 = [];
        if (numTeams < activeAllKeys.length) {
          if (recEntry && openPlayableSet.has(recEntry.tk)) {
            orderedWave1.push(recEntry, ...openEntries, ...otherEntries);
          } else if (recEntry) {
            orderedWave1.push(...openEntries, recEntry, ...otherEntries);
          } else {
            orderedWave1.push(...openEntries, ...otherEntries);
          }
        } else {
          if (recEntry) orderedWave1.push(recEntry);
          orderedWave1.push(...openEntries, ...otherEntries);
        }

        const pickedWave1 = orderedWave1.slice(0, Math.min(numTeams, orderedWave1.length));
        usedOwned.clear();
        for (const entry of pickedWave1) {
          for (const u of entry.ownUids) usedOwned.add(u);
          finalTeams.push(entry);
        }

        // Wave 2: 若 numTeams > Wave 1（例如 10 队或 18 队完整 9A+9B），在剩余未占用精灵池中做互斥联合优化
        const remNeed = numTeams - finalTeams.length;
        if (remNeed > 0) {
          const remPool = ownPool.filter((m) => !usedOwned.has(origUidOf(m) || m.uid));
          if (remPool.length >= (allowBorrow ? 2 : 3)) {
            const bThemes = activeAllKeys.slice(0, Math.min(remNeed, activeAllKeys.length));
            const poolsB = {};
            for (let ti = 0; ti < bThemes.length; ti++) {
              if (isCancelled()) return null;
              const tk = bThemes[ti];
              onProgress(
                62 + Math.round((ti / Math.max(1, bThemes.length)) * 16),
                `正在优化第 2 轮零冲突 B 队（${themeByKey[tk]?.name || tk}）…`
              );
              await yieldTick();
              const cands = buildThemeCands(tk, remPool, pCfg.bMaxPoolPerTh, !allowBorrow);
              const screened = [];
              for (let i = 0; i < cands.length; i++) {
                const st = ugEvalTeamStats(cands[i].mons, tk, effStartFloor, pCfg.screenRuns, 71001 + ti * 23);
                screened.push({ ...cands[i], avg: st.avgFloor });
                await maybeYield();
              }
              screened.sort((a, b) => b.avg - a.avg);
              poolsB[tk] = screened;
            }
            const solB = solveUgDisjoint(bThemes, poolsB, 250);
            const assignB = solB.assign || fillMissingGreedy(bThemes, poolsB, usedOwned);
            assignB.forEach((c, idx) => {
              if (!c) return;
              for (const u of c.ownUids) usedOwned.add(u);
              finalTeams.push({ tk: bThemes[idx], wave: 2, mons: c.mons, ownUids: c.ownUids, estAvg: c.avg });
            });
          }
        }
      } else {
        // 单地形模式：逐队选最优不重叠组合
        const tk = themeByKey[themeKey] ? themeKey : allThemeKeys[0];
        if (recordInfo && recordInfo.themeKey === tk) {
          for (const u of recOwnedUids) usedOwned.add(u);
          finalTeams.push({ tk, wave: 1, mons: recordInfo.mons, isRecordTeam: true, preStats: recordInfo.stats });
        }
        while (finalTeams.length < numTeams) {
          if (isCancelled()) return null;
          const rem = ownPool.filter((m) => !usedOwned.has(origUidOf(m) || m.uid));
          if (rem.length < (allowBorrow ? 2 : 3)) break;
          const cands = buildThemeCands(tk, rem, Math.min(18, pCfg.maxPoolPerTh), !allowBorrow);
          if (!cands.length) break;
          let bestC = null; let bestA = -1;
          for (let i = 0; i < cands.length; i++) {
            const st = ugEvalTeamStats(cands[i].mons, tk, effStartFloor, pCfg.screenRuns, 31001 + finalTeams.length * 17);
            if (st.avgFloor > bestA) { bestA = st.avgFloor; bestC = cands[i]; }
            await maybeYield();
          }
          if (!bestC) break;
          for (const u of bestC.ownUids) usedOwned.add(u);
          finalTeams.push({ tk, wave: finalTeams.length + 1, mons: bestC.mons, ownUids: bestC.ownUids, estAvg: bestA });
        }
      }

      // 借宠 Top-3 实测升级 + 高精度无偏终评
      const teams = [];
      for (let i = 0; i < finalTeams.length; i++) {
        if (isCancelled()) return null;
        const ft = finalTeams[i];
        onProgress(
          78 + Math.round(((i + 1) / Math.max(1, finalTeams.length)) * 20),
          `正在终评与审计借宠替补（第 ${i + 1}/${finalTeams.length} 队）…`
        );
        await yieldTick();
        if (ft.isRecordTeam) {
          const aud = auditAltBorrows(ft.mons, ft.tk, 93001 + i * 11);
          const stats = ugEvalTeamStats(aud.bestMons, ft.tk, effStartFloor, Math.max(pCfg.verifyRuns, 24), 95001 + i * 17);
          teams.push(makeTeamRecord(aud.bestMons, ft.tk, stats, {
            isRecordTeam: true,
            wave: ft.wave,
            isActiveBay: activeThemes.includes(ft.tk),
            isOpenBay: openWaitingThemes.includes(ft.tk),
            altBorrows: aud.altBorrows,
            idealAltBorrows: aud.idealAltBorrows,
          }));
          if (recordInfo) {
            recordInfo = { ...recordInfo, mons: aud.bestMons, stats, p90Floor: stats.p90Floor, p95Floor: stats.p95Floor, maxFloor: stats.maxFloor, ge400Rate: stats.ge400Rate };
          }
        } else {
          const aud = auditAltBorrows(ft.mons, ft.tk, 93001 + i * 11);
          const stats = ugEvalTeamStats(aud.bestMons, ft.tk, effStartFloor, pCfg.verifyRuns, 95001 + i * 17);
          teams.push(makeTeamRecord(aud.bestMons, ft.tk, stats, {
            wave: ft.wave,
            isActiveBay: activeThemes.includes(ft.tk),
            isOpenBay: openWaitingThemes.includes(ft.tk),
            altBorrows: aud.altBorrows,
            idealAltBorrows: aud.idealAltBorrows,
          }));
        }
      }

      // 为停靠的烂图计算零冲突临时备用队（仅使用未上场的剩余宠 + 1 借宠）
      const parkedBackups = [];
      if (parkedThemeKeys.length) {
        const spareMons = ownPool.filter((m) => !usedOwned.has(origUidOf(m) || m.uid));
        if (spareMons.length >= (allowBorrow ? 2 : 3)) {
          for (const pk of parkedThemeKeys) {
            const cands = buildThemeCands(pk, spareMons, 8, !allowBorrow);
            if (!cands.length) continue;
            let bestC = cands[0]; let bestA = -1;
            for (const c of cands.slice(0, 5)) {
              const st = ugEvalTeamStats(c.mons, pk, effStartFloor, Math.max(4, pCfg.screenRuns), 98001);
              if (st.avgFloor > bestA) { bestA = st.avgFloor; bestC = c; }
            }
            const thObj = themeByKey[pk] || allThemes[0];
            parkedBackups.push({
              themeKey: pk,
              themeName: thObj.name,
              themeTypes: thObj.types || [],
              mons: bestC.mons,
              avgFloor: bestA,
              startFloor: effStartFloor,
            });
          }
        }
      }

      const upgradeChecklist = [];
      if (includeUpgrades) {
        const seenUp = new Set();
        for (const t of teams) {
          for (const m of t.mons) {
            if (!m || !m._upgradeKind) continue;
            const k = `${m.id}:${m.shiny ? 1 : 0}`;
            if (seenUp.has(k)) continue;
            seenUp.add(k);
            upgradeChecklist.push({
              id: m.id,
              name: DEX[m.id]?.name || String(m.id),
              shiny: !!m.shiny,
              kind: m._upgradeKind,
              tag: m._upgradeTag || '',
              gemNote: m._gemNote || '',
              themeKey: t.themeKey,
              themeName: t.themeName,
            });
          }
        }
      }

      onProgress(100, `已完成 ${teams.length} 支优化远征队规划`);
      return {
        teams,
        totals: sumTotals(teams),
        ranked: buildRankedTop(),
        maxStartFloor,
        isMultiTerrain,
        planMode: 'global',
        recordInfo,
        parkedThemes: parkedThemeKeys,
        parkedBackups,
        upgradeChecklist,
        openWaitingThemes,
        allowBorrow,
        excludeMegaLegends: megaLegMode,
      };
    }

    /* ======================================================================
     * 4. 糖果工厂（CandyRun）1:1 爬层与糖果收益模拟 & 6 宠推荐
     * ==================================================================== */

    function candyLevelOf(fl) {
      const [[x0, y0], [x1, y1]] = CR.CURVE;
      if (fl <= x1) return Math.min(100, Math.floor(y0 + (y1 - y0) * (fl - x0) / (x1 - x0)));
      return 100;
    }
    function candyRankOf(fl) {
      return fl < CR.RANK_FROM ? 0 : Math.min(C.RANK_MAX, 1 + Math.floor((fl - CR.RANK_FROM) / CR.RANK_EVERY));
    }
    function candyStatMultOf(fl) {
      return 1 + CR.OVER_AFTER * Math.max(0, fl - (CR.RANK_FROM + (C.RANK_MAX - 1) * CR.RANK_EVERY));
    }

    function calcCandyRewards(clearedFloor) {
      let xl = 0, big = 0, rare = 0, totalXp = 0;
      for (let fl = CR.STEP; fl <= clearedFloor; fl += CR.STEP) {
        const rw = CR.stepRewards[fl];
        if (!rw) continue;
        if (rw.item === 'exp-candy-big') big += rw.qty;
        else xl += rw.qty;
        totalXp += rw.qty * rw.xpEach;
        if (rw.sb > 0) {
          // v0.6.24+ 已取消神奇糖果每日上限（SB_DAY=Infinity，JSON 序列化为 null）
          const sbCap = (CR.SB_DAY != null && Number.isFinite(CR.SB_DAY)) ? CR.SB_DAY : Infinity;
          const room = Math.max(0, sbCap - rare);
          const gotSb = Math.min(rw.sb, room);
          rare += gotSb;
          if (gotSb < rw.sb) {
            if (rw.item === 'exp-candy-big') big += rw.qty;
            else xl += rw.qty;
            totalXp += rw.qty * rw.xpEach;
          }
        }
      }
      // 统一折算为“等效大糖果数”（100万 XP = 1 big，神奇糖果按权重计入总分）
      const eqBig = totalXp / 1e6;
      return { xl, big, rare, totalXp, eqBig, rewardScore: eqBig + rare * 2.5 };
    }

    function simulateCandyRun(teamMons, typeKey, options = {}) {
      const pool = CR.pools[typeKey] || CR.pools.normal;
      const maxFloor = options.maxFloor || 130;
      const rng = options.rng || Math.random;
      const allies = teamMons.slice(0, CR.TEAM).map(createPersistentAlly);
      if (!allies.length) return { floors: 0, rewards: calcCandyRewards(0) };

      let cleared = 0;
      for (let fl = 1; fl <= maxFloor; fl++) {
        if (fl % CR.STEP === 0) {
          cleared = fl;
          healAllies(allies);
          continue;
        }
        const lv = candyLevelOf(fl);
        const rk = candyRankOf(fl);
        const mult = candyStatMultOf(fl);
        const enemies = [];
        for (let i = 0; i < CR.SIZE; i++) {
          const eid = pool[Math.floor(rng() * pool.length)];
          enemies.push(createTrainerEnemy(eid, lv, rk, mult));
        }
        const won = fightTrainerBattle(allies, enemies, rng);
        if (!won) break;
        cleared = fl;
      }
      return { floors: cleared, rewards: calcCandyRewards(cleared) };
    }

    function evaluateCandyTeam(teamMons, typeKey, options = {}) {
      const runs = options.runs || (typeKey === 'all' ? 2 : 6);
      const seed = options.seed || 8181;
      const rng = engine.createRng(seed);
      const types = typeKey === 'all' ? Object.keys(CR.pools) : [typeKey];

      let sumFloor = 0, sumBig = 0, sumXl = 0, sumRare = 0, sumXp = 0, sumScore = 0, cnt = 0;
      for (const tp of types) {
        for (let r = 0; r < runs; r++) {
          const res = simulateCandyRun(teamMons, tp, { rng });
          sumFloor += res.floors;
          sumBig += res.rewards.big;
          sumXl += res.rewards.xl;
          sumRare += res.rewards.rare;
          sumXp += res.rewards.totalXp;
          sumScore += res.rewards.rewardScore;
          cnt++;
        }
      }
      return {
        avgFloor: sumFloor / Math.max(1, cnt),
        avgBig: sumBig / Math.max(1, cnt),
        avgXl: sumXl / Math.max(1, cnt),
        avgRare: sumRare / Math.max(1, cnt),
        avgXp: sumXp / Math.max(1, cnt),
        rewardScore: sumScore / Math.max(1, cnt),
      };
    }

    function scoreMonForCandy(mon, typeKey) {
      const types = typeKey === 'all' ? Object.keys(CR.pools) : [typeKey];
      const ally = createPersistentAlly(mon);
      let sum = 0;
      for (const tp of types) {
        const pool = (CR.pools[tp] || []).slice(0, 8);
        let tpSum = 0;
        for (const id of pool) {
          const foe = createTrainerEnemy(id, 100, 3, 1.0);
          const aDps = bestSingleDps(ally, foe);
          const eDps = bestSingleDps(foe, ally) * (C.ENEMY_DAMAGE.trainer ?? 0.9);
          const aHtk = aDps > 0 ? Math.max(1, foe.maxHp / aDps) : 999;
          const eHtk = eDps > 0 ? Math.max(1, ally.maxHp / eDps) : 999;
          tpSum += Math.min(8, eHtk / aHtk);
        }
        sum += tpSum / Math.max(1, pool.length);
      }
      return (sum / types.length) * 1000;
    }

    function recommendCandyTeam(poolMons, typeKey, options = {}) {
      const evalRuns = options.runs || (typeKey === 'all' ? 2 : 6);
      const expanded = expandPool(poolMons, options);
      const dedup = new Map();
      for (const m of expanded) {
        if (!m || !DEX[m.id]) continue;
        const sc = scoreMonForCandy(m, typeKey);
        const k = DEX[m.id]?.mega ? `mega:${m.id}:${m.shiny ? 1 : 0}` : eventTeamKey(m);
        const prev = dedup.get(k);
        if (!prev || sc > prev.score) dedup.set(k, { mon: m, score: sc });
      }
      const ranked = [...dedup.values()].sort((a, b) => b.score - a.score);
      if (!ranked.length) return { mons: [], stats: null, ranked: [] };

      const canAdd = (team, m) => {
        if (team.length >= CR.TEAM) return false;
        const k = eventTeamKey(m);
        const ou = origUidOf(m);
        for (const t of team) {
          if (ou && origUidOf(t) === ou) return false;
          if (eventTeamKey(t) === k || apartConflict(t.id, m.id)) return false;
        }
        return true;
      };

      const team = [];
      for (const item of ranked) {
        if (canAdd(team, item.mon)) team.push(item.mon);
        if (team.length >= CR.TEAM) break;
      }

      if (typeKey !== 'all' && ranked.length > team.length) {
        let curEv = evaluateCandyTeam(team, typeKey, { runs: 4, seed: 8501 });
        // 尝试队内戴石 Mega 与拆石成员互换超级石
        const byOrig = new Map();
        for (const item of ranked) {
          const ou = origUidOf(item.mon);
          if (!ou) continue;
          if (!byOrig.has(ou)) byOrig.set(ou, []);
          byOrig.get(ou).push(item.mon);
        }
        const megaIdx = team.findIndex((m) => DEX[m.id]?.mega);
        if (megaIdx >= 0) {
          const altBase = (byOrig.get(origUidOf(team[megaIdx])) || []).find((x) => !DEX[x.id]?.mega);
          if (altBase) {
            for (let i = 0; i < team.length; i++) {
              if (i === megaIdx) continue;
              const altMega = (byOrig.get(origUidOf(team[i])) || []).find((x) => DEX[x.id]?.mega);
              if (!altMega) continue;
              const rest = team.filter((_, idx) => idx !== megaIdx && idx !== i);
              if (!canAdd(rest, altBase)) continue;
              const withBase = [...rest, altBase];
              if (!canAdd(withBase, altMega)) continue;
              const next = [...withBase, altMega];
              const ev = evaluateCandyTeam(next, typeKey, { runs: 4, seed: 8501 });
              if (ev.rewardScore > curEv.rewardScore + 0.5) {
                team.splice(0, team.length, ...next);
                curEv = ev;
              }
            }
          }
        }
        const swapPool = ranked.slice(0, Math.min(18, ranked.length)).map((x) => x.mon);
        for (let slot = team.length - 1; slot >= Math.max(0, team.length - 3); slot--) {
          const base = team.filter((_, idx) => idx !== slot);
          for (const cand of swapPool) {
            if (!canAdd(base, cand)) continue;
            const next = [...base, cand];
            const ev = evaluateCandyTeam(next, typeKey, { runs: 4, seed: 8501 });
            if (ev.rewardScore > curEv.rewardScore + 0.5) {
              team.splice(0, team.length, ...next);
              curEv = ev;
            }
          }
        }
      }

      const stats = evaluateCandyTeam(team, typeKey, { runs: evalRuns, seed: 8801 });
      const rankedUnique = [];
      const seenOrig = new Set();
      for (const item of ranked) {
        const ou = origUidOf(item.mon);
        if (ou && seenOrig.has(ou)) continue;
        if (ou) seenOrig.add(ou);
        rankedUnique.push(item);
        if (rankedUnique.length >= 18) break;
      }
      return { mons: team, stats, ranked: rankedUnique };
    }

    /* ======================================================================
     * 5. 对战塔（Tower / Tour de Combat）1:1 整箱车轮战引擎 & 周种子模拟
     * ==================================================================== */

    const TW = DATA.tower || {
      SIZE: 3, MARGIN: 10, LEVEL_START: 50, LEVEL_STEP: 1.5, LEVEL_MAX: 100,
      BP_FLOOR: 5, BP_BOSS: 20,
      RANKS: { CURVE: [[35, 0], [65, 3], [85, 6], [160, 15]], BOSS: 2, OVER_PT: 0.1 },
      THEME_FLOORS: 10, BOSS_EVERY: 10, BOSS_LEVEL: 3, BOSS_TOP: 8, MAX_DEX: 649,
      STEPS: { EVERY: 10, BP: 15, EGGS: [80, 150, 200], FRAME: 90, GOLD: 100, TOP: { from: 110, bp: 20 } },
      TYPES_ORDER: ['normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'],
    };

    function towerWeekKey(dateMs = Date.now()) {
      const d = new Date(dateMs);
      const off = (d.getUTCDay() + 6) % 7;
      return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - off)).toISOString().slice(0, 10);
    }

    function towerShuffle(arr, rng) {
      const out = [...arr];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    }

    function towerLevelOf(floor) {
      return Math.min(TW.LEVEL_MAX, Math.floor(TW.LEVEL_START + (floor - 1) * TW.LEVEL_STEP));
    }

    function towerRankPts(floor, isBoss = (floor % TW.BOSS_EVERY === 0)) {
      const curve = TW.RANKS.CURVE;
      let idx = curve.findIndex(([fl]) => fl >= floor);
      if (idx < 0) idx = curve.length - 1;
      if (idx === 0 && floor <= curve[0][0]) return 0;
      const [w0, m0] = curve[idx - 1];
      const [w1, m1] = curve[idx];
      return Math.max(0, Math.floor(m0 + (floor - w0) * (m1 - m0) / (w1 - w0))) + (isBoss ? TW.RANKS.BOSS : 0);
    }

    function towerRankSplit(pts, size = TW.SIZE) {
      const maxPts = size * C.RANK_MAX;
      const used = Math.min(pts, maxPts);
      const ranks = Array.from({ length: size }, (_, i) => Math.floor(used / size) + (i < used % size ? 1 : 0));
      const statMult = 1 + TW.RANKS.OVER_PT * Math.max(0, pts - maxPts);
      return { ranks, statMult };
    }

    function towerThemeAt(floor, weekKey = towerWeekKey()) {
      const V = TW.TYPES_ORDER;
      const tf = TW.THEME_FLOORS;
      const pairs = V.length / 2;
      const w = floor - 1;
      const cycle = Math.floor(w / (tf * pairs));
      const shuffled = towerShuffle(V, lcgRng(fnv32(`${weekKey}|${cycle}`)));
      const slot = Math.floor((w % (tf * pairs)) / tf);
      return [shuffled[2 * slot], shuffled[2 * slot + 1]];
    }

    const towerPoolCache = new Map();
    function towerPoolFor(themeTypes) {
      const maxDex = TW.MAX_DEX || 649;
      const k = themeTypes.join('|') + '|' + maxDex;
      if (towerPoolCache.has(k)) return towerPoolCache.get(k);
      const list = Object.values(DEX).filter((d) =>
        d.id <= maxDex &&
        !d.legend &&
        !d.baby &&
        d.types.some((t) => themeTypes.includes(t)) &&
        !(DATA.evolutions[d.id] || []).some((e) => e.to <= maxDex)
      );
      towerPoolCache.set(k, list);
      return list;
    }

    const towerSpecCache = new Map();
    function towerFloorSpec(floor, weekKey = towerWeekKey()) {
      const ck = `${weekKey}|${floor}`;
      if (towerSpecCache.has(ck)) return towerSpecCache.get(ck);
      const rng = lcgRng(fnv32(`${weekKey}|floor|${floor}`));
      const theme = towerThemeAt(floor, weekKey);
      const isBoss = floor % TW.BOSS_EVERY === 0;
      let pool = towerPoolFor(theme);
      if (isBoss) {
        const bstOf = (d) => d.stats.hp + d.stats.atk + d.stats.def + d.stats.spa + d.stats.spd + d.stats.spe;
        pool = [...pool].sort((a, b) => bstOf(b) - bstOf(a)).slice(0, TW.BOSS_TOP);
      }
      const picked = towerShuffle(pool, rng).slice(0, TW.SIZE);
      const lv = Math.min(TW.LEVEL_MAX, towerLevelOf(floor) + (isBoss ? TW.BOSS_LEVEL : 0));
      const { ranks, statMult } = towerRankSplit(towerRankPts(floor, isBoss), picked.length);
      const shinyCfg = TW.SHINY || { FLOORS: [201, 211, 221], STAT: 15 };
      const shinyCount = (shinyCfg.FLOORS || []).filter((fl) => floor >= fl).length;
      const shinyBonusPct = Number(shinyCfg.STAT) || 15;
      const spec = {
        floor,
        theme,
        isBoss,
        level: lv,
        statMult,
        enemies: picked.map((d, idx) => ({
          id: d.id,
          level: lv,
          rank: ranks[idx],
          statMult,
          shiny: idx < shinyCount,
          sb: idx < shinyCount ? shinyBonusPct : null,
        })),
      };
      if (towerSpecCache.size > 4000) towerSpecCache.clear();
      towerSpecCache.set(ck, spec);
      return spec;
    }

    function calcTowerRewards(clearedFloor) {
      const fl = Math.max(0, Math.floor(clearedFloor));
      const bossCount = Math.floor(fl / TW.BOSS_EVERY);
      const floorBp = fl * TW.BP_FLOOR + bossCount * TW.BP_BOSS;
      const steps = TW.STEPS;
      let stepBp = 0;
      const eggFloors = [];
      for (let f = steps.EVERY; f <= fl; f += steps.EVERY) {
        const isTop = steps.TOP && f >= steps.TOP.from;
        stepBp += (isTop ? steps.TOP.bp : steps.BP) * Math.round(f / steps.EVERY);
        if (steps.EGGS.includes(f)) eggFloors.push(f);
      }
      return {
        floorBp,
        stepBp,
        totalBp: floorBp + stepBp,
        eggs: eggFloors.length,
        eggFloors,
        hasFrame: fl >= steps.FRAME,
        hasGold: fl >= steps.GOLD,
      };
    }

    // 与游戏 a.Tower.re() + ve() + Q() 完全一致（v0.6.24+ isMine 支持 src，异色图鉴 0~+20% 在对战塔正常生效）：
    // 按 6 维属性总和降序，按 single || id 去重，多形态阿尔宙斯合并为 1 格 + 1 条血并保留全部已拥有石板形态
    function prepareTowerRoster(poolMons) {
      const list = [];
      const arceusForms = new Set();
      for (const m of poolMons || []) {
        if (!m || !DEX[m.id]) continue;
        if (DEX[m.id].single === 493 || m.id === 493) arceusForms.add(m.id);
        const lv = Math.min(m.level ?? 100, TW.LEVEL_MAX);
        const norm = { ...m, level: lv };
        const st = engine.statsOf(norm, null);
        const statTotal = st.hp + st.atk + st.def + st.spa + st.spd + st.spe;
        list.push({ mon: norm, statTotal });
      }
      list.sort((a, b) => b.statTotal - a.statTotal);
      const sortedArceusForms = [...arceusForms].sort((a, b) => a - b);
      const seen = new Set();
      const deduped = [];
      for (const item of list) {
        const key = DEX[item.mon.id]?.single || item.mon.id;
        if (seen.has(key)) continue;
        seen.add(key);
        if (key === 493 && sortedArceusForms.length > 1) {
          item.arceusForms = sortedArceusForms;
        }
        deduped.push(item);
      }
      return deduped;
    }

    // 1:1 复刻对战塔单层战斗（动态 6 宠窗口全箱补位 + v0.6.30 超等级保护替补 ABOVE + 30% 2v2 双打 + 实时阿尔宙斯切板 + autoSwitch + 多段攻击）
    function fightTowerFloor(allies, minLv, maxLv, enemies, rng) {
      const cn = C.ENEMY_DAMAGE.trainer ?? 0.9;
      const moveChance = ST.moveChance ?? 0.3;
      const resStep = ST.resist?.STEP ?? 0.6;
      const resFloor = ST.resist?.FLOOR ?? 0.25;
      const doubleChance = C.DOUBLE_CHANCE ?? CR?.DOUBLE_CHANCE ?? 0.3;
      const slots = (enemies.length >= 2 && rng() < doubleChance) ? 2 : 1;

      const stStat = (m, k) => {
        const fx = ST.fx.STAT[m.status];
        return fx && fx[0] === k ? fx[1] : 1;
      };
      const canGetSt = (def, st) => {
        const imm = ST.immune[st] || [];
        return st === 'confusion' ? !def.confused : (!def.status && !imm.some((t) => def.types.includes(t)));
      };
      const bestMv = (att, def, ignoreSt = false) => {
        const aAtk = att.st.atk * (ignoreSt ? 1 : stStat(att, 'atk'));
        const aSpa = att.st.spa * (ignoreSt ? 1 : stStat(att, 'spa'));
        const dDef = Math.max(1, def.st.def * (ignoreSt ? 1 : stStat(def, 'def')));
        const dSpd = Math.max(1, def.st.spd * (ignoreSt ? 1 : stStat(def, 'spd')));
        const lvTerm = 2 * att.level / 5 + 2;
        let best = null, bestSc = 0;
        for (let i = 0; i < att.dmg.length; i++) {
          const d = att.dmg[i];
          const eff = engine.typeEff(d.type, def.types);
          if (eff === 0) continue;
          const sc = (lvTerm * d.power * engine.selectPowerMult(d.key, att, def, ignoreSt) * (d.isPhys ? aAtk / dDef : aSpa / dSpd) / 50 + 2) * (d.acc / 100) * d.stab * eff;
          if (sc > bestSc) { bestSc = sc; best = d; }
        }
        return best || { key: 'struggle', type: 'normal', isPhys: true, power: 50, acc: 100, stab: 1, typeless: true };
      };
      const calcDmg = (att, def, mv, roll, crit, ignoreSt = false, powerOverride = null) => {
        const off = mv.isPhys ? att.st.atk * (ignoreSt ? 1 : stStat(att, 'atk')) : att.st.spa * (ignoreSt ? 1 : stStat(att, 'spa'));
        const defv = Math.max(1, mv.isPhys ? def.st.def * (ignoreSt ? 1 : stStat(def, 'def')) : def.st.spd * (ignoreSt ? 1 : stStat(def, 'spd')));
        const eff = mv.typeless ? 1 : engine.typeEff(mv.type, def.types);
        if (eff === 0) return 0;
        const pw = (powerOverride != null ? powerOverride : mv.power) * engine.powerCondMult(mv.key, att, def, ignoreSt);
        const base = (2 * att.level / 5 + 2) * pw * off / defv / 50 + 2;
        const lvGap = C.LEVEL_GAP ** (att.level - def.level);
        return Math.max(1, Math.floor(base * (mv.typeless ? 1 : mv.stab) * eff * lvGap * (crit ? C.CRIT_MULT : 1) * roll));
      };
      const rollHitPowers = (mv) => {
        if (mv.typeless) return null;
        const mh = C.MULTI_HIT?.[mv.key];
        if (mh == null) return null;
        const base = MOVES[mv.key]?.power || 0;
        if (Array.isArray(mh)) return mh;
        if (mh === '2-5') {
          let hits = 2;
          let r = rng();
          for (let i = 0; i < C.MULTI_HIT_ODDS.length && (r -= C.MULTI_HIT_ODDS[i]) > 0; i++) hits = i + 3;
          return Array(hits).fill(base);
        }
        return Array(mh).fill(base);
      };
      const pickKoMove = (att, def, isAlly) => {
        let best = null;
        for (let i = 0; i < att.dmg.length; i++) {
          const d = att.dmg[i];
          const minPw = C.MULTI_HIT?.[d.key] === '2-5' ? 2 * (MOVES[d.key]?.power || 0) : d.power;
          let dmg = calcDmg(att, def, d, 0.85, false, false, minPw);
          if (!isAlly && dmg > 0) dmg = Math.max(1, Math.round(dmg * cn));
          if (dmg >= def.hp) {
            if (!best || d.acc > best.acc || (d.acc === best.acc && d.power > best.power)) best = d;
          }
        }
        return best;
      };
      const pickStatusMv = (att, def) => {
        let picked = null;
        for (let i = 0; i < att.sts.length; i++) {
          const s = att.sts[i];
          if (canGetSt(def, s.status) && engine.typeEff(s.type, def.types, true) !== 0) picked = s;
        }
        return picked;
      };

      const matchupCache = new Map();
      const matchupScore = (ally, foe) => {
        const ck = `${ally.uid}|${ally.id}|${foe._idx}`;
        const hit = matchupCache.get(ck);
        if (hit !== undefined) return hit;
        const aMv = bestMv(ally, foe, true);
        const eMv = bestMv(foe, ally, true);
        const aDmg = calcDmg(ally, foe, aMv, 0.925, false, true) * (aMv.acc / 100);
        const eDmg = calcDmg(foe, ally, eMv, 0.925, false, true) * (eMv.acc / 100);
        const aHtk = aDmg > 0 ? Math.max(1, foe.maxHp / aDmg) : 1000;
        const eHtk = eDmg > 0 ? Math.max(1, ally.maxHp / eDmg) : 1000;
        const val = Math.log2(eHtk / aHtk);
        matchupCache.set(ck, val);
        return val;
      };

      const switchArceusInWindow = (windowAllies, onFieldFoes) => {
        if (!onFieldFoes.length) return;
        for (let i = 0; i < windowAllies.length; i++) {
          const ally = windowAllies[i];
          const forms = ally._arceusForms;
          if (!forms || forms.length <= 1) continue;
          const evalForm = (fid) => {
            const cand = fid === ally.id ? ally : createPersistentAlly({ ...ally._srcMon, id: fid });
            let sum = 0;
            for (let e = 0; e < onFieldFoes.length; e++) {
              const foe = onFieldFoes[e];
              const aMv = bestMv(cand, foe, true);
              const eMv = bestMv(foe, cand, true);
              const aDmg = calcDmg(cand, foe, aMv, 0.925, false, true) * (aMv.acc / 100);
              const eDmg = calcDmg(foe, cand, eMv, 0.925, false, true) * (eMv.acc / 100);
              const aHtk = aDmg > 0 ? Math.max(1, foe.maxHp / aDmg) : 1000;
              const eHtk = eDmg > 0 ? Math.max(1, cand.maxHp / eDmg) : 1000;
              sum += Math.log2(eHtk / aHtk);
            }
            return sum / onFieldFoes.length + (fid === ally.id ? 0.05 : 0);
          };
          let bestId = ally.id;
          let bestVal = evalForm(ally.id);
          for (let f = 0; f < forms.length; f++) {
            const fid = forms[f];
            if (fid === ally.id || !DEX[fid]) continue;
            const v = evalForm(fid);
            if (v > bestVal) { bestVal = v; bestId = fid; }
          }
          if (bestId !== ally.id) {
            const next = createPersistentAlly({ ...ally._srcMon, id: bestId });
            ally.id = bestId;
            ally.types = next.types;
            ally.st = next.st;
            ally.dmg = next.dmg;
            ally.sts = next.sts;
          }
        }
      };

      // 动态获取当前仍在场且满足等级的前 6 只合格宝可梦（1:1 复刻 v0.6.30 a.Tower.L()：
      // 优先派 minLv <= level <= maxLv 的同档位宠，超过 maxLv = foeLv + ABOVE 的主力暂留后备席防前期吃异常；
      // 同档位不足 6 只时，超等级宠按等级升序 → 面板升序补位）
      const getWindow = () => {
        const inBand = [];
        const over = [];
        for (let i = 0; i < allies.length; i++) {
          const a = allies[i];
          if (a.hp <= 0 || a.level < minLv) continue;
          if (a.level <= maxLv) {
            inBand.push(a);
            if (inBand.length >= C.TEAM_SIZE) return inBand;
          } else {
            over.push(a);
          }
        }
        if (over.length) {
          over.sort((a, b) => (a.level - b.level) || (a._statTotal - b._statTotal));
          for (let i = 0; i < over.length && inBand.length < C.TEAM_SIZE; i++) {
            inBand.push(over[i]);
          }
        }
        return inBand;
      };

      for (let i = 0; i < enemies.length; i++) enemies[i]._idx = i;

      const activeAllies = [];
      const activeFoes = [];
      let queue = [];
      const participated = new Set();

      const fillSlots = (arr, desired, maxSlots, isAllySide) => {
        let changed = false;
        for (let s = 0; s < maxSlots; s++) {
          const cur = arr[s];
          if (cur && cur.hp > 0 && desired.includes(cur)) continue;
          const next = desired.find((x) => !arr.includes(x)) || null;
          if (next || cur) {
            if (isAllySide && cur) cur.confused = 0;
            arr[s] = next;
            changed = true;
          }
        }
        while (arr.length && !arr[arr.length - 1]) arr.pop();
        return changed;
      };

      const sendIn = () => {
        const aliveFoes = enemies.filter((e) => e.hp > 0);
        const wantFoes = aliveFoes.slice(0, slots);
        const win = getWindow();
        if (!win.length || !wantFoes.length) {
          activeAllies.length = 0;
          activeFoes.length = 0;
          return;
        }
        switchArceusInWindow(win, wantFoes);
        const rankedWin = win.map((a, idx) => {
          let sum = 0;
          for (let e = 0; e < wantFoes.length; e++) sum += matchupScore(a, wantFoes[e]);
          return { a, idx, sc: sum / wantFoes.length + (activeAllies.includes(a) ? 0.1 : 0) };
        }).sort((x, y) => (y.sc - x.sc) || (x.idx - y.idx));
        const wantAllies = rankedWin.slice(0, slots).map((x) => x.a);
        const c1 = fillSlots(activeAllies, wantAllies, slots, true);
        const c2 = fillSlots(activeFoes, wantFoes, slots, false);
        for (const a of activeAllies) if (a) participated.add(a);
        if (c1 || c2) {
          queue = queue.filter((q) => (q.isAlly ? activeAllies.includes(q.mon) : activeFoes.includes(q.mon)));
        }
      };

      const buildQueue = () => {
        const list = [];
        for (let i = 0; i < activeAllies.length; i++) {
          const a = activeAllies[i];
          if (a && a.hp > 0) list.push({ isAlly: true, mon: a, spe: a.st.spe * (a.status === 'paralysis' ? 0.25 : 1) });
        }
        for (let i = 0; i < activeFoes.length; i++) {
          const f = activeFoes[i];
          if (f && f.hp > 0) list.push({ isAlly: false, mon: f, spe: f.st.spe * (f.status === 'paralysis' ? 0.25 : 1) });
        }
        list.sort((x, y) => (y.spe - x.spe) || (rng() - 0.5));
        queue = list;
      };

      const pickAllyTarget = (att, foes) => {
        if (foes.length === 1) return foes[0];
        let best = foes[0], bestSc = -1;
        for (let i = 0; i < foes.length; i++) {
          const f = foes[i];
          const mv = bestMv(att, f, false);
          const eff = mv.typeless ? 1 : engine.typeEff(mv.type, f.types);
          const sc = Math.max(0, mv.power) * eff / Math.max(1, f.hp) * (0.95 + rng() * 0.1);
          if (sc > bestSc) { bestSc = sc; best = f; }
        }
        return best;
      };

      const missPity = new WeakSet();
      const srCount = new WeakMap();
      const resistMult = (def, st) => {
        if (!RESIST_ON.has(st)) return 1;
        const c = srCount.get(def) || 0;
        return Math.max(resFloor, resStep ** c);
      };
      const applySt = (def, st) => {
        if (st === 'confusion') {
          def.confused = 2 + Math.floor(rng() * 4);
        } else {
          def.status = st;
          def.bit = 0;
          if (st === 'sleep') def.sleep = 1 + Math.floor(rng() * 3);
          if (RESIST_ON.has(st)) srCount.set(def, (srCount.get(def) || 0) + 1);
        }
      };

      sendIn();
      if (!activeAllies.length) return { won: false, participated };
      buildQueue();

      let turn = 0;
      let calm = 0;

      while (true) {
        if (!enemies.some((e) => e.hp > 0)) return { won: true, participated };
        if (!getWindow().length) return { won: false, participated };

        if (!queue.length) {
          turn++;
          if (++calm > C.STALL_ROUNDS || turn > C.MAX_ROUNDS) {
            // 1:1 复刻 v0.6.30 僵局残血比：含已倒下席位（按满编 6 槽折算）
            const w = getWindow();
            const wMax = w.reduce((s, m) => s + m.maxHp, 0);
            const aDen = wMax * Math.max(C.TEAM_SIZE, w.length) / Math.max(1, w.length);
            const aRatio = w.reduce((s, m) => s + Math.max(0, m.hp), 0) / Math.max(1, aDen);
            const eRatio = enemies.reduce((s, m) => s + Math.max(0, m.hp), 0) / Math.max(1, enemies.reduce((s, m) => s + m.maxHp, 0));
            return { won: aRatio > eRatio, participated };
          }
          sendIn();
          if (!activeAllies.length || !activeFoes.length) {
            return { won: !enemies.some((e) => e.hp > 0), participated };
          }
          buildQueue();
        }

        const actor = queue.shift();
        if (!actor) continue;
        const { isAlly, mon: att } = actor;
        if (att.hp <= 0 || !(isAlly ? activeAllies.includes(att) : activeFoes.includes(att))) continue;

        const targets = (isAlly ? activeFoes : activeAllies).filter((x) => x && x.hp > 0);
        if (!targets.length) { sendIn(); continue; }

        // Pre-turn status
        let skip = false;
        if (att.status === 'sleep') {
          if (att.sleep > 0) { att.sleep--; skip = true; }
          else att.status = null;
        } else if (att.status === 'freeze') {
          if (rng() >= ST.thaw) skip = true;
          else att.status = null;
        } else if (att.status === 'paralysis') {
          att.bit++;
          if (rng() < ST.fullPara) skip = true;
        }
        if (!skip && att.confused > 0) {
          if (--att.confused <= 0) att.confused = 0;
          else if (rng() < ST.confSelfHit) {
            const selfD = Math.max(1, Math.floor((2 * att.level / 5 + 2) * 40 * att.st.atk / att.st.def / 50 + 2));
            att.hp = Math.max(0, att.hp - selfD);
            calm = 0;
            skip = true;
          }
        }

        let targetDied = false;
        if (!skip && att.hp > 0) {
          const def = isAlly ? pickAllyTarget(att, targets) : targets[Math.floor(rng() * targets.length)];
          const koMv = pickKoMove(att, def, isAlly);
          const stMv = !koMv ? pickStatusMv(att, def) : null;
          let didStatusMove = false;
          if (stMv) {
            const fallbackMv = bestMv(att, def, false);
            if (rng() < moveChance || fallbackMv.typeless) {
              didStatusMove = true;
              if (engine.typeEff(stMv.type, def.types, true) !== 0 &&
                  rng() * 100 < stMv.chance * resistMult(def, stMv.status)) {
                applySt(def, stMv.status);
                calm = 0;
              }
            }
          }

          if (!didStatusMove) {
            const mv = koMv || bestMv(att, def, false);
            let miss = false;
            if (missPity.has(att)) missPity.delete(att);
            else if (rng() * 100 > mv.acc) { missPity.add(att); miss = true; }

            if (!miss) {
              const hpws = rollHitPowers(mv);
              const prevDefHp = def.hp;
              let dmg = 0;
              if (hpws) {
                let rem = def.hp;
                for (let h = 0; h < hpws.length && rem > 0; h++) {
                  const cr = rng() < C.CRIT_CHANCE;
                  let d = calcDmg(att, def, mv, 0.85 + rng() * 0.15, cr, false, hpws[h]);
                  if (!isAlly && d > 0) d = Math.max(1, Math.round(d * cn));
                  dmg += d;
                  rem -= d;
                }
              } else {
                const crit = rng() < C.CRIT_CHANCE;
                dmg = calcDmg(att, def, mv, 0.85 + rng() * 0.15, crit, false);
                if (!isAlly && dmg > 0) dmg = Math.max(1, Math.round(dmg * cn));
              }
              if (dmg > 0) {
                def.hp = Math.max(0, def.hp - dmg);
                calm = 0;
                const drainRate = C.DRAIN?.[mv.key];
                if (drainRate && att.hp > 0) {
                  const dealt = Math.min(dmg, prevDefHp);
                  if (dealt > 0) {
                    const heal = Math.min(att.maxHp - att.hp, Math.max(1, Math.ceil(att.maxHp * drainRate)));
                    if (heal > 0) att.hp += heal;
                  }
                }
                if (def.hp <= 0) {
                  targetDied = true;
                } else {
                  if (def.status === 'freeze' && mv.type === 'fire') def.status = null;
                  if (ST.moves[mv.key]) {
                    const row = ST.moves[mv.key];
                    const st = row[0] === 'tri' ? ['burn', 'paralysis', 'freeze'][Math.floor(rng() * 3)] : row[0];
                    if (canGetSt(def, st) && rng() * 100 < Math.min(row[1], capOfKey(mv.key)) * resistMult(def, st)) {
                      applySt(def, st);
                    }
                  }
                }
              }
            }
          }
        }

        if (!enemies.some((e) => e.hp > 0)) return { won: true, participated };
        if (!getWindow().length) return { won: false, participated };

        // Post-turn status
        let attDied = att.hp <= 0;
        if (!attDied) {
          if (att.status === 'paralysis' && att.bit >= ST.fx.PARA_TURNS) {
            att.status = null; att.bit = 0;
          } else if (att.status === 'burn' || att.status === 'poison') {
            const dot = Math.max(1, Math.floor(att.maxHp / 8));
            att.hp = Math.max(0, att.hp - dot);
            calm = 0;
            att.bit++;
            if (att.hp <= 0) attDied = true;
            else if (att.bit >= ST.fx.DOT_TURNS) { att.status = null; att.bit = 0; }
          }
        }

        if (!enemies.some((e) => e.hp > 0)) return { won: true, participated };
        if (!getWindow().length) return { won: false, participated };

        if (targetDied || attDied) {
          sendIn();
        }
      }
    }

    function simulateTowerRun(poolMons, options = {}) {
      const weekKey = options.weekKey || towerWeekKey();
      const maxFloor = options.maxFloor || 260;
      const rng = options.rng || Math.random;
      const rosterItems = options.preparedRoster || prepareTowerRoster(poolMons);
      if (!rosterItems.length) {
        return { floors: 0, rewards: calcTowerRewards(0), koCount: 0, aliveLeft: 0, totalRoster: 0, failFloor: 1, failTheme: towerThemeAt(1, weekKey), failBoss: false, failEnemies: [], contrib: [] };
      }

      const allies = rosterItems.map((it) => {
        const a = createPersistentAlly(it.mon);
        a._srcMon = it.mon;
        a._arceusForms = it.arceusForms || null;
        a._statTotal = it.statTotal;
        a._floorsWon = 0;
        a._koFloor = 0;
        return a;
      });

      let cleared = 0;
      let failFloor = 0;
      let failTheme = null;
      let failBoss = false;
      let failEnemies = [];

      for (let fl = 1; fl <= maxFloor; fl++) {
        const foeLv = towerLevelOf(fl);
        const minLv = foeLv - TW.MARGIN;
        const maxLv = TW.ABOVE == null ? Infinity : foeLv + TW.ABOVE;
        // 清理每层开战前混乱状态，并检查是否还有任何合格存活宝可梦
        let hasAny = false;
        for (let i = 0; i < allies.length; i++) {
          allies[i].confused = 0;
          if (!hasAny && allies[i].hp > 0 && allies[i].level >= minLv) hasAny = true;
        }
        if (!hasAny) {
          const sp = towerFloorSpec(fl, weekKey);
          failFloor = fl; failTheme = sp.theme; failBoss = sp.isBoss; failEnemies = sp.enemies.map((e) => e.id);
          break;
        }

        const spec = towerFloorSpec(fl, weekKey);
        const enemies = spec.enemies.map((e) => createTrainerEnemy(e.id, e.level, e.rank, e.statMult, !!e.shiny, e.sb));
        const preHpMap = new Map();
        for (let i = 0; i < allies.length; i++) {
          if (allies[i].hp > 0) preHpMap.set(allies[i], allies[i].hp);
        }

        const { won, participated } = fightTowerFloor(allies, minLv, maxLv, enemies, rng);

        for (const a of participated) {
          const prevHp = preHpMap.get(a) || 0;
          if (a.hp <= 0 && prevHp > 0) a._koFloor = fl;
          else if (won && a.hp < prevHp) a._floorsWon++;
          else if (won) a._floorsWon += 0.5;
        }

        if (!won) {
          failFloor = fl; failTheme = spec.theme; failBoss = spec.isBoss; failEnemies = spec.enemies.map((e) => e.id);
          break;
        }
        cleared = fl;
      }

      let koCount = 0, aliveLeft = 0;
      for (const a of allies) {
        if (a.hp <= 0) koCount++;
        else aliveLeft++;
      }

      return {
        floors: cleared,
        rewards: calcTowerRewards(cleared),
        koCount,
        aliveLeft,
        totalRoster: allies.length,
        failFloor,
        failTheme,
        failBoss,
        failEnemies,
        allies,
      };
    }

    function evaluateTowerBox(poolMons, options = {}) {
      const runs = options.runs || 8;
      const seed = options.seed || 9301;
      const weekMode = options.weekMode || 'week'; // 'week' | 'multi-week'
      const baseWeekKey = options.weekKey || towerWeekKey();
      const baseMs = Date.parse(baseWeekKey + 'T00:00:00Z') || Date.now();
      const rng = engine.createRng(seed);
      const preparedRoster = prepareTowerRoster(poolMons);

      let sumFloor = 0, sumBp = 0, sumEggs = 0;
      for (let r = 0; r < runs; r++) {
        const wk = weekMode === 'multi-week' ? towerWeekKey(baseMs - r * 7 * 864e5) : baseWeekKey;
        const res = simulateTowerRun(poolMons, { weekKey: wk, rng, preparedRoster });
        sumFloor += res.floors;
        sumBp += res.rewards.totalBp;
        sumEggs += res.rewards.eggs;
      }
      return {
        avgFloor: sumFloor / Math.max(1, runs),
        avgTotalBp: sumBp / Math.max(1, runs),
        avgEggs: sumEggs / Math.max(1, runs),
        rosterCount: preparedRoster.length,
      };
    }

    async function simulateTowerCustomAsync(poolMons, options = {}) {
      const yieldTick = () => new Promise((r) => setTimeout(r, 0));
      const runs = Math.max(5, Math.min(200, options.runs || 30));
      const seed = options.seed || 202615;
      const weekMode = options.weekMode || 'week'; // 'week' | 'multi-week'
      const baseWeekKey = options.weekKey || towerWeekKey();
      const baseMs = Date.parse(baseWeekKey + 'T00:00:00Z') || Date.now();
      const onProgress = options.onProgress || (() => {});
      const isCancelled = options.isCancelled || (() => false);
      const rng = engine.createRng(seed);

      const preparedRoster = prepareTowerRoster(poolMons);
      const lv90Count = preparedRoster.filter((x) => x.mon.level >= 90).length;
      const floors = [];
      let sumFloor = 0, sumBp = 0, sumFloorBp = 0, sumStepBp = 0, sumEggs = 0, sumKo = 0;
      let reach80 = 0, reach100 = 0, reach150 = 0, reach200 = 0;
      const failBandMap = new Map();
      const mvpMap = new Map();
      const chunk = 5;

      for (let r = 0; r < runs; r++) {
        if (isCancelled()) return null;
        const wk = weekMode === 'multi-week' ? towerWeekKey(baseMs - r * 7 * 864e5) : baseWeekKey;
        const res = simulateTowerRun(poolMons, { weekKey: wk, rng, preparedRoster });
        floors.push(res.floors);
        sumFloor += res.floors;
        sumBp += res.rewards.totalBp;
        sumFloorBp += res.rewards.floorBp;
        sumStepBp += res.rewards.stepBp;
        sumEggs += res.rewards.eggs;
        sumKo += res.koCount;
        if (res.floors >= 80) reach80++;
        if (res.floors >= 100) reach100++;
        if (res.floors >= 150) reach150++;
        if (res.floors >= 200) reach200++;

        if (res.failFloor > 0) {
          const bandStart = Math.floor((res.failFloor - 1) / 10) * 10 + 1;
          const fk = `${bandStart}-${bandStart + 9}:${(res.failTheme || []).join('/')}`;
          const prev = failBandMap.get(fk) || { band: `${bandStart}～${bandStart + 9}F`, theme: res.failTheme || [], count: 0, bossFails: 0 };
          prev.count++;
          if (res.failBoss) prev.bossFails++;
          failBandMap.set(fk, prev);
        }
        for (const a of res.allies || []) {
          if (a._floorsWon <= 0 && a._koFloor <= 0) continue;
          const prev = mvpMap.get(a.uid) || { id: a.id, uid: a.uid, level: a.level, rank: a.rank, shiny: a.shiny, statTotal: a._statTotal, score: 0, koFloorSum: 0, koCnt: 0 };
          prev.score += a._floorsWon + (a._koFloor > 0 ? 1 : 0);
          if (a._koFloor > 0) { prev.koFloorSum += a._koFloor; prev.koCnt++; }
          mvpMap.set(a.uid, prev);
        }

        if ((r + 1) % chunk === 0 || r === runs - 1) {
          onProgress(Math.round(((r + 1) / runs) * 100), `正在模拟对战塔第 ${r + 1}/${runs} 场…`);
          await yieldTick();
        }
      }

      floors.sort((a, b) => a - b);
      const n = floors.length;
      const pctAt = (p) => floors[Math.min(n - 1, Math.max(0, Math.floor((n - 1) * p)))];
      const medianFloor = n % 2 === 1 ? floors[(n - 1) >> 1] : (floors[(n >> 1) - 1] + floors[n >> 1]) / 2;

      const bucketDefs = [
        { label: '<80F', test: (f) => f < 80 },
        { label: '80~99F', test: (f) => f >= 80 && f < 100 },
        { label: '100~149F', test: (f) => f >= 100 && f < 150 },
        { label: '150~199F', test: (f) => f >= 150 && f < 200 },
        { label: '200F+', test: (f) => f >= 200 },
      ];
      const weekThemes = [];
      for (let f = 1; f <= 200; f += 10) {
        weekThemes.push({ from: f, to: f + 9, theme: towerThemeAt(f, baseWeekKey) });
      }

      return {
        runs: n,
        weekMode,
        weekKey: baseWeekKey,
        rosterCount: preparedRoster.length,
        lv90Count,
        medianFloor,
        avgFloor: sumFloor / n,
        minFloor: floors[0] || 0,
        maxFloor: floors[n - 1] || 0,
        p25Floor: pctAt(0.25),
        p75Floor: pctAt(0.75),
        avgTotalBp: sumBp / n,
        avgFloorBp: sumFloorBp / n,
        avgStepBp: sumStepBp / n,
        avgEggs: sumEggs / n,
        avgKoCount: sumKo / n,
        reach80Rate: reach80 / n,
        reach100Rate: reach100 / n,
        reach150Rate: reach150 / n,
        reach200Rate: reach200 / n,
        buckets: bucketDefs.map((b) => {
          const cnt = floors.filter(b.test).length;
          return { label: b.label, count: cnt, pct: cnt / n };
        }),
        topFailBands: [...failBandMap.values()].sort((a, b) => b.count - a.count).slice(0, 6).map((x) => ({
          ...x,
          pct: x.count / n,
        })),
        topMvps: [...mvpMap.values()].sort((a, b) => b.score - a.score).slice(0, 12).map((x) => ({
          ...x,
          avgContrib: x.score / n,
          avgKoFloor: x.koCnt ? x.koFloorSum / x.koCnt : 0,
        })),
        rosterPreview: preparedRoster.slice(0, 18).map((x) => x.mon),
        weekThemes,
      };
    }

    // 1:1 复刻游戏 a.Underground 的每日刷新（Europe/Paris 日历）与不可出战判定
    const parisDateFmt = typeof Intl !== 'undefined' && Intl.DateTimeFormat
      ? new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Europe/Paris',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        })
      : null;

    function getParisToday(now = Date.now()) {
      const d = now instanceof Date ? now : new Date(now);
      if (parisDateFmt) {
        const parts = Object.fromEntries(parisDateFmt.formatToParts(d).map((p) => [p.type, p.value]));
        if (parts.year && parts.month && parts.day) {
          return `${parts.year}-${parts.month}-${parts.day}`;
        }
      }
      return d.toISOString().slice(0, 10);
    }

    function getUndergroundSaveStatus(saveRaw, now = Date.now()) {
      const todayParis = getParisToday(now);
      if (!saveRaw || typeof saveRaw !== 'object') {
        return {
          hasSave: false,
          todayParis,
          saveDay: null,
          isToday: false,
          extraSlots: 0,
          totalBays: 1,
          dailyMax: 10,
          sentToday: 0,
          remainingRuns: 10,
          usedTodaySet: new Set(),
          inFlightSet: new Set(),
          inCandySet: new Set(),
          blockedSet: new Set(),
          openWaitingThemes: [],
          inFlightThemes: [],
          activeThemes: [],
          slots: [],
        };
      }
      const ug = (saveRaw.under && typeof saveRaw.under === 'object' && !Array.isArray(saveRaw.under)) ? saveRaw.under : {};
      const saveDay = typeof ug.day === 'string' ? ug.day : null;
      const isToday = saveDay === todayParis;

      const perDay = Number(U.PER_DAY) || 8;
      const perBought = Array.isArray(U.PER_BOUGHT) && U.PER_BOUGHT.length ? U.PER_BOUGHT : [1, 1, 0];
      const baseSlots = Number(U.SLOTS) || 1;
      const extraSlots = Math.min(perBought.length, Math.max(0, Number(ug.extra) || 0));
      const slots = Array.isArray(ug.slots) ? ug.slots : [];
      const totalBays = Math.max(baseSlots + extraSlots, slots.length);
      const dailyMax = perDay + perBought.slice(0, extraSlots).reduce((a, b) => a + b, 0);
      const sentToday = isToday ? Math.max(0, Number(ug.sent) || 0) : 0;
      const remainingRuns = Math.max(0, dailyMax - sentToday);

      const usedTodaySet = new Set();
      if (isToday && ug.used && typeof ug.used === 'object') {
        for (const [uid, flag] of Object.entries(ug.used)) {
          if (flag) usedTodaySet.add(uid);
        }
      }

      const inFlightSet = new Set();
      const busyBays = new Set();
      const inFlightThemes = [];
      for (const sl of slots) {
        if (!sl || typeof sl !== 'object') continue;
        if (sl.bay != null) busyBays.add(Number(sl.bay));
        if (typeof sl.theme === 'string' && sl.theme) inFlightThemes.push(sl.theme);
        if (Array.isArray(sl.team)) {
          for (const uid of sl.team) if (uid) inFlightSet.add(uid);
        }
        if (Array.isArray(sl.mons)) {
          for (const m of sl.mons) if (m?.uid) inFlightSet.add(m.uid);
        }
      }

      const inCandySet = new Set();
      const candyMons = saveRaw.candyRun?.run?.mons;
      if (Array.isArray(candyMons)) {
        for (const m of candyMons) {
          if (m?.src) inCandySet.add(m.src);
        }
      }

      const blockedSet = new Set([...usedTodaySet, ...inFlightSet, ...inCandySet]);

      // 当前空闲待派坑位（under.next 中未被 slots 占用的 bay）优先排在最前面
      const openWaitingThemes = [];
      if (ug.next && typeof ug.next === 'object') {
        for (let bay = 0; bay < totalBays; bay++) {
          if (busyBays.has(bay)) continue;
          const tk = ug.next[bay] ?? ug.next[String(bay)];
          if (typeof tk === 'string' && tk && !openWaitingThemes.includes(tk)) {
            openWaitingThemes.push(tk);
          }
        }
      }
      const dedupInFlight = [...new Set(inFlightThemes)];
      const activeThemes = [...new Set([...openWaitingThemes, ...dedupInFlight])];

      return {
        hasSave: true,
        todayParis,
        saveDay,
        isToday,
        extraSlots,
        totalBays,
        dailyMax,
        sentToday,
        remainingRuns,
        usedTodaySet,
        inFlightSet,
        inCandySet,
        blockedSet,
        openWaitingThemes,
        inFlightThemes: dedupInFlight,
        activeThemes,
        slots,
      };
    }

    return {
      fnv32,
      lcgRng,
      bestMoveAgainst,
      blocStepName,
      blocBossAt,
      simulateBlocBoss,
      evaluateBlocBossTeam,
      scoreMonForBlocBoss,
      recommendBlocBossTeam,
      getParisToday,
      getUndergroundSaveStatus,
      underLevelOf,
      underStatMult,
      calcUndergroundLoot,
      simulateUndergroundRun,
      evaluateUndergroundTeam,
      simulateUndergroundCustomAsync,
      scoreMonForUnderground,
      buildUndergroundUpgradePool,
      findUndergroundRecordTeamAsync,
      recommendUndergroundTeams,
      recommendUndergroundDailyPlanAsync,
      candyLevelOf,
      candyRankOf,
      candyStatMultOf,
      calcCandyRewards,
      simulateCandyRun,
      evaluateCandyTeam,
      simulateCandyCustomAsync,
      scoreMonForCandy,
      recommendCandyTeam,
      towerWeekKey,
      towerLevelOf,
      towerRankPts,
      towerThemeAt,
      towerFloorSpec,
      calcTowerRewards,
      prepareTowerRoster,
      simulateTowerRun,
      evaluateTowerBox,
      simulateTowerCustomAsync,
    };
  }

  return { createModes };
});
