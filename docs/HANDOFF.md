# Piano Falls 交接文稿（给豆包里的 DeepSeek）

更新时间：2026-12-25  
接手对象：另一个能读写本地项目、运行命令的 AI（豆包里的 DeepSeek）

> 请先读这份文稿，再读 `README.md` 和 `docs/technical-notes.md`。不要只看简短摘要就改代码；现有实现和约束大多有实测依据。

## 0. 可直接粘贴给豆包的开场提示

```
你接手的是已有项目 Piano Falls，路径 D:\音乐\Piano Falls（Windows）。
请先阅读 docs/HANDOFF.md、README.md 和 docs/technical-notes.md，然后查看 git status --short --branch。
这是一个零构建的浏览器钢琴卷帘应用：原生 ES Modules + Three.js/Tone.js（CDN），没有打包步骤。
当前版本 0.6.6。最近一次已推送提交是 94149f4（v0.6.4）；工作区已有 v0.6.5/0.6.6 的未提交改动（含未跟踪文件），
请勿 reset、checkout --、clean 或覆盖它们。未经我明确要求不要 git commit / push。
用户使用简体中文。改代码前先读相关文件并说明计划；改完运行 node tools/run-tests.mjs 和 node tools/check-syntax.mjs。
不要修改音频播放/分轨对齐，除非任务明确要求。
```

---

## 1. 项目位置与当前状态（先看这里）

| 项 | 内容 |
|---|---|
| 项目根目录 | `D:\音乐\Piano Falls` |
| 分支 / 远端 | `main` / `https://github.com/www1223990/piano-falls.git` |
| 当前版本 | **0.6.6**（`package.json`、`src/version.js` 一致） |
| 最近一次已推送提交 | `94149f4` — v0.6.4：左右手图例跟随钢琴并移入窗格标题栏 |
| 当前工作区 | **有未提交改动**：v0.6.5（低倍速音画补偿）和 v0.6.6（所有 2D 乐器连续同音留缝）还没提交/推送 |
| 最近验证 | **14 个测试文件全部通过**，**39 个文件语法正常**（2026-12-25 复核） |
| Node（若 PATH 没有 node） | `D:\deepseek\resources\runtime\primary-runtime\dependencies\node\bin\node.exe` |
| 备份 | `D:\dsh-home\backups\Piano Falls-before-*`；最近：`Piano Falls-before-rate-sync-20261220-220258` |

### 当前未提交/未跟踪文件（不要丢）

```text
M  README.md
M  docs/technical-notes.md
M  package.json
M  src/lane-guitar-timeline.js
M  src/lane-guitar.js
M  src/lane-strings.js
M  src/main.js
M  src/version.js
M  src/waterfall.js
?? src/note-gap.js
?? src/rate-sync.js
?? test/test-note-gap.mjs
?? test/test-rate-sync.mjs
```

- 如果用户要求提交推送：先确认当前改动包含哪些功能，运行测试后按仓库现有中文提交风格提交；**用户未明确要求不要 commit/push**。
- 如果只是想确认状态，用 `git status --short --branch`、`git log --oneline -5`；不要用破坏性 git 命令。

### 运行与测试

在项目目录执行（如 PATH 没有 `node`，换成上面的绝对路径）：

```powershell
node tools/run-tests.mjs        # 全部离线测试；当前 14 个测试文件
node tools/check-syntax.mjs     # 语法检查；当前 39 个文件
node serve.mjs --open           # 本地开发服务器；通常 http://127.0.0.1:8765/
```

- 测试**完全不依赖真实乐谱或网络**，用 `test/synth-fixtures.mjs` 合成谱面；必须保持这一点。
- 原谱音频依赖本机 MuseScore 4 CLI；没有它时应用仍可看谱/合成，测试不需要 MuseScore。
- 不要引入打包步骤或新的大依赖，项目核心是零构建。

---

## 2. 架构速查

### 数据流

```text
.mscz/.mscx
  → mscx.js        XML 语义解析：乐器/谱表/声部/时值/反复/连音线/tempo/八度线/颤音/指法
  → score.js       tick→秒、筛选可见乐器、左右手、TIE、音频时长吸附、fingeringFor
  → main.js       唯一时间源、播放器、UI、窗格模式、音画偏移
  → stage.js       多个显示 lane 的自由/网格/并排/吉他三视布局
  → lane 模块      waterfall / lane-strings / lane-guitar / lane-guitar-timeline / guitar-fretboard
```

### 重要文件

| 文件 | 职责/要点 |
|---|---|
| `src/mscx.js` | 解析 MuseScore XML；输出 raw notes 和 `parts/stringData`；Tie 合并、Trill 展开、反复/跳转 |
| `src/instruments.js` | 吉他/弓弦 family；`guitarFamilyOf` 保留原始弦序（`sourceIndex/museString`）；`resolvePerformancePosition` 与 `fingeringFor` |
| `src/score.js` | 转轨道音符；`makeTrackNote` 统一字段；最终 `track.notes` 保存到 `score.lanes[].notes` |
| `src/waterfall.js` | 钢琴/左 Piano Roll；2D/3D；`colorBy:'hand'` / `'string'`；八度着色键；连续音留缝 |
| `src/lane-strings.js` | 小提琴等弓弦窗格；底部键盘高度可拖；连续音留缝 |
| `src/lane-guitar.js` | **默认**吉他彩色键盘窗格（非三视），继续用 `autoStringIndex/autoPosition` 显示 |
| `src/lane-guitar-timeline.js` | 六弦瀑布时间轴；六根弦列 + 品位数字 + 纵向分隔线；用权威 `stringIndex/position` |
| `src/guitar-fretboard.js` | 真实品格间距指板；只显示 0..本谱最高用到品；圆点；空弦整弦高亮 |
| `src/guitar-palette.js` | 弦色（全部亮色）与八度色、`usedStringLegend` |
| `src/note-gap.js` | **0.6.6 新增**：所有 2D 乐器连续音符统一留缝（约 4px、短音最多 21%） |
| `src/rate-sync.js` | **0.6.5 新增**：低速时间伸缩补偿（0.25× 给视觉时间 +13ms 媒体时间，0.25–0.5× 线性收回） |
| `src/stage.js` | lane 列表、布局 `split-v/split-h/grid/free/guitar-3`、三视模式、窗格按钮、布局缓存版本 |
| `src/panes.js` | DOM 窗格外框、标题栏按钮、分隔拖拽、左右手图例（每个钢琴窗格标题栏内）、弦色图例 |
| `src/main.js` | 装配层；`viewScoreTime`、`currentLatency`、`currentSpeedTrim`、音画偏移、速度、静音、播放控制 |
| `src/media-player.js` | `<audio>` 多轨播放；`preservesPitch`；`time()`；硬对齐/桥接静音（敏感区）；`latency()` 目前仍返回 0 |
| `src/audio.js` | Tone 合成钢琴兜底；`piano.outputLatency()` |
| `docs/technical-notes.md` | 大量实测记录和坑，改前值得查 |

### 数据层关键约定（0.5.3 起）

- 谱面原始字段（保留不丢）：
  - `sourceString`：MuseScore Note `<string>` 原始值。**这些吉他谱里 0 = 最高音弦**。
  - `sourceFret`：`<fret>`。
  - `sourcePitch`：应用 8va/8vb 之前的原 `<pitch>`，用来做指法音高校验。
  - `sourceDerived`：`'trill'` 表示由 Trill 推导的辅助音。
- 最终演奏位置：
  - `stringIndex`：内部 0=最低音弦（E2）…；`position`：品位。
  - `positionSource`：`'score'` / `'trill-derived'` / `'auto'`。
  - `autoStringIndex` / `autoPosition`：旧显示兼容字段。
  - **重要**：默认吉他彩色键盘窗格目前仍按 `auto*` 画；只有三视/六弦时间轴/指板用权威 `stringIndex/position`。不要擅自把旧窗格改掉而不处理它的键盘映射。
- **StringData 的弦序是低→高**，而 Note `<string>` 在这些吉他谱里是 0=最高弦；`guitarFamilyOf` 会把原始下标映射为 `museString`。重复空弦也不能被 `Set` 去掉。
- **三视图共享同一个 `spec.notes` 数组**。`stage.js` 把同一个 `score.lanes[i]` 的 notes 引用给三个 lane；不要复制、重新排序后当独立数据，也不要在显示层另算一套指法（显示层只在字段缺失时回退 `assignString`）。
- `fingeringFor`/`resolvePerformancePosition` 的兜底规则：吉他显式弦位必须通过：
  - 弦号范围
  - 品位 `0..frets`
  - `空弦 + 品位 === sourcePitch`（不要用八度线处理后的 `midi` 直接比）
  - 失败/缺失走自动 `assignString`；`positionSource='auto'`。
- Trill 辅助音按同弦位移并记 `sourceDerived='trill'`；缺数据/超品数回退自动。Tie 以起音段弦位为准；同音双弦要有两条链。

### 吉他三视与模式

- 单吉他（`score.lanes.length === 1 && kind==='guitar'`）**自动进入三视**：左 `guitar-roll`、右上 `guitar-timeline`、右下 `guitar-fretboard`。
- 多吉他/混合谱默认普通布局（不自动三视）；每把吉他窗格标题有 `三视` 和 `六弦` 按钮：
  - `三视`：focus 模式，仅显示该吉他三块；退出恢复之前的布局/窗格。
  - `六弦`：把该窗口在默认彩色键盘与六弦时间轴之间切换；按钮随状态变 `六弦`/`瀑布`。
- 三视布局默认左/右 6:4、右上/右下 7:3；`guitar-split` 分隔条可拖；三视强制 2D，期间分栏/网格按钮禁用。
- 多窗格默认优先 `split-h`（并排）。如果窗格数 × 260 > 可用宽度，回退 `grid`。布局缓存带 `version: 2`；旧缓存会被忽略一次。
- 吉他三视的弦色图例在左卷帘；左右手图例是每个真实钢琴窗格标题栏内的 `.pane-hand-legend`（左手橙色左、右手蓝色右）；全局 `#legend` 已移除。
- 三视左卷帘 `kind='guitar-roll'` 仍是 `waterfall` 的实例；不要误判为 `kind='piano'`。
- 三视左上/右上等窗格标题文字只是显示名；`spec.kind` 仍是原始 guitar，`getPanes().kind` 是 viewKind。

### 显示可读性现状（0.6.1–0.6.6）

- 吉他左键盘按八度着色（`OCTAVE_COLORS`），C 边界有分隔线；C 标签 opacity 更亮。
- 所有 guitar 弦色已改亮色：
  `#5AB8FF`（E2）、`#FF7588`（A2）、`#4CE08A`（D3）、`#FFDC5A`（G3）、`#45E0E8`（B3）、`#E784FF`（E4）；备用 `#B8C4D4`、`#F5F5F5`。
- `lane-guitar-timeline.js` 的 6 根弦列之间有 5 条纵向分隔线（亮蓝）。
- 指板只画 0 到本谱实际用到的最高品（最多 36；空弦只有 0 品时保留 1 品示意），品丝按 `1 - 2^(-fret/12)` 的十二平均律间距递减；空弦时整根弦高亮，且保留/放大琴枕圆点（`openActive/openHighlights` debug）。
- 连续音符间隙：`note-gap.js` 目标屏幕 4px、短音最多削 21%（2D 全部乐器；3D 透视钢琴不加）；`waterfall`、`lane-guitar`、`lane-strings`、`lane-guitar-timeline` 已接入；旧的固定 `.04/.025` 世界单位缝已移除。
- **注意**：内容渲染 viewport 已改为和 `lane.setRect` 使用同一 `contentRect`（排除 26px 标题栏）；如果修改 stage/panes 的尺寸，要同时保持这个一致。

### 低速时间伸缩补偿（0.6.5）

- 浏览器探针（`<audio>` → MediaElementSource → ScriptProcessor，短 WAV）实测：0.25× 时 click 0.5s 到达音频管线时 `el.currentTime` 约 0.4869s，落后约 13ms 媒体时间；0.5×以上未发现同方向落后（含探针缓冲误差）。
- `rateSyncTrim(rate)`：0.25×=13ms、0.25–0.5× 线性递减、≥0.5×=0；仅原谱音频路径用于视觉时间。
- `viewScoreTime()` 加 trim；`seekTo()` 反向扣除；状态栏低速显示“变速补偿 13ms”。
- **不是完整硬件输出延迟修复**；`MediaPlayer.latency()` 仍是 0，原速固定输出延迟未重新标定。不要把这个 13ms 硬套到原速。

---

## 3. 下一步主要任务：吉他演奏技法显示（尚未实现）

用户此前同意先做数据层和指法/三视；完成显示后，下一项值得做的是列出/显示技法。**截至交接时还没有改任何技法解析或显示代码，方案也还没有最终被用户逐项确认。**

### 真实 MuseScore XML 证据

- **Bend**：挂在 `Note` 下：
  ```xml
  <Note>
    <Bend>
      <point time="0" pitch="0" vibrato="0"/>
      <point time="20" pitch="200" vibrato="0"/>
      <point time="45" pitch="0" vibrato="0"/>
      <point time="60" pitch="0" vibrato="0"/>
    </Bend>
    <pitch>55</pitch><fret>0</fret><string>2</string>
  </Note>
  ```
  `pitch` 是音分（100 = 1 个半音，200 = 2 个半音）；`time` 是 MuseScore 的弯音时间点（0..60，不是秒）。
- **Glissando**：挂在 `Note` 下的 `Spanner type="Glissando"`，有 `next/location` 指向目标音：
  ```xml
  <Note> ... <Spanner type="Glissando"> ... <next><location>...</location></next></Spanner></Note>
  ```
- **PalmMute / LetRing**：是 **voice 级** `Spanner`，不是单音：
  ```xml
  <voice>
    <Spanner type="PalmMute"> ... <next><location><measures>8</measures></location></next></Spanner>
    <Chord>...</Chord>
  </voice>
  ```
  `LetRing` 同理，位置里可能有 `measures` 和 `fractions`，要换算成 tick 区间再覆盖音符。
- 真实样本确认：Sweet Child 有 Bend / PalmMute；官方 `Guitar.mscz` 有 Bend / PalmMute / LetRing / TremoloBar；Bocchi 有 Bend / Glissando / LetRing；Counterattack 有 Bend / Glissando / LetRing。TremoloBar 建议暂缓。
- 标准谱与六线谱是 linked 双谱表时，技法标记可能两边都有，**只取一份**。反复/跳转展开时技法区间要跟着小节复制。

### 建议的数据字段与规则

在最终音符对象上增加附加字段（不必重构现有扁平结构）：

```js
techniques: {
  bend: { maxCents, minCents, points } | null,
  glissando: { targetTick, targetMidi, kind } | null,
  palmMute: false,
  letRing: false
}
```

规则：

- Bend/Glissando 属于起音音符；Tie 合并保留起音段，Trill 生成的辅助音不继承 Bend/Glissando。
- PalmMute/LetRing 是区间：在 Tie/Trill 展开后按 tick 覆盖音符（或至少按 onset 覆盖，需明确测试）。
- 找不到 Glissando 目标音、区间非法、未知标签：忽略该技法，不影响音高/指法/音频，不发致命错误。
- 字段要由 `score.js` 的 `makeTrackNote()` 统一带入，三视图只读同一份数据，不在显示层重新解析。

### 拟定显示方式（先给用户确认再动手）

- **Bend**：左卷帘/六弦时间轴音符条上向上小箭头 + `+1`/`+2`（按 maxCents/100）；指板圆点旁上箭头。第一版只显示最大幅度，不逐帧画完整曲线。
- **Glissando**：左卷帘/六弦时间轴从起点到目标音画斜向连线；指板画滑动轨迹/`gliss.` 小标记。
- **PalmMute**：区间起点 `P.M.`，覆盖音符加淡斜纹或压暗；指板圆点加细环/小标记。
- **LetRing**：区间起点 `L.R.`，覆盖音符加持续尾迹；指板圆点加一圈光环。
- 所有标记只影响显示，不改音频、音符时值或指法。用固定池/实例化，避免每帧新建对象。

### 建议实施顺序

1. 数据层：`mscx.js` 解析 → 真实 XML / 合成 fixture 测试 → 规则（Tie/Trill/反复/linked）→ `score.js` 传递。先只做数据层测试，不改 UI。
2. 左卷帘 + 六弦时间轴：Bend 箭头、Glissando 连线、P.M./L.R. 文本/覆盖效果。
3. 指板标记。
4. 真实谱浏览器回归（Sweet Child、官方 Guitar、Bocchi、Counterattack）。

---

## 4. 其他待办 / 已知问题

- **启动慢时提示层残留**：`index.html` 里有 10 秒后显示“没能加载起来”的内联 `setTimeout`；如果 CDN/模块加载慢、10 秒后才完成启动，启动后提示层不会自动消失（`boot()` 成功时未移除 `.on`）。可在启动成功时清除只由该提示层加上的静态提示；别误清真正的 `fatal(err)`。此项尚未修。
- **每份谱的布局偏好**：布局 localStorage 主要按窗格数量匹配，不同谱面可能共享；后续可按谱面标识存储。当前 0.6.2 加了布局缓存版本号。
- **三视分隔比例/六弦开关不持久化**：重载后回到默认 6:4、7:3 和默认吉他窗格；是体验项，非正确性。
- **高把位指板镜头**：指板固定显示 0..实际最高品，没做自动跟随/横向滚动。
- **UI 自动化回归**：已有 Node 渲染层测试，但窗格按钮/图例/键盘拖动主要靠手动浏览器验证；值得补。
- **性能**：Sweet Child 约 60fps；目前无已证实瓶颈。不要为几个 filter 重写渲染引擎。
- **`MediaPlayer.latency()` 仍返回 0**：原速硬件输出延迟未标定；如果用户继续反馈原速音画有固定偏差，应另做实际输出延迟测量/校准，而不是用 0.6.5 的低速 13ms 乱补。

---

## 5. 修改时必须遵守的约束

1. **用户要求用中文回复/注释**；提交信息也保持同仓库风格。
2. **不主动 commit/push**，除非用户明确要求；用户对 git 改动很谨慎。提交前要先看 README 功能/版本记录；版本号只改 `src/version.js` 与 `package.json` 两处（测试会核对）。
3. **不要破坏音频时钟**：原谱音频是权威时钟；变速、音画偏移、分轨硬对齐、桥接静音、MediaPlayer 的延迟逻辑都敏感。改显示/数据层不要随手改它们。
4. **不要重算指法**：显示层只消费最终 `stringIndex/position`；三视共享同一 `spec.notes`。
5. **不回退已有视觉修正**：图例在钢琴窗格标题栏、三视图共享数据、并排默认、8度色键、亮色弦色、空弦整弦高亮、4px 留缝。
6. **不要引入构建步骤/大依赖**；测试离线合成谱面，不依赖真实乐谱。
7. **UI 使用舞台统一时钟**：`main.js` 的 `viewScoreTime()`；不要新建独立计时器驱动某个窗格。
8. **3D 透视**：钢琴可切 2D/3D，但三视强制 2D；3D 下手动加缝和部分布局不适用，别破坏。
9. **音画偏移**有自动校准（解码音频起音 vs 谱面首音，`userOffsetMs`，10ms 档）；不要未经测量就把 `rateSyncTrim` 或其他偏移乘倍率套到原速。
10. **测试必须能跑**：改完先跑 `node tools/run-tests.mjs` 和 `node tools/check-syntax.mjs`；如果新增测试文件，放进 `test/`，`test/test-*.mjs` 会自动发现。

---

## 6. 豆包里的 DeepSeek 怎么配置

不同版本的豆包（网页/桌面/编程 Agent）菜单名称会变；按功能找对应项，不要只看名字。

### A. 如果豆包能打开本地项目（推荐）

1. **模型**：模型选择器选 **DeepSeek** 系列；优先选带“深度思考/推理/Agent/编程”能力的版本；不要选成豆包自研模型。若有两个 DeepSeek 推理/非推理版，优先能执行工具和读写文件的编程/Agent 模式。
2. **工作区/项目文件夹**：设置为 `D:\音乐\Piano Falls`（必须是这个根目录，不要只开一个文件或错误的工作区）。
3. **权限**：
   - 允许读取和修改项目文件；
   - 允许执行终端命令（运行测试、node、git status）；
   - 对删除、覆盖、强推、重置、提交/推送这类命令设为“每次确认”，或至少在指令里要求先确认；
   - 不需要给管理员/系统级权限，也不需要暴露浏览器密码。
4. **首条消息**：粘贴第 0 节的开场提示；如果能读文件，可以只让它读 `docs/HANDOFF.md`、`README.md`、`docs/technical-notes.md`，然后开始。不需要额外提供完整历史上下文，本文档已包含必要背景。
5. **上下文/长期记忆**：若豆包有“项目规则/自定义指令/长期记忆”，把第 0 节最上面那条“中文、先读交接、不要丢未提交改动、不要擅自提交推送、先跑测试”写入；工具结果/上下文容量有限时，让它每次先重新读相关文件。
6. **工具开关**：打开“文件读写/代码执行/终端”，若默认联网搜索开着且会限制本地工具，可关闭联网搜索（本项目任务不需要联网）；需要 MuseScore 原声渲染时只依赖本机已安装的 MuseScore，不需要外部网络。
7. **首轮指令**：让它先只做只读汇报：读 handoff + `git status` + 运行现有测试，然后总结当前状态并等你的下一项任务。不要一上来就说“继续深挖/重构”。

### B. 如果只是豆包网页/App 的普通问答模式

普通网页/App 问答模式通常**不能访问你的 D 盘、不能运行测试、不能直接改文件**。这种模式只适合做方案/代码审查，不能真正接手项目。

- 模型同样选 DeepSeek；
- 把项目打成 zip（至少包含 `src/`、`index.html`、`package.json`、`README.md`、`docs/technical-notes.md`、`docs/HANDOFF.md`、`test/`、`tools/`）上传；把 `docs/HANDOFF.md` 原文粘贴到输入框；
- 明确告诉它“你只能提供修改建议，不能声称修改成功；需要给完整文件或精确 diff”；
- 真正落地修改还是回到能操作本地目录的豆包 Agent/桌面版，或你自己复制修改。

### C. 给豆包的项目规则/自定义指令（可直接复制）

```
项目：Piano Falls，D:\音乐\Piano Falls，零构建原生 ES Modules。
每次任务：
1) 先读 docs/HANDOFF.md、README.md，再读要改的文件；
2) 保留工作区未提交更改，不用 reset/clean/checkout --；
3) 中文回复，先说明改动计划，再编辑；
4) 改完运行 node tools/run-tests.mjs 和 node tools/check-syntax.mjs；
5) 不主动 commit/push，除非我明确要求；
6) 不改音频播放/分轨对齐，除非任务明确涉及；
7) 显示层只读共享的最终音符数据，不在各视图重新计算指法。
```

### D. 交接后建议的第一步

让豆包 DeepSeek：

1. 读 `docs/HANDOFF.md`、`README.md`、`docs/technical-notes.md`；
2. 执行 `git status --short --branch`，确认 0.6.5/0.6.6 的未提交改动还在；
3. 执行测试和语法检查；
4. 向你复述当前状态，**不要直接改代码或提交**；
5. 下一步等你指定：优先完成吉他演奏技法显示；若要继续别项，也先看第 4 节。

---

## 7. 交接完成标准

- 第 0 节提示已发送/已设置为项目规则；
- 模型确实选择了 DeepSeek（不是豆包自研）；
- 工作区路径正确，能读 `docs/HANDOFF.md` 和运行 `git status`；
- 工作区 13 项未提交/未跟踪文件完整保留；
- 测试命令跑通（14 个测试文件）；
- 模型没有在未获授权的情况下 commit/push、改音频链路或重写显示引擎。
