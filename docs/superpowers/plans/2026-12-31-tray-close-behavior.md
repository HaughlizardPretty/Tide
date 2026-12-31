# Tide Tray & Close Behavior Implementation Plan

**Status:** 已完成（2026-12-31；typecheck、17 单测、14 后端测试、源码/打包版 E2E、a11y 全绿）。

**Goal:** 关闭窗口时弹出选择（默认最小化到托盘，可直接关闭并暂停全部任务）；最小化到托盘时传输继续；悬停托盘图标看到任务进度与速度。

**Architecture:** Python 后端新增 `torrent.pause_all`，复用单任务 `pause()` 的暂停/持久化路径。Electron 主进程持有 `Tray`，根据 `BackendBridge` 事件刷新 tooltip；拦截窗口 `close`，用原生 `dialog.showMessageBox` 让用户选择。任何退出路径在 `before-quit` 中先 `torrent.pause_all` 再停 sidecar。tooltip 文案是纯函数，可单测。

## Behaviors

- 点标题栏关闭、Alt+F4 或其他窗口关闭请求：弹出提示。按钮 1「最小化到托盘」（默认/取消按钮），按钮 2「直接关闭（暂停全部任务）」。
- 选择最小化：`win.hide()`，主进程、sidecar、任务均继续；托盘单击/双击、第二实例或托盘菜单重新显示窗口。
- 选择直接关闭：调用 `app.quit()`；`before-quit` 先请求 `torrent.pause_all`（只包含非暂停任务时也算成功），然后 `bridge.stop()`，最后退出。
- 托盘右键菜单至少包含「显示 Tide」「退出 Tide」；菜单退出同样走暂停全部再退出的流程。
- `tray.setToolTip` 在每次引擎事件后更新。文案：离线/启动状态；无任务；下载中数量+总速度+前两条任务进度与速度；无下载时显示做种/暂停状态。名字截断，总长 ≤ 127 字符。
- 打包时通过 `extraResources` 将 `build/icon.ico` 复制为 `tray.ico`；开发态用 `build/icon.ico`。
- `TIDE_E2E=1` 时在主进程暴露只读测试钩子，仅用于自动化读取当前 tooltip 与复用托盘点击的显示函数。

## Tasks

1. **后端 pause_all（TDD）**
   - Add: `backend/tests/test_engine.py::test_pause_all_pauses_downloading_and_seeding_tasks`（先写并跑红）。
   - Modify: `backend/tests/test_protocol.py` 断言 `torrent.pause_all` 成功返回暂停数量。
   - Implement: `TorrentEngine.pause_all() -> {"paused": int}`；`protocol._dispatch` 增加 `torrent.pause_all`。
2. **tooltip 纯函数（TDD）**
   - Add: `src/main/tray-tooltip.spec.ts`（先写并跑红）。
   - Add: `src/main/tray-tooltip.ts`，导出 `buildTrayTooltip(snapshot, status)` 与 `TRAY_TOOLTIP_MAX_LENGTH = 127`。
3. **主进程集成**
   - Modify: `src/main/index.ts`：内联 `resolveTrayIcon()` 解析开发/打包图标路径；Tray 创建与显示窗口；close 拦截与对话框；before-quit 先 pause_all；移除 window-all-closed 的立即退出；E2E 只读测试钩子。
   - Modify: `electron-builder.yml`：extraResources 增加 tray.ico。
4. **E2E 断言（先于主进程实现写）**
   - Modify: `scripts/dev-e2e.mjs`：launchApp 设置 `TIDE_E2E=1`；下载中读取托盘 tooltip，验证任务名/进度/速度；stub `dialog.showMessageBox` 返回「最小化到托盘」，点击标题栏关闭，断言窗口隐藏、bridge 仍 ready、进度继续增加、tooltip 仍更新；弹出 `showMainWindow` 后窗口可见；对已做种任务 stub 返回「直接关闭」，确认进程退出且 `tasks.json` 中 paused=true，重新启动后 UI 显示暂停且进度保持。
5. **验证**
   - `pnpm typecheck`、`pnpm test`、`pnpm test:backend`、`pnpm build`、`pnpm test:a11y`、`pnpm e2e`（真实 Electron）。

## Review Focus

- 关闭对话框打开时重复点关闭不能弹多个框；Esc/关闭对话框按默认「最小化」处理。
- 窗口销毁后 tray 不能持有已销毁 `BrowserWindow`（使用 `mainWindow` 判空）。
- `app.quit()` 触发的第二次 close 不能再弹提示（`quitting`/`readyToQuit` 守卫）。
- 直接关闭时 paused 状态必须落盘到 `tasks.json`，重启后保持暂停而不是被 auto-manager 自动继续。
- 托盘长 tooltip 被 Windows 截断（127 字符上限）以及名称过长时的省略处理。
