# Piano Falls

一个**直接读 MuseScore 工程文件**（`.mscz` / `.mscx`）、用**本机 MuseScore 渲染原谱音频**、
让画面和声音来自同一个播放引擎的钢琴瀑布流播放器。零构建，浏览器里跑。

![截图](docs/screenshot.png)

它不是"又一个 MIDI 可视化"：走 MIDI 会把**乐器归属、谱表归属、左右手**丢掉，
而这正是"只画钢琴"、"两只手分开开关"、"小提琴单独一个指板窗格"的依据。

---

## 快速开始

**Windows（不用装任何东西）**

1. 装 [MuseScore 4](https://musescore.org/)（只有渲染音频/分轨要用；没有它也能跑，会退化成合成钢琴）
2. 双击 `启动 Piano Falls.cmd`
3. 浏览器打开 <http://127.0.0.1:8765/>，把 `.mscz` 拖进去

**任意平台（需要 Node 18+）**

```bash
npm start          # = node serve.mjs --open
```

`MuseScore` 不在默认位置时用环境变量指过去：

```bash
MUSESCORE_BIN="/path/to/mscore" node serve.mjs
PORT=9000 node serve.mjs
```

## 用法

| 操作 | 效果 |
|---|---|
| 空格 | 播放 / 暂停 |
| ← / → | ±5 秒（按住 Shift 是 ±1 秒） |
| ↑ / ↓ | 下落时长（音符从顶部落到琴键的时间） |
| Home | 回到开头 |
| 拖 `.mscz` / `.mid` 到窗口 | 载入乐谱 |

控制栏：播放、停止、示例、载入、3D、乐谱信息、分栏、并排、网格、窗格、声部、缓存；
底部是下落时长、音画偏移、音量、速度（0.25×–2.0×，**变速不变调**）。

## 做了什么

- **`.mscz` 直读**：zip → `.mscx` → 自己写的 XML 解析（无第三方依赖），保留乐器/谱表/声部归属
- **原谱音色**：调本机 MuseScore 命令行渲染 mp3 + MIDI，音频当播放时钟
- **左右手独立**：每只手可以单独显示/发声，还有"联动"开关
- **按谱表分轨**：把别的谱表的和弦换成等长休止符再渲一遍，得到每只手独立的音频，
  静音是**瞬时**的（不用重渲整首）
- **反复 / 1.2. 结尾 / `%` 小节重复 / 两音颤音 / `tr` 颤音 / 8va 八度线**：都按 MuseScore 的实际播放顺序展开
  （每个结论都有实测依据，见 [技术笔记](docs/technical-notes.md)）
- **音画自动校准**：用渲染音频的起音和第一个音对齐，得到毫秒级偏移
- **弦乐窗格**：小提琴/中提琴/大提琴/低音提琴的指板条，算弦号、把位、换弦
- **吉他窗格**：电吉他/民谣/尼龙弦等 `pluck.guitar.*`，按谱面 `StringData` 的定弦和品数显示六弦指板；
  音域只取谱面实际最低音到最高音，不强制显示空弦；极窄音域和单音会保留最小视野与下落区。
  同一个 Part 的标准谱 + 六线谱（含双六线谱）只画一份演奏事件，按谱表分轨时合成一个音频组，不重复发声
- **吉他三视图（0.6.0）**：单吉他谱自动进入：左侧 Piano Roll 按最终演奏弦位着色并只图例实际用到的弦；右上六弦瀑布时间轴（横轴为六根弦，块内显示品位）；右下真实品格指板（只画 0 品到本谱最高用到品，按真实品位间距，演奏中亮按弦圆点）。三块读取同一个音符数组、同一个时钟，不各算一套指法。
  多吉他/混合谱默认保持普通彩色键盘瀑布；每把吉他窗格都有“三视”（专注打开）和“六弦”（主动切到六弦瀑布）按钮，退出三视恢复原布局。初始左/右 6:4、右上/右下 7:3，可拖分隔条；三视固定 2D。
  无谱面弦位的音仍自动兜底，新增视图的窗格标题会标“含自动推算”。键盘高度拖拽条现在也适用于弓弦和吉他左卷帘。
- **吉他三视可读性（0.6.1）**：左侧吉他键盘按八度用不同亮色分区（白键亮、黑键同色压暗），C 边界有分隔线；左卷帘连续同音在块顶留出约 8px 的可见间隔，偏远也能数清重复次数；六弦瀑布的相邻弦列加明显纵向分隔线；全部弦色改为高明度亮色；指板遇到空弦时整根弦高亮，同时保留琴枕处的大圆点。
- **布局与间距（0.6.2）**：多窗格乐谱默认优先左右并排；若窗格多到最小宽度排不下，自动退到网格，避免溢出屏幕。旧版布局缓存忽略一次，之后的手动布局继续记住。吉他左卷帘连续同音的间隙减半到约 4px（短音比例上限同步减半）。
- **左右手图例（0.6.4）**：右手/左手颜色说明不再固定在屏幕右上角，而是放进每个钢琴窗格自己的标题栏右侧空白处（关闭按钮左边）；并排、拖动、缩放时都跟着对应钢琴窗格，不占用也不遮挡下方音符轨道。顺序为左手（橙色）在左、右手（蓝色）在右。
- **低速播放补偿（0.6.5）**：浏览器时间伸缩（`preservesPitch`）在 0.25× 下会让 `audio.currentTime` 比实际音频管线落后约 13ms 媒体时间；现在只对 0.25× 实测到的这段低速偏差做视觉时间补偿，0.25–0.5× 线性收回，0.5× 以上和原速不动。状态栏低速时会显示“变速补偿 13ms”。
- **连续同音间隙（0.6.6）**：所有 2D 乐器瀑布（普通钢琴、吉他三视左卷帘、默认吉他键盘、六弦时间轴、弓弦窗格）统一按屏幕约 4px 留缝，短音最多削自身高度 21%；不再只有吉他左卷帘有缝。3D 透视钢琴保持原几何。
- **吉他谱面指法数据层（0.5.3）**：解析每个 Note 的 `<string>/<fret>`，保留原始弦号（含重复空弦）；
  Tie 按弦位优先分链，Trill 辅助音按同弦位移推导；`resolvePerformancePosition()` 原谱优先、校验失败或缺失时自动兜底。
  默认吉他彩色键盘窗格仍按自动落弦显示；三视/六弦视图使用权威的 `stringIndex/position`（缺失时同样兜底）。
- **3D / 2D**、键盘布局 49/61/76/88 自动选、网格、渲染缓存（第二次打开秒开）

## 为什么音画能对上

四件事，缺一不可：

1. **音频是唯一时钟**：`<audio>.currentTime` 是权威，rAF 只读时间不累加 dt
2. **速度表仲裁**：谱面 tempo 和 MIDI tempo 各算一张 tick→秒 的表，用**解码出来的音频真实长度**当裁判选表
3. **音符长度用发音长度**：谱面时值 ≠ 实际响了多久（延音线/长音），以渲染 MIDI 的时值为准
4. **反复按演奏顺序展开**：不是按书面小节排，否则整首越走越歪

细节和实测数字都在 [docs/technical-notes.md](docs/technical-notes.md)。

## 目录

| 文件 | 职责 |
| --- | --- |
| `index.html` | import map、UI 外壳、CDN 失败兜底 |
| `src/version.js` | **版本号唯一来源**（`test/test-version.mjs` 会核对 package.json） |
| `src/xml.js` | 极简 XML 解析（浏览器/Node 共用） |
| `src/zip.js` | 读 zip（浏览器自带 `DecompressionStream`） |
| `src/mscx.js` | **.mscx 语义解析**：乐器/谱表/时值/三连音/连音线/tempo/反复/八度线/颤音 |
| `src/score.js` | tick→秒（分段 tempo）、乐器筛选、左右手、连音线合并 |
| `src/mscz.js` | `.mscz` → 音符流 + 渲染音频（走 `/render`） |
| `src/media-player.js` | `<audio>` 播放器：变速不变调、多轨对齐（只用 delay，不 seek） |
| `src/mute.js` | 按谱表静音：把和弦换成等长休止符再渲染 |
| `src/audio.js` | 合成钢琴兜底（Tone.Sampler + 采样 CDN） |
| `src/waterfall.js` | Three.js：2D 正交 / 3D 透视、键、音符条、网格、落点光晕 |
| `src/stage.js` / `src/panes.js` / `src/window.js` | 画布、自由窗格、通用窗口行为 |
| `src/lane-strings.js` / `src/lane-guitar.js` / `src/instruments.js` | 弓弦/吉他指板窗格、定弦与指位换算 |
| `src/guitar-palette.js` | 吉他弦色与“只列用到的弦”图例数据 |
| `src/lane-guitar-timeline.js` | 六弦瀑布时间轴：六列弦位、块内品位数字 |
| `src/guitar-fretboard.js` | 真实品格间距的指板与演奏圆点 |
| `src/keyboard-layout.js` | 键盘几何（任意音域生成 + 尺寸自动选择） |
| `src/main.js` | 装配层：时钟、进度、控件、面板 |
| `serve.mjs` | 跨平台开发服务器（静态 + `/render`） |
| `serve.ps1` | Windows 零依赖服务器（和 `serve.mjs` 接口一致） |
| `tools/` | 测试运行器、语法检查、安装同步、自检脚本、诊断探针、快捷方式安装 |
| `test/` | 测试（合成谱面，不含任何第三方乐谱） |

## 测试

```bash
npm test              # = node tools/run-tests.mjs（自动发现 test/ 和 tools/ 下的测试）
npm run check         # 语法检查 src/*.js + serve.mjs + test/*
node tools/run-tests.mjs mscx    # 只跑名字里含 mscx 的
```

测试**不依赖任何真实乐谱**：`test/synth-fixtures.mjs` 现造合成谱面（弱起、倚音、三连音、
连音线、反复/结尾、`%`、颤音、八度线都在里面），所以可以随便公开和跑 CI。

## 改这个项目的时候

- **日常更新流程**（改代码 → 让装好的那份跟着变）：
  ```bash
  npm test                                  # 12 个测试文件
  node tools/sync-install.mjs "<安装目录>"   # 只复制运行时文件，不碰 .git/.tmp/test/tools
  ```
  然后刷新页面（页面开着会提示按 Ctrl+F5）。`<安装目录>` 也可以用 `PF_INSTALL_DIR` 传。
  **提交/推送不在日常流程里**——攒一批再统一提交，免得零零碎碎的提交。
- **版本号只改两处**：`src/version.js` 和 `package.json`（测试会拦住不一致）。
  页面标题和 HUD 的版本号都从这里来，别再抄第三份。
- **不要写死路径**：MuseScore 用 `MUSESCORE_BIN`，端口用 `PORT`，脚本用参数/环境变量。
- **不要写死测试数据**：新测试优先用 `test/synth-fixtures.mjs` 的合成谱面。
- **加测试**：扔一个 `test/test-*.mjs` 进 `test/`，`npm test` 会自动跑到。
- **新依赖**：本项目刻意保持"零构建 + 少量 CDN 依赖"，加依赖前先想清楚是否必要。
- 页面开着的时候改了 `src/*.js`：`/version` 会变，页面会提示按 Ctrl+F5。

## 已知限制

- 需要 MuseScore 4 才能出原谱音色；没有就退化成合成钢琴（音高对、音色不对）
- 只画键盘乐器 + 弓弦/吉他指板；管乐/打击乐、贝斯等还没做
- 倚音起音比 MuseScore 早/晚约 0.1 秒（视觉上察觉不到）
- 谱面本身写错（小节时值不满/超出）时，只能尽力对齐，会在控制台给警告

## 更新日志

- **0.6.6**：连续音符间隙统一到所有 2D 乐器瀑布：抽取 `note-gap.js`（4px 屏幕目标、21% 短音上限），普通钢琴/吉他卷帘 waterfall、默认吉他键盘、六弦瀑布时间轴、弓弦窗格全部使用；原先部分窗格固定的 `.04/.025` 世界单位留缝被统一规则取代。3D 透视模式不变。
- **0.6.5**：低速播放音画补偿：实测 0.25× 下 `<audio>.currentTime` 比音频进入播放管线的时刻落后约 13ms 媒体时间（墙钟约 52ms），新增 `rate-sync.js` 仅对 0.25–0.5× 做视觉时间补偿并在 seek 时做对应反算；0.5× 以上、1×、2× 保持原有逻辑。状态栏显示变速补偿值。
- **0.6.4**：左右手图例从钢琴窗格内容区移到窗格标题栏右侧（关闭按钮左边），利用标题栏空白，不再遮挡下落音符；顺序仍是左手在左、右手在右，每个真实钢琴窗格各一份。
- **0.6.3**：左右手图例从屏幕固定的全局浮层改为每个真实钢琴窗格内的 `pane-hand-legend`，随窗格位置和大小移动；顺序改为左手在左、右手在右；移除 index.html 的全局 `#legend`。吉他三视仍不显示左右手图例，只显示弦色图例。
- **0.6.2**：多窗格（多乐器/多吉他）谱默认布局从上下分栏改为优先左右并排；窗格数多到按最小宽度排不下时自动回退网格；布局缓存增加版本号，旧版旧缓存只忽略一次。吉他左卷帘连续同音间隙减半为约 4px，短音最大削高比例由 42% 降到 21%。
- **0.6.1**：按可读性反馈调整吉他三视：左键盘按八度着色并用 C 边界分隔；左卷帘连续同音留出可见间隔（短音按自身高度比例留缝，避免消失）；六弦瀑布补纵向弦分隔线；吉他弦色整体提亮（仍保留色相区分）；指板空弦时整弦高亮并放大琴枕圆点。钢琴/弓弦配色与键盘逻辑不变。
- **0.6.0**：新增吉他三视（单吉他自动进入；多吉他/混合默认普通布局，吉他窗格可“三视”专注或“六弦”主动切换）。左 Piano Roll 按真实弦色、实际音域（单吉他三视不足 25 键时向两边补齐）、只用弦图例；右上六弦瀑布时间轴，块内标品位；右下指板只显示 0..本谱最高用到品，真实平均律品距、实时按弦圆点。三块共享同一 `notes` 数组和时钟；布局 6:4 / 7:3 可拖分隔条；三视强制 2D；补齐自动推算提示及弓弦/吉他卷帘的键盘高度拖动。另修正 WebGL 内容 viewport 未让出标题栏、导致顶部内容被遮的问题。
- **0.5.3**：吉他指法数据层第一阶段：读取并传递每个音符的 `<string>/<fret>`；保留原始弦序和重复空弦；Tie 同音双弦分链并保留首段指法，Trill 主音保留原谱弦位、辅助音同弦推导并标记来源；新增 `resolvePerformancePosition()` 做弦号/品位/音高校验与原谱优先、自动兜底。旧吉他窗格暂继续按自动落弦显示，避免在显示切换前丢音符。
- **0.5.2**：吉他窗格改为只显示谱面实际最低音到最高音的键，不再强制带出全部空弦/高弦前五品；含首尾黑键的实际键宽居中，极窄音域至少保留 4 个白键宽视野，底边距与下落区按窗格高度自适应。
- **0.5.1**：修复 MuseScore 4 的 `<RepeatMeasure>`（`%` 小节）被当成空小节、`<endRepeat>N</endRepeat>` 次数被忽略、第二结尾带 `startRepeat` 时被跳过、`D.S./D.C. al Coda/Fine` 跳转未展开的问题。Sweet Child 由 156 小节 / 1063 音恢复为与 MuseScore MIDI 一致的 177 小节 / 1269 音。
- **0.5.0**：新增吉他窗格（`pluck.guitar.*`）。读取谱面的定弦/品数，标准五线谱与六线谱（或双六线谱）去重成一个窗格；吉他的 linked 谱表合并为一个分轨组，避免重复音符和重复音轨。
- **0.4.6**：修复多乐器谱分轨重复叠加被忽略声部；自动校准改用完整混音的首音参照；修复 `MediaPlayer.ready` 被同名方法覆盖、方向键 seek 偏移与自动偏移滑块不一致。
- **0.4.5**：补齐 `npm test` / `npm run check` / `tools/sync-install.mjs` 工具链，测试全部改为离线合成谱面；修复单乐器暂不支持时的窗格退回逻辑。

## 许可与第三方

- 本项目代码：MIT（见 [LICENSE](LICENSE)）
- **MuseScore 4**：GPL-3.0。这里只是**调用它的命令行**（独立进程，不链接），仓库不分发它的二进制
- **Salamander Grand Piano**（兜底音源）：CC-BY 3.0，Alexander Holm，经 jsDelivr CDN 加载
- **three.js / Tone.js / @tonejs/midi**：MIT
- 仓库里**不含任何乐谱**；测试用的是自己写的合成谱面

---

## English

A zero-build piano-fall player that reads MuseScore files (`.mscz`/`.mscx`) directly — no MIDI
detour — renders the score's own audio through a local MuseScore 4 CLI, and uses that audio as the
master clock so picture and sound come from the same playback engine.

```bash
# Windows: install MuseScore 4, double-click 启动 Piano Falls.cmd
# any OS: node 18+
npm start
```

Highlights: per-hand show/mute (instant, via per-staff stems), pitch-preserving speed 0.25×–2×,
correct repeat/volta/`%`/tremolo/8va expansion, string-instrument fingerboard panes, automatic
audio/visual offset calibration. Technical write-up (Chinese): [docs/technical-notes.md](docs/technical-notes.md).
