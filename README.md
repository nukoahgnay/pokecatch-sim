# Poké'Catch 1:1 战斗模拟 & 配队搜索器

👉 **在线直接使用**：**https://nukoahgnay.github.io/pokecatch-sim/**

面向 [Poké'Catch](https://pokecatch-online.app/) 的纯前端静态战斗模拟器与自动配队工具。所有存档解析、蒙特卡洛模拟与配队搜索均在浏览器本地完成，**零上传、零插件注入、零页面接触**。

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

## 自动追更 & 本地开发

本仓库已配置 GitHub Actions 定时检查官网 `boot.js`，当 `pokecatch-online.app` 发布新版时会自动同步数据、通过 1:1 战斗校验并重新构建部署。

本地开发或手动同步（需要 Node.js 18+，零第三方依赖）：

```powershell
# 检查官网更新；若有新版则同步 src/game-data.json 并重新打包 index.html
npm run sync

# 修改 src/ 后重新打包单文件 index.html
npm run build

# 与官网真实战斗引擎做同随机种子 1:1 逐数值交叉校验（首次需先执行 npm run sync:force）
npm run verify
```

## 免责声明 & 协议

- 本项目为社区非官方开源辅助计算工具，采用 [MIT License](./LICENSE) 开源。
- 工具仅在浏览器本地读取玩家主动复制的存档文本进行离线模拟，**不修改游戏数据、不注入游戏页面、不上传任何存档信息**。
- 本项目与 Poké'Catch 官方及 Nintendo / Creatures Inc. / GAME FREAK Inc. / The Pokémon Company 无任何关联。
