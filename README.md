# Poké'Catch 1:1 战斗模拟 & 配队搜索器

面向 [Poké'Catch](https://pokecatch-online.app/) 的纯前端静态战斗模拟器与自动配队工具（已同步至 **v0.6.22**），所有模拟与存档解析均在浏览器本地完成，不上传任何存档数据。

## 支持功能

- **神兽 & 精英 I～V / 异色 ✦ / 周二传说 Mega Raid**（全部 76 个 Boss）：1:1 复刻气场 Aura、精英超阶 1/10 折算、地区异色图鉴 `+0%~+20%`、天气/昼夜、怒气反击与爆发、异常抗性与灼毒分母。
- **6 大地区精英联盟（Ligue Élite）**：1:1 复刻室内机制、`autoSwitch` 智能换宠、N 昼夜变阵。
- **多模式模拟**：地下通道 1000F（含 `FOE_RANKS` / `EXTRA_FIGHTS` / 超级晶洞）、糖果工厂、方块首领、对战塔。
- **自动高胜率配队搜索 & 养成 ROI 建议**：支持导入自己的存档（兼容 SaveWire `fmt:2`），或直接用全图鉴模板测算。

## 使用方法

1. **在线打开**（GitHub Pages 部署后直接访问链接）或**下载单文件 `index.html` 双击打开**。
2. 点击顶部 **导入存档**：
   - 方法 A：游戏内设置导出 `.json` 存档文件，拖入或粘贴即可。
   - 方法 B：在游戏页按 `F12` → Console 输入 `copy(localStorage.getItem('gachamon-save-v1'))` 回车，再粘贴到弹窗里。
   - 不导入存档也可以直接用「全图鉴 / 手动自选」体验。

## 同步官网更新 & 本地构建

当 `pokecatch-online.app` 更新版本时，在本地目录执行（需要 Node.js 18+）：

```powershell
node sync-data.mjs
node build.mjs
```

即可从官网最新构建同步图鉴、技能、Boss/精英/地下/活动配置到 `src/game-data.json`，并重新打包生成单文件 `index.html`。
