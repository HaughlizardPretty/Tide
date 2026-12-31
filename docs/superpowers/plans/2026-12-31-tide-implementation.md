# Tide 实施计划

**Goal:** 交付可运行的 Electron + Vue 桌面 BT 下载器，后端为 Python 3.13 + libtorrent 2.1.3 侧进程。

**Architecture:** 见 `docs/superpowers/specs/2026-12-31-tide-desktop-design.md`。stdio 行分隔 JSON；
renderer 只通过 preload 白名单接口访问 main 与引擎。

**Tech Stack:** Electron 33.2 / electron-vite 2.3 / Vue 3.5 / TypeScript 5.6 / Pinia 4 / lucide-vue-next /
Python 3.13.18 / libtorrent 2.1.3 / pytest。

## 任务

1. **运行环境**：`uv python install 3.13`（到 `.python/`），`backend/.venv` 安装 libtorrent 2.1.3、pytest。
2. **引擎**（`backend/tide_backend/`）：`store.py` 原子读写；`engine.py` TorrentEngine；`protocol.py` 分发；
   `__main__.py` stdio 循环。先写 `backend/tests/test_engine.py` 失败测试，再实现至通过。
3. **Electron 壳**：`src/main/index.ts`、`src/main/backend-bridge.ts`、`src/preload/index.ts`；
   package.json / electron.vite.config.ts / tsconfig / electron-builder.yml / .npmrc。
4. **渲染层**：`src/renderer/src/` 下 Pinia store、格式与筛选纯函数（vitest）、App 布局与
   TitleBar/Sidebar/TelemetryBar/TorrentRow/AddDialog/SettingsDialog/TorrentDrawer/BaseModal/Toast。
5. **端到端**：脚本 `scripts/dev-e2e.mjs` 用本地做种器驱动真实引擎；Electron `capturePage` 截图；
   重启验证续传。Playwright（若安装顺利）用于真实点击添加/暂停。
6. **打包**：`scripts/prepare-backend.mjs` 组装 `backend-dist/`（便携 Python + libtorrent + 包）；
   electron-builder 产出 `dist/win-unpacked` 与（争取）NSIS 安装包；README 写清运行/打包方式。

## 验收

- `backend/.venv/Scripts/python.exe -m pytest backend/tests -q` 全绿。
- `pnpm test`、`pnpm typecheck`、`pnpm build` 通过。
- 启动应用可见完整界面，添加本地 `.torrent`/磁力后进度推进并最终完成；关闭重启后任务与进度仍在。
- 截图交付 1–2 张最终界面（含任务列表与添加对话框）。
