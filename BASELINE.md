# 功能基线 v2.1.8

> **这份文档是后续迭代的验收标准。**
> 任何改动完成后，必须逐条核对本清单，确认原有功能没被破坏。
> 新增功能要同步补进本文档，并标注版本号。

初版锁定于 2026-11-26（v2.0.0）。当前基线 v2.1.8。

---

## 核对流程（每次改动后执行）

1. `node run-all.mjs` —— 自动化套件必须全绿（8 个套件，末位含 `baseline-guard` 守卫）
2. 逐条对照下面「功能清单」的每个 `[ ]`，人工确认未回归
3. 涉及 UI 的改动，跑 `node shot-app.mjs` 截图，确认 JS 错误为 0
4. 新增/修改功能 → 更新本文档对应条目，在小节末尾注明版本

**判定标准：只要有一条原有功能失效，就不算完成，不允许提交。**

---

## 一、书架管理

| 能力 | 实现位置 | 断言 |
|---|---|---|
| 空缓存时正常显示空状态，不报错 | `core.mjs scanBooks` / `app.html` | `[ ]` |
| 列表按加入时间倒序 | `app.html render` | `[ ]` |
| 显示书名、作者、字数、章数、状态 | `app.html card` | `[ ]` |
| 封面等比完整显示，不裁切 | `app.html .cover` | `[ ]` |
| 封面缺失时有占位，不显示破图 | `app.html` | `[ ]` |
| 顶栏显示书籍总数 | `#count` | `[ ]` |

## 二、加书

| 能力 | 实现位置 | 断言 |
|---|---|---|
| 粘贴 `fanqienovel.com/page/<id>` 链接 | `core.mjs fromInput` | `[ ]` |
| 粘贴 `/reader/` `/books/` `/book/` 链接 | `fromInput` 正则 | `[ ]` |
| 粘贴 `?bookId=` / `?book_id=` 链接 | `fromInput` 正则 | `[ ]` |
| 直接输入纯数字 id（≥10 位） | `fromInput` 正则 | `[ ]` |
| 非法输入给出明确提示，不静默失败 | `POST /api/add` | `[ ]` |
| 按书名搜索 | `GET /api/search` | `[ ]` |
| 按作者搜索 | 同上 | `[ ]` |
| 搜索结果可一键加入书架 | `#btnAddGo` | `[ ]` |
| 下载过程实时推进度（SSE） | `GET /api/events` | `[ ]` |
| 下载中可中止 | `POST /api/abort` | `[ ]` |
| 加书后自动抓封面 + 生成阅读器 | `ensureCover` / `buildReaderFile` | `[ ]` |
| 重复加同一本书不产生重复条目 | `downloadBook` 合并逻辑 | `[ ]` |

## 三、追更（核心需求）

| 能力 | 实现位置 | 断言 |
|---|---|---|
| 每本书有独立追更开关 | `app.html switch` / `POST /api/toggle` | `[ ]` |
| 开关状态落盘，重启后保持 | `.cache/<id>.json` 的 `autoUpdate` | `[ ]` |
| 老缓存无 `autoUpdate` 字段时默认开启 | `scanBooks`：`s.autoUpdate !== false` | `[ ]` |
| 已完结 **且** 已下完 → 永久跳过 | `needsUpdate` | `[ ]` |
| 已完结但缺章 → **仍然补齐** | `needsUpdate` | `[ ]` |
| 连载中 → 按开关决定 | `needsUpdate` | `[ ]` |
| 用户关了开关 → 尊重，不抓 | `updateAll` 先判开关 | `[ ]` |
| 完结且完整时开关锁定（不可开启） | `app.html locked` | `[ ]` |
| 增量下载：只补缺失章节，不整本重下 | `updateOne` 按 itemId 比对 | `[ ]` |
| 顶栏「⟳ 追更」批量触发 | `#btnUpdateAll` | `[ ]` |
| 单本右键「追更」 | 右键菜单 | `[ ]` |
| 追更结束汇报：新增 / 跳过 / 失败 | `updateAll` report | `[ ]` |

**这条最容易回归**：`needsUpdate` 若被改回 `!finished`，「已完结但缺章」的书永远补不上缺口。

## 四、阅读器

| 能力 | 实现位置 | 断言 |
|---|---|---|
| `books/<id>.html` 单文件，可独立拷走阅读 | `buildReaderFile` | `[ ]` |
| 目录可展开/收起 | `reader.html` | `[ ]` |
| **阅读进度落盘**（.cache/progress.json，不随端口丢失） | `saveProgress` / `/api/progress` | `[ ]` |
| 追更后阅读进度不被重置 | 进度按章节下标存，追更只追加尾部 | `[ ]` |
| 换台电脑/清浏览器数据后进度仍在 | 进度存磁盘，非 localStorage | `[ ]` |
| 关窗口前落盘最后滚动位置 | `pagehide` + `pushProgress(true)` | `[ ]` |
| **字号可调，全局共用一份** | `prefs.fontSize` / `#btnInc` `#btnDec` | `[ ]` |
| 字号常显当前值 | `#fsBadge` | `[ ]` |
| **字体可切换（宋体/黑体），全局共用** | `prefs.fontFamily` / `#btnFont` | `[ ]` |
| **主题 7 套可选，书架与阅读器共用** | `theme.mjs` 单一来源 | `[ ]` |
| 主题以色块面板选择（非循环盲点） | `#themePop` / `#themeGrid` | `[ ]` |
| 键盘：← → 翻章、`j`/`k` 滚动、空格翻页、Esc 退出 | reader.html | `[ ]` |
| 长篇（2000 章级）打开不卡死 | 懒渲染 | `[ ]` |
| 返回书架按钮（应用窗口无后退键） | `#btnBack` / `backToShelf()` | `[ ]` |
| 直接访问阅读器时 Esc 回首页，不退出应用 | `document.referrer` 同源判断 + `location.href='/'` 兜底 | `[ ]` |
| 行间距 5 档可调并持久化 | `#btnLh` / `#lhPop` / CSS 变量 `--lh` | `[ ]` |
| 目录可倒序，切换后当前章不错位 | `#btnOrder` / `setOrder()` / 按 `dataset.i` 匹配 | `[ ]` |
| 改模板后可批量重建已有阅读器 | `core.mjs rebuildReaders` / `rebuild` | `[ ]` |

**v2.1.4 关键修复**：偏好和进度以前存在浏览器 `localStorage` 里，而服务端口是随机分配的，等于每次启动 origin 都变、数据全部读不到——这就是「追更后阅读痕迹被重置」的根因。现在端口固定 47887，且偏好与进度都落到 `.cache/` 下的磁盘文件，两者都不再依赖 origin。

**v2.1.5 关键修复**：上一版把偏好与进度落盘后，自检脚本会把假数据直接写进用户的真实文件——`server-smoke` 写死「第 8 章、滚动 420」，跑一次测试就等于把用户正在读的书翻到第 8 章；`single-instance-test` 还会 `unlink` 真实 `instance.json`，`coldstart-test` 往里写 `pid=1` 的假记录，双击图标会接到错误端口。现在三者都通过 `FANQIE_PREFS` / `FANQIE_PROGRESS` / `FANQIE_INSTANCE` 改到独立文件，跑完自动清理。

**v2.1.6 关键修复**：追更完全失效，但所有测试都是绿的。真因是**配额耗尽的识别码变了**：单设备约 70 次后，服务端从「200 + code=-1 + 空 body」变成「200 + code=110 + `data:{}`」，而 `isDeviceBlocked` 只认 `code === -1`，于是坏设备永不退役。83 台设备死到只剩 1 台，`acquire` 又用 `find` 取首台（3 个 worker 全挤同一台），最后一台也坏了之后就再也补不上任何章节——表现为每本书都「缺 2 章」，追更跑完 0 章更新。

修法三处：① 判定放宽到「HTTP 200 但 data 为空」，不再死盯某个码；② `acquire` 改为优先选用得最少的设备，避免并发全挤一台；③ 配额重试计数（`quotaTries`）与普通错误重试（`tries`）分开，一台坏设备不会试 3 次就把章节判死。新增 `device-pool-test.mjs` 14 条专测。

**v2.1.0 新增**。倒序渲染只反转 DOM 顺序、`data-i` 始终存原章节下标——若按 DOM 下标匹配，倒序下高亮和点击都会错位。返回书架不能无条件 `history.back()`：从外部直接打开 `/reader/<id>` 时 referrer 为空，`back()` 会退出应用。

## 五、移出书架（数据安全）

| 能力 | 实现位置 | 断言 |
|---|---|---|
| 移出时**不物理删除**，移到 `.cache/.trash/<时间戳>/` | `removeBook` | `[ ]` |
| 回收目录内文件可读回 | `trash-test.mjs` | `[ ]` |
| 移出后不在书架列表 | `scanBooks` 正则不匹配 `.trash` | `[ ]` |
| 确认弹层明确告知「可找回」 | `app.html confirm` | `[ ]` |
| 非法 bookId 被拒绝 | `removeBook` 正则校验 | `[ ]` |

**这条是踩坑换来的**：早期用 `unlink` 直接删，误删过两本书的缓存。

## 六、桌面应用形态

| 能力 | 实现位置 | 断言 |
|---|---|---|
| 桌面 + 开始菜单快捷方式 | `make-shortcut.ps1` | `[ ]` |
| 快捷方式指向用户自己的 node，非 WorkBuddy 托管路径 | 候选顺序 | `[ ]` |
| 双击无控制台黑框（自脱离） | `server.mjs` spawn 自身 | `[ ]` |
| 启动器确认服务真的能响应才退出 | 轮询 `probe()` | `[ ]` |
| 子进程起不来时回退到前台跑，不静默失败 | 同上 | `[ ]` |
| 单实例：重复双击复用，不起第二个 | `reuseIfRunning` | `[ ]` |
| 探活校验 `app: 'fanqie-reader'` 标识 | `probe()` | `[ ]` |
| 陈旧 instance.json 不导致误连他方服务 | `probe()` 校验 | `[ ]` |
| 复用实例的进程会自行退出，不残留 | `startIdleTimer` 延后到 listen 后 | `[ ]` |
| 关窗后空闲 15 分钟自动退出 | `IDLE_MS` | `[ ]` |
| 断电重启后不弹「恢复页面」气泡 | 浏览器启动参数 | `[ ]` |
| 启动异常记入 `logs/app.log` | `logLaunch` | `[ ]` |

## 六之二、名字与图标（v2.1.7）

| 能力 | 实现位置 | 断言 |
|---|---|---|
| 顶栏 ⚙ 打开「外观与名称」面板 | `#btnLook` / `#maskLook` | `[ ]` |
| 可改应用名称，顶栏与标题同步变 | `POST /api/identity` / `paintLook` | `[ ]` |
| 名称落盘到 `.cache/identity.json`，重启不丢 | `saveIdentity` | `[ ]` |
| 空名称被拒（不清空界面） | `sanitizeName` 返回空 → 400 | `[ ]` |
| 名称里的路径非法字符被清洗 | `sanitizeName` 正则 | `[ ]` |
| 可换图标：任意图片 → 7 尺寸 ICO | `setIcon` / `app-icon.mjs` | `[ ]` |
| **ICO 小尺寸必须是 DIB 帧，256 用 PNG**（全 PNG 会被资源管理器拒绝） | `rasterize` / `PNG_MAX` | `[ ]` |
| **换图标生成带内容 hash 的新文件名**（路径不变则缓存不失效） | `versionedPath` / `createHash` | `[ ]` |
| 同一张图重复选不堆垃圾文件 | `versionedPath` 用 hash 而非时间戳 | `[ ]` |
| 换图后旧图标文件被清掉 | `pruneIcons` | `[ ]` |
| 非正方形图片按中心裁切，不变形 | `fit: 'cover', position: 'centre'` | `[ ]` |
| 顶栏显示当前图标 | `#brandIcon.on` | `[ ]` |
| 可一键还原内置名称与图标 | `resetIcon` / `#btnLookReset` | `[ ]` |
| 改完自动重建桌面与开始菜单快捷方式 | `POST /api/identity/apply` | `[ ]` |
| 改名后清掉旧名字的 `.lnk`，不留两个图标 | `Remove-StaleShortcuts` | `[ ]` |
| 快捷方式脚本读 `identity.json`，不写死名字/图标 | `make-shortcut.ps1` | `[ ]` |
| CLI 也能改：`rename <名字>` / `icon <图片\|--reset>` | `fanqie.mjs` | `[ ]` |
| 多窗口同时开着时改名，另一个窗口跟着变 | SSE `identity` 事件 | `[ ]` |

**这条是用户反馈换来的**：v2.1.6 及以前，名字和图标写死在 `make-shortcut.ps1` 里。用户在桌面图标的「属性」里改名字、换图标，改的只是 `.lnk` 这一个文件——从来没进过任何配置源，所以下次重跑安装/重建快捷方式就被原样覆盖回去，看起来就是「改了没生效」。

现在 `.cache/identity.json` 是唯一真相源，快捷方式只是它的投影。改一次就一直生效，重建多少次都跟着配置走。

**v2.1.8 关键修复**：换了图标，桌面上显示的是**蓝底白圆的 Windows 默认图标**。两个原因叠在一起：

1. **ICO 帧格式错了**。`app-icon.mjs` 早就有正确的 DIB 实现，但磁盘上的 `icon.ico` 和 `.cache/app.ico` 是旧版「全 PNG 帧」的产物——从没被新逻辑重新生成过。Windows 只对 256×256 这一档认 PNG，128 及以下必须是未压缩 32 位 DIB 帧，否则资源管理器**拒绝整个图标**、退回默认图标。
2. **图标路径不变，缓存永不失效**。每次换图都覆盖同一个 `.cache/app.ico`，而 Windows 图标缓存按路径记——路径没变就不会重新解码，哪怕文件内容已经换了。

修法：≤128 用 DIB、256 用 PNG；换图生成 `app-<内容hash>.ico`，路径必然变，缓存必然 miss。同时 `make-shortcut.ps1` 重建后广播 `SHCNE_ASSOCCHANGED` 让 shell 重读。

## 七、命令行

| 命令 | 断言 |
|---|---|
| `app` / `gui` 启动桌面版 | `[ ]` |
| `shelf` 生成单文件书架页 | `[ ]` |
| `list` / `ls` 列出书目 | `[ ]` |
| `search <关键词>` | `[ ]` |
| `info <id\|链接>` | `[ ]` |
| `add` / `read` 下载 | `[ ]` |
| `update` / `up` 追更 | `[ ]` |
| `auto <id> on\|off` 开关 | `[ ]` |
| `rm` / `remove` 移出书架 | `[ ]` |
| `txt <id>` 导出纯文本 | `[ ]` |
| `rebuild [id]` 按当前模板重建阅读器 | `[ ]` |
| `rename <名字>` 改应用名并重建快捷方式 | `[ ]` |
| `icon <图片路径>` / `icon --reset` 换图标或还原 | `[ ]` |
| `node seed-fixture.mjs [--clean]` 造/清离线测试数据 | `[ ]` |

## 七之二、分发与安装（v2.1.2 起）

| 能力 | 实现位置 | 断言 |
|---|---|---|
| **一条命令完成安装** | `node install.mjs` | `[ ]` |
| 安装过程无需人工判断（自动降级、明确成功信号） | `install.mjs` 三通道 + `INSTALL_OK` | `[ ]` |
| 依赖安装自动降级：直连 → 国内镜像 → 探测本地代理 | `install.mjs installDeps` | `[ ]` |
| 安装幂等，重复执行不坏 | `install.mjs` 各步先检查后执行 | `[ ]` |
| 非 Windows 跳过图标而非报错 | `install.mjs makeShortcut` | `[ ]` |
| 失败时给出原因与下一步动作，不静默 | `install.mjs` 各分支 | `[ ]` |
| 给 AI 执行的安装指令 | `SETUP.md` | `[ ]` |
| 教用户怎么跟朋友开口 / 怎么应对报错 | `SHARE.md` | `[ ]` |
| 新克隆的仓库无书籍数据也能跑通全部测试 | `seed-fixture.mjs` + `run-all.mjs` 自动造数 | `[ ]` |
| 测试脚本不写死本机用户名/盘符 | `test-env.mjs` 统一解析 | `[ ]` |
| 造数是幂等的，不污染真书（有真书则跳过） | `seed-fixture.mjs` 的 id 段限定 | `[ ]` |
| 测试依赖已声明，`npm install` 一次装全 | `package.json` devDependencies | `[ ]` |

## 八、服务端接口

| 路由 | 断言 |
|---|---|
| `GET /` 应用界面 | `[ ]` |
| `GET /reader/<id>` 阅读器 | `[ ]` |
| `GET /cover/<id>` 封面 JPEG（校验文件头） | `[ ]` |
| `GET /api/shelf` | `[ ]` |
| `GET /api/search?q=` | `[ ]` |
| `GET /api/book?id=` | `[ ]` |
| `GET /api/ping` 返回 `app` 标识 | `[ ]` |
| `GET /api/events` SSE，首帧 hello | `[ ]` |
| `GET /api/open-dir` | `[ ]` |
| `POST /api/add` | `[ ]` |
| `POST /api/update` | `[ ]` |
| `POST /api/toggle` | `[ ]` |
| `POST /api/remove` | `[ ]` |
| `POST /api/txt` | `[ ]` |
| `POST /api/abort` | `[ ]` |
| `GET /api/prefs` 全局偏好 | `[ ]` |
| `POST /api/prefs` 合并式写入，未知主题返回 400 | `[ ]` |
| `GET /api/progress?id=` 单本 / 不带 id 查全部 | `[ ]` |
| `POST /api/progress` 非法 id 返回 400 | `[ ]` |
| `GET /api/identity` 返回名称 + 图标地址 | `[ ]` |
| `POST /api/identity` 改名，空名 400 | `[ ]` |
| `POST /api/identity/icon` 接收 dataURL 换图标，非图片 400 | `[ ]` |
| `POST /api/identity/icon/reset` 还原内置图标 | `[ ]` |
| `GET /api/icon` 返回 PNG 预览 | `[ ]` |
| `POST /api/identity/apply` 重建快捷方式 | `[ ]` |
| 未知路由 404 | `[ ]` |
| 非法 bookId 返回 400 | `[ ]` |
| 只监听 127.0.0.1，不对局域网暴露 | `[ ]` |

## 九、技术约束（不能破）

| 约束 | 原因 |
|---|---|
| `core.mjs` 是唯一业务实现，CLI 与 GUI 不得各写一套 | 双份逻辑必然漂移 |
| 单设备约 100–180 请求后被静默限流（HTTP 200 + 空 body） | 必须设备池轮换，不能靠状态码判断 |
| 封面 HEIC 只能原样 GET，改扩展名 403 | 换 URL 就抓不到图 |
| `.bat` 必须 CRLF + 纯 ASCII | LF 换行双击报错；中文在 cmd 代码页下被截断 |
| Git 仓库不提交 `books/` `covers/` `.cache/` `书架.html` | 含书籍正文与个人书单 |
| 访问番茄需剥掉 WorkBuddy 注入的代理 | 内部代理不通公网 |
| 改建 `template/reader.html` 后必须跑 `node fanqie.mjs rebuild` | 阅读器是模板+数据烤合的单文件，已下载的书不会自动跟随模板更新 |
| 主题配色只能在 `theme.mjs` 里改，不得在模板里硬编码 | 三个页面各写一份必然漂移，出现"书架换了、阅读器没换" |
| 用户偏好与阅读进度必须存磁盘，不得只放 localStorage | localStorage 绑定 origin；端口一变（或清浏览器数据）全部失效 |
| 服务端口必须固定（47887 起，被占则顺延） | 端口随机 = origin 随机 = 浏览器侧设置与进度全丢 |
| 模板里的 `__THEME_CSS__` / `__THEME_META__` 占位符由构建时替换 | 漏替换会把占位符原样输出到页面，主题直接失效 |
| 自检脚本必须通过环境变量把偏好/进度/实例记录改到独立文件 | 否则测试写死的假进度（第 8 章）会盖掉用户真实阅读位置；单实例测试还会删掉真实 `instance.json` |
| 环境变量路径用 `envPath()` 解析，不要 `join(CACHE, ...)` | `join('.cache', '.cache/x.json')` 会变成 `.cache/.cache/x.json`，隔离形同虚设 |
| 配额耗尽判定必须认「200 + data 为空」，不能只认某个固定 code | 服务端换过码（-1 → 110），死盯一个码会让设备池悄悄失去自愈能力，追更静默失效 |
| 设备分配优先选用得最少的，不要用 `find` 取首台 | 并发 worker 会全挤在同一台，那台撞配额整批章节一起失败 |
| 应用名与图标必须落在 `.cache/identity.json`，不许写死在脚本里 | 写死的话用户在快捷方式「属性」里手改，下次重建就被覆盖，表现为「改了没生效」 |
| 名字会进文件名和 `.lnk`，写入前必须清洗路径非法字符 | 含 `/ \ : * ? " < > \|` 的名字会写出非法路径或建不出快捷方式 |
| `.lnk` 的文件名就是显示名，改名必须新建 + 删旧的 | 只改目标不删旧文件，桌面会剩两个图标，用户以为改名失败 |
| 模板里的 `__APP_NAME__` 用 `replace(fn)` 形式替换 | 字符串形式的替换参数会把名字里的 `$&` `` $` `` 当成替换模式展开 |
| 串行写入队列必须自带失败恢复（`.catch(() => {})`） | 一次 rejected 会让后续所有 `.then` 短路，表现为「一次报错后全都存不进去」 |
| 自检必须能彻底关掉快捷方式重建（`FANQIE_NO_SHORTCUT=1`） | 测试重建桌面快捷方式是用户可见的副作用，「跑了但碰巧没造成伤害」不算隔离 |
| ICO 里 ≤128 的帧必须是 32 位 DIB，不能用 PNG | 资源管理器只对 256 档认 PNG，其余用 PNG 会**拒绝整个图标**，桌面退回蓝底白圆的默认图标 |
| 换图标必须换文件名（内容 hash），不能覆盖同一个 app.ico | Windows 图标缓存按路径记，路径不变就不会重新解码，换了内容桌面还是旧图 |
| `make-shortcut.ps1` 必须保持纯 ASCII | PS 5.1 读无 BOM 文件按 ANSI 解析，中文注释会乱码并导致语法错误 |

## 十、测试套件

| 脚本 | 覆盖 | 当前 |
|---|---|---|
| `run-all.mjs` | 一键全跑 | 全绿 |
| `server-smoke.mjs` | 服务端 61 条（含偏好/进度/主题注入/身份接口） | 61/61 |
| `device-pool-test.mjs` | 设备配额识别与退役 14 条（含 code=110 回归） | 14/14 |
| `identity-test.mjs` | 名称与图标 51 条（落盘、清洗、ICO 帧格式、脚本不硬编码） | 51/51 |
| `logic-test.mjs` | 追更规则 6 条固定用例 + 按实际书目逐本验证 | 全绿 |
| `trash-test.mjs` | 删除保护 9 条 | 9/9 |
| `shelf-smoke.mjs` | 书架页 22 条 | 22/22 |
| `reader-test.mjs` | 阅读器功能 67 条（含全局偏好/主题/进度） | 67/67 |
| `baseline-guard.mjs` | 功能完整性静态守卫 169 条（含数据安全 5 条 + 偏好主题 18 条 + 自检隔离 8 条 + 设备配额 5 条 + 身份 16 条） | 169/169 |
| `coldstart-test.mjs` | 冷启动 11 条 | 11/11 |
| `look-ui-test.mjs` | 真实浏览器跑外观面板全链路（改名/换图标/还原） | 15/15 |
| `shot-app.mjs` | 界面截图 + JS 错误数 | 0 错误 |
| `shot-theme.mjs` | 7 套主题真实渲染 + 跨页跟随 | 14/14 |
| `install.mjs` | 一键安装（环境检查→依赖→自检→建图标） | 输出 INSTALL_OK |

---

## 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v2.0.0 | 2026-11-26 | 初版基线：桌面应用 + 加书 + 按书追更 + 完结跳过 |
| v2.1.0 | 2026-11-26 | 阅读器返回书架 / 行间距 5 档 / 目录倒序；新增 `rebuild` 命令 |
| v2.1.1 | 2026-11-27 | 可分发性：SETUP.md 安装流程、seed-fixture 离线造数、测试路径自解析 |
| v2.1.2 | 2026-11-27 | 一键安装 install.mjs（自动降级 + 明确成功信号）；SHARE.md 分享引导 |
| v2.1.3 | 2026-11-27 | 数据安全：清理测试数据严格限定 id（禁止模糊匹配）；并发安全（假书 id pid 隔离、端口/实例可配）；安装重入锁 |
| v2.1.4 | 2026-11-30 | 字号/字体/行距/主题改为全局共用并落盘；主题扩至 7 套且书架阅读器共用同一来源；阅读进度落盘、端口固定，修复追更后痕迹被重置 |
| v2.1.5 | 2026-12-02 | 自检隔离：偏好/进度/实例记录改到独立文件，修复跑一次测试就把用户书翻到第 8 章的问题；守卫加 7 条隔离断言 |
| v2.1.6 | 2026-12-02 | 修复追更完全失效：配额耗尽识别码从 `-1` 变 `110` 导致设备永不退役；`acquire` 改为选最少使用；配额重试独立计数。新增 `device-pool-test.mjs` 14 条 |
| v2.1.7 | 2026-12-02 | 应用名与图标可自定义并落盘（`.cache/identity.json`）：快捷方式脚本改为读配置而非硬编码，修复「在属性里改了没生效」；改名后自动清理旧 `.lnk`；新增 `rename` / `icon` 命令、`identity-test.mjs` 45 条、`look-ui-test.mjs` 15 条 |
| v2.1.8 | 2026-12-02 | 修复换图标后桌面显示蓝底白圆默认图标：ICO ≤128 帧改用 32 位 DIB（全 PNG 会被资源管理器拒绝整个图标）；换图生成带内容 hash 的新文件名，破解 Windows 按路径缓存；重建后广播 `SHCNE_ASSOCCHANGED`。`identity-test` 45 → 51 条，守卫 167 → 169 |