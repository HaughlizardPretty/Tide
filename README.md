# Tide · 本地下载器

> 静水流深。一个从零搭建的 Windows BitTorrent 桌面下载器：支持磁力链接、`.torrent`、断点续传、暂停/继续、做种与本机限速。

Tide 由 **Electron + Vue 3 + TypeScript** 的桌面界面和 **Python 3.13 + libtorrent 2.1.3** 的下载引擎组成。界面走「深海墨水 + 海玻璃」的暗色视觉风格，所有任务数据与文件都留在本机，没有云服务、遥测或账号。

![Tide 完成任务后的主界面](docs/screenshots/11-final-library.png)

## 功能

- **两种入口**：粘贴/输入 `magnet:` 磁力链接，或通过文件对话框选择 `.torrent`；也可以把 `.torrent` 文件拖进窗口。
- **真实 BitTorrent 引擎**：Python 侧进程持有 libtorrent session；DHT、本地节点发现与 tracker 由引擎处理。
- **断点续传**：暂停、退出和周期性保存 libtorrent resume data（含种子元数据）；关闭整个应用后重新打开，任务进度仍在，可接着下载。已暂停的任务重启后保持暂停，只有点击继续才会恢复传输。
- **任务控制**：暂停 / 继续、重新校验、移除任务（可选择同时删除本地文件）。
- **任务详情**：进度、下载/上传速度、做种与连接数、分享率、剩余时间、文件列表、保存路径、添加时间、信息哈希。
- **做种与分享**：下载完成后继续做种，实时查看上下行速度和分享率。
- **本机设置**：更改默认下载目录、设置全局下载/上传限速（0 表示不限，1 MB/s = 1024 KB/s），即时生效。
- **整理与查找**：按状态筛选任务，按名称或哈希搜索；复制完整信息哈希；在资源管理器中定位保存目录。
- **托盘与关闭**：点关闭先弹原生提示，默认「最小化到托盘」并继续传输；选择「直接关闭」会先暂停所有任务再退出。单击/双击托盘图标恢复窗口；悬停托盘图标可看到任务数量、实时总速度，以及前两条任务的进度与下载/上传速度；托盘菜单可显示窗口或退出（退出同样先暂停全部任务）。
- **键盘与无障碍**：自定义窗口控件、可见焦点、`Ctrl+,` 打开设置、`Ctrl+F` 搜索、`Esc` 关闭浮层，尊重 `prefers-reduced-motion`；任务行不再嵌套交互控件，弹窗有焦点圈定与归还、正确的标签关联与错误播报，页面语言、标题层级与 landmark 完整。
- **克制的视觉层次**：深海墨水底、实色海玻璃面板、细边框与少量状态色；仅保留 Sparkline 这类承载数据的图表，不用大面积渐变、光晕或毛玻璃堆叠装饰。

| 添加磁力链接 | 设置与限速 |
| --- | --- |
| ![添加磁力链接](docs/screenshots/03-add-magnet.png) | ![偏好设置](docs/screenshots/02-settings.png) |

| 下载中 | 暂停并保留进度 | 重启后自动恢复 |
| --- | --- | --- |
| ![下载中](docs/screenshots/04-downloading.png) | ![暂停](docs/screenshots/05-paused.png) | ![重启恢复](docs/screenshots/07-restored-after-restart.png) |

![直接关闭后重新启动，任务保持暂停](docs/screenshots/12-direct-close-restored-paused.png)

## 直接运行

构建产物位于 `dist/`：

| 产物 | 用法 |
| --- | --- |
| `dist/Tide-Setup-0.1.0.exe` | NSIS 一键安装包（101,055,939 字节，SHA-256 `5AE25746E7ECEDD72F048BF588111F498ED9E47F79CE9F57D62F9229F0597A8C`）。双击后自动安装到当前用户目录（`%LOCALAPPDATA%\Programs\tide`），并创建桌面和开始菜单快捷方式。此前安装流程已在本机用交互模式验证；本次托盘功能后的重建产物已用 `win-unpacked` 目录版通过完整 E2E（含托盘与直接关闭）。 |
| `dist/win-unpacked/Tide.exe` | 免安装目录版；整个 `win-unpacked` 文件夹需一起保留。 |

系统要求：Windows 10/11 x64。首次打开若系统弹出未知发布者提示，是因为该本地构建**没有商业代码签名证书**，可选择「更多信息 → 仍要运行」。

> 提示：在本自动化的 DSH 宿主会话里，静默参数 `/S` 启动安装器会在 NSIS 的 `System.dll` 中崩溃；直接双击、走默认交互安装（本项目为 oneClick 安装器）则已成功安装。正常桌面环境请直接双击安装包。

数据默认位于 `%APPDATA%\Tide`（设置、任务记录、resume 数据与 `logs/engine.log`）；默认下载目录为系统下载文件夹下的 `Tide`，可在「设置」里修改。

## 架构

```
renderer (Vue 3 + Pinia)
   │  window.tide：仅暴露白名单方法（contextIsolation + sandbox）
preload
   │  IPC invoke / event
main (Electron 33 + TypeScript)
   │  stdin/stdout：每行一个 JSON 请求 / 响应 / state 事件（约 500ms 一次快照）
Python sidecar：python -m tide_backend
   └─ libtorrent 2.1.3（真实 session、续传、做种、限速）
```

- `src/main/backend-bridge.ts` 负责拉起、守护侧进程，并在异常退出时按退避策略重启；退出前请求保存 resume。
- `backend/tide_backend/engine.py` 封装 libtorrent；`store.py` 原子写入 JSON；`protocol.py` 做行分隔 JSON 协议分发。
- `src/renderer/src/` 是 Pinia store、纯函数工具与 Vue 组件；不直接接触 Node 或 Python。
- 打包时 `scripts/prepare-backend.mjs` 将便携 CPython、libtorrent、后端源码组装到 `backend-dist/`，并作为 `resources/backend-dist` 随应用分发；最终用户不需要另装 Python。

### 目录

```
tide/
├─ src/
│  ├─ main/          Electron 主进程、后端桥、IPC
│  ├─ preload/       contextBridge 白名单 API
│  ├─ shared/        主进程与渲染层共享的 TypeScript 类型/接口
│  └─ renderer/      Vue 界面：components / stores / lib / styles
├─ backend/
│  ├─ tide_backend/  引擎、存储、协议、__main__
│  └─ tests/         pytest：真实本机 libtorrent 做种/下载
├─ scripts/          后端测试、E2E、后端组装、无障碍审计
├─ build/            图标资源
├─ docs/
│  ├─ superpowers/   设计记录、实施计划
│  └─ screenshots/   真机 E2E 截图
├─ electron-builder.yml
└─ electron.vite.config.ts
```

## 从源码开发

前置：Node.js 20+、pnpm（本项目在 Node 24 / pnpm 12 上验证）、[uv](https://docs.astral.sh/uv/)（管理 Python 3.13）。

在 PowerShell 中：

```powershell
cd tide
pnpm install

# 安装/准备 Python 3.13，并在 backend/.venv 安装 libtorrent 与 pytest
uv python install 3.13
uv venv backend\.venv --python 3.13
uv pip install --python backend\.venv\Scripts\python.exe -r backend\requirements-dev.txt

pnpm dev          # electron-vite 开发模式
```

常用检查：

| 命令 | 说明 |
| --- | --- |
| `pnpm typecheck` | `tsc`（main/preload）+ `vue-tsc`（renderer） |
| `pnpm test` | Vitest 单元测试：格式/速率/ETA/筛选，以及托盘 tooltip 文案与 127 字符上限 |
| `pnpm test:backend` | 用 `backend/.venv` 跑 pytest：本地真实 libtorrent 做种↔下载 |
| `pnpm test:a11y` | 真实 Electron + axe-core（WCAG A/AA、best-practice）扫描六种界面状态，并检查键盘/焦点与最小窗口布局；有违规时退出码非零 |
| `pnpm build` | 生成 `out/`（main / preload / renderer） |
| `pnpm e2e` | 先 `pnpm build`；启动真实 Electron 与本地做种器，驱动整个界面流程并把截图写入 `docs/screenshots/` |

E2E 覆盖：设置下载目录 → 粘贴磁力并添加 → 看到真实进度 → 读取托盘 tooltip（任务名/进度/速度）→ 点关闭并选择默认「最小化到托盘」→ 窗口隐藏期间进度继续增长、tooltip 继续刷新 → 恢复窗口 → 暂停 → 完全退出应用 → 重启后恢复原进度并持续保持暂停 2.8 秒 → 点击继续后完成 → 下载文件 SHA-256 校验 → 复制完整信息哈希 → 移除并删除文件 → 通过文件对话框添加 `.torrent` → 再次完成并校验 → 最终截图 → 点击关闭并选择「直接关闭」→ 进程退出且 `tasks.json` 中所有任务 `paused=true` → 重启后任务仍暂停、不会自动继续。

- 它会启动仅绑定 `127.0.0.1` 的临时 tracker 与一组 732,000 字节的测试文件，不访问外部种子。运行 `pnpm e2e` 前需已完成 `pnpm build` 且后端测试环境可用。
- 当前自动化宿主会话若没有可用的系统剪贴板，E2E 会探测后用内存剪贴板替身，并明确记录日志；它仍验证界面按钮、主进程 `clipboard.writeText` 收到的完整 40 位哈希，以及「从剪贴板粘贴」的往返。正常桌面会话走系统剪贴板。
- 需要指定其它 Electron 可执行文件时设 `TIDE_ELECTRON_EXE`；用已打包应用跑同一套 E2E 时设 `TIDE_PACKAGED_EXE` 指向 `Tide.exe`（已用它验证过安装目录版加载内置引擎）。

## 打包

```powershell
pnpm prepare:backend   # 复制便携 Python + libtorrent + 后端 → backend-dist/
pnpm dist:dir          # prepare:backend + build + electron-builder --win dir → dist/win-unpacked
pnpm dist             # 同上，但输出 NSIS 安装包 → dist/Tide-Setup-0.1.0.exe
```

- `electron-builder.yml` 的 `electronDist` 指向 `node_modules/electron/dist`，复用 pnpm 已安装的 Electron 33.4.11，不重复下载 Electron 压缩包。
- 设备上没有全局缓存的 NSIS/winCodeSign 工具时，electron-builder 首次打包会自动下载；网络受限时可设 `ELECTRON_BUILDER_BINARIES_MIRROR` 指向镜像，并把 `ELECTRON_BUILDER_CACHE` 设到一个有写权限的目录。
- 生成 NSIS 安装包需要 electron-builder 的 NSIS 工具；它也会把已组装好的 `backend-dist` 一起打进安装目录。

## 边界与已知限制

- 仅支持 Windows x64；未构建 macOS / Linux 版本。
- 未实现代理、私有 tracker 登录/Cookie、单任务选择性下载文件、UPnP/NAT-PMP 面板、计划任务或 RSS。
- 速度取决于种子健康度、tracker/DHT 可达性与网络环境；与其它 BT 客户端一样，公网做种的可连接性会影响速度。请只下载和分享你有权获取的内容。
- 当前构建未签名、未做自动更新；项目仍在早期版本（0.1.0），重要数据请自行备份。
- 应用本身不包含内容搜索或任何第三方加速服务。

## 验证记录（2026-12-31）

- `pnpm test:backend`：**14 passed**（真实 loopback libtorrent 播种/磁力/断点续传/暂停/限速/resume 等）。其中 `test_paused_state_survives_restart` 覆盖修复前会失败的回归场景：已暂停且下载过的任务重启后，经过多次会话状态更新仍保持暂停、进度不前进；显式调用 `resume` 后才继续增长。新增 `test_pause_all_pauses_downloading_and_seeding_tasks` 覆盖同时暂停下载中的任务和做种中的任务，并断言 `tasks.json` 中全部 `paused=true`。
- `pnpm typecheck`：通过；`pnpm test`：**17 passed**（3 个文件：渲染层 11 + 托盘 tooltip 6）；`pnpm build`：通过；`pnpm test:backend`：**14 passed**。
- **UI 无障碍/视觉收敛（P0 → P1 → P2）**：P0 修复任务行交互嵌套、标题层级与对比度；P1 补全 tablist/tab/tabpanel 方向键与 roving tabindex、`aria-invalid`/错误关联、弹窗地标与焦点归还、最小窗口滚动布局；P2 把面板、任务行、抽屉、空态与 Toast 的装饰性渐变、光晕、毛玻璃和底纹收为实色 + 细边框 + 轻阴影。`pnpm test:a11y`：欢迎页、设置、添加磁力、添加报错、已有任务列表、任务详情六个状态全部 **0 violations**（每状态另有一条 `color-contrast` 自动判定为 incomplete 的提示，来自渐变图的像素边界；已按语义色把正文/次文/弱文/焦点环对比度提升至 AA，保留人工复核说明）。
- 断点续传压力回归：在修复「写盘完成前就请求保存 resume」的竞态后，断点恢复压力脚本 8/8 通过，单测连续重复 10 次通过；每次重启都恢复到 22.5%（9 个已完成片全部保留），没有从头重下。
- 真实 Electron + Python 引擎 E2E（UI 修复后，源码构建）：通过；重启后恢复到 9.0%，并保持暂停状态 2.8 秒不动，点击继续后最低进度仍为 9.0% 直至完成；磁力与 `.torrent` 两条下载链路、文件哈希、复制哈希、移除并删除文件均通过。
- **暂停自动恢复修复的根因与验证**：libtorrent 默认同时设置 `paused` 和 `auto_managed`；把两者一起用于恢复已暂停任务时，auto-manager 在首次状态更新时会清除 `paused`，导致任务在用户未点击继续时自动开始。修复后，暂停任务恢复时移出自动管理队列，用户点继续时才重新加入。修复前新增回归断言可稳定复现失败，修复后通过。
- **最终打包版验证（UI 修复后）**：重新运行 `pnpm prepare:backend`、`pnpm build` 和 `electron-builder --win nsis` 生成最终安装包（100,981,044 字节，SHA-256 `79B107A3C09D9CC44AD4C2ACDAE4252D4A37B0A80A53BAA77D286452AA865930`）。`dist/win-unpacked/resources/app.asar` 内含新的渲染资源 `index-BNL3VouL.css` 与 `index-B5Foh_gg.js`；源码、`backend-dist`、`dist/win-unpacked` 的 `engine.py` SHA-256 仍一致（`B33DE32C0FB1BA49C6FC2859A65E8280049172E0644891ED27E7B509E6D12844`）。将最终 `dist/win-unpacked` 复制到普通用户临时目录，以 `TIDE_PACKAGED_EXE` 运行完整 E2E：通过；重启后暂停任务在 2.8 秒观察窗口内保持 `paused=true`、进度 11.2% 不变，点击继续后最低进度仍为 11.2% 直至 100%。磁力与 `.torrent` 两条下载链路、文件哈希、复制信息哈希、移除并删除文件全部验证成功；应用以 `isPackaged=true` 启动，使用内置 `resources/backend-dist` 引擎（libtorrent 2.1.3.0）。更早的安装版验证确认过 `%LOCALAPPDATA%\Programs\tide` 路径、桌面与开始菜单快捷方式和内置引擎加载正常。
- **托盘与关闭行为（本次新增）**：`pnpm typecheck`、`pnpm test`（17 passed）、`pnpm test:backend`（14 passed）、`pnpm build`、`pnpm test:a11y`（六状态 0 violations）全部通过。源码构建真实 Electron E2E：点关闭后原生（测试中 stub）提示的两个按钮/默认项正确；窗口隐藏到托盘时进度从 11.2% 继续到 13.4%，tooltip 显示 `seed-content · 13.4% · ↓ 16.28 KB/s` 并持续刷新；直接关闭后进程退出且 `tasks.json` 中任务 `paused=true`，重新启动后 1.8 秒观察窗内保持暂停。另用真实主进程原生 `dialog.showMessageBox` 通过 Windows UI Automation 核对了主文案与按钮「最小化到托盘」「直接关闭」。打包版：`dist/Tide-Setup-0.1.0.exe` 101,055,939 字节、SHA-256 `5AE25746E7ECEDD72F048BF588111F498ED9E47F79CE9F57D62F9229F0597A8C`；`dist/win-unpacked/Tide.exe` SHA-256 `D4D0DCE95B6DB197CAB5DBE20489B478B017FB5794E925E6959A9B5B503DC053`；`resources/tray.ico` 已随包携带。将最终 `win-unpacked` 复制到普通用户临时目录后用 `TIDE_PACKAGED_EXE` 跑完整 E2E 通过：隐藏期间 9.0%→13.4% 继续下载、tooltip 实时刷新、暂停/重启/续传、直接关闭后暂停全部并重启保持暂停。源码与打包版 `engine.py` SHA-256 同为 `501A7D2629706604CC322F207A7D4115A7B21633F570442F0C5CB3A77B8F9114`。
- 构建环境限制：从 DSH 工作区直接启动复制出的 Electron 二进制会被宿主的 ACL/完整性问题拦截；因此本机截图/E2E 使用了可正常启动的 Electron 33 二进制，打包后的可运行性测试则安装在普通用户目录后进行。这不是应用逻辑差异。

---

Apache License 2.0 © 2026 Tide
