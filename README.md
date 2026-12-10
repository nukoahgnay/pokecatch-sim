# Poké'Catch 1:1 战斗模拟 & 配队搜索器

👉 **在线直接使用**：**https://nukoahgnay.github.io/pokecatch-sim/**

面向 [Poké'Catch](https://pokecatch-online.app/) 的纯前端静态战斗模拟器与自动配队工具（已同步至 **v0.6.22**）。所有存档解析、蒙特卡洛模拟与配队搜索均在浏览器本地完成，**零上传、零插件注入、零页面接触**。

## 支持功能

- **神兽 & 精英 I～V / 异色 ✦ / 周二传说 Mega Raid**（全部 76 个 Boss）：1:1 复刻普通战气场 Aura、精英超阶 1/10 折算、地区异色图鉴 `+0%~+20%`、天气/昼夜、怒气反击与爆发、异常抗性与灼毒分母。
- **6 大地区精英联盟（Ligue Élite）**：1:1 复刻室内机制、`autoSwitch` 智能换宠、N 昼夜变阵。
- **多模式模拟**：地下通道 1000F（含 `FOE_RANKS` / `EXTRA_FIGHTS` / 超级晶洞）、糖果工厂、方块首领、对战塔。
- **自动高胜率配队搜索 & 养成 ROI 建议**：支持导入自己的存档（兼容 SaveWire `fmt:2` 压缩格式），或直接用示例盒子 / 全图鉴模板测算。

## 使用方法

1. 直接打开在线地址 **https://nukoahgnay.github.io/pokecatch-sim/**（或下载本仓库单文件 `index.html` 本地双击打开）。
2. **导入存档**（与页面内「导入 / 书签教程」弹窗一致）：
   - **方法 A（推荐，2 秒一键同步）**：点击模拟器右上角 **导入 / 书签教程** → 将蓝色按钮 **「📋 复制PC存档（拖我到书签栏）」** 拖到浏览器书签栏 → 切到 `pokecatch-online.app` 游戏页点一下该书签 → 回到模拟器直接按 `Ctrl+V`（或点顶部 **📋 一键剪贴板导入**）。存档会自动记忆在本地浏览器，刷新不丢失。
   - **方法 B（备用：F12 控制台）**：在游戏页按 `F12` → 切到 Console 输入 `copy(localStorage.getItem('gachamon-save-v1'))` 回车 → 切回模拟器按 `Ctrl+V` 即可导入（也支持在弹窗里粘贴 JSON 文本或拖入本地备份的 `.json` 文件）。
   - **免导入体验**：也可点导入弹窗左下角 **载入示例 60 宠测试盒子**，或直接切到「手动自选 / 全图鉴」体验。

## 同步官网更新 & 本地构建

当 `pokecatch-online.app` 更新版本时，在本地目录执行（需要 Node.js 18+）：

```powershell
node sync-data.mjs --build
```

脚本会轻量检查官网 `boot.js`，检测到新版本时自动拉取最新数据更新 `src/game-data.json` 并重新打包单文件 `index.html`。
