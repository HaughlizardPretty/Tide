# Tide 桌面下载器 — 设计记录

日期：2026-12-31　状态：已获用户批准（方案 A）

## 目标

一个能在 Windows 上长期使用、界面精致的 BT 桌面下载器。功能基线：`.torrent` 与磁力链接、
断点续传、暂停/继续、移除（可选删除文件）、做种、全局速度限制、下载目录设置。

非目标：从零实现 BT 协议、绕过迅雷类服务端加速、跨平台、加密、私有 tracker 账号管理。

## 架构

- **界面**：Electron 33 + Vue 3.5 + TypeScript + Pinia + electron-vite。自建设计系统，不套 UI 框架模板。
- **系统桥**：Electron main 负责窗口、对话框、shell、剪贴板与唯一子进程；preload 通过
  `contextBridge` 暴露窄接口；renderer 关闭 nodeIntegration，开启 contextIsolation。
- **引擎**：Python 3.13 侧进程（`python -m tide_backend`）持有 `libtorrent 2.1.3` session。
  父子进程用 stdio 行分隔 JSON：请求 `{id, method, params}` → 响应 `{id, ok, result|error}`；
  事件 `{type:"event", event:"state", data:Snapshot}` 每 500ms 推送，另有 `ready`、`backend-exit`。
- **数据**：Electron 传 `--data-dir <userData>`；引擎在其中保存 `settings.json`、`tasks.json`、
  `torrents/`、`resume/<id>.resume`。所有 JSON 写入先写临时文件再原子替换。

## 引擎要点

- 任务 id：v1 info-hash 小写 hex；无 v1 时用 v2 info-hash。重复添加报 `DUPLICATE`。
- 磁力用 `lt.parse_magnet_uri`；元数据到达前状态 `fetching`、名字取 magnet `dn` 或占位。
- 设置：`download_dir`、`download_limit_kb`、`upload_limit_kb`（0 = 不限，按 1024 字节/秒换算）。
  速率限制用 `session.apply_settings` 即时生效。
- 续传：每个任务落盘 libtorrent resume data（带 `save_info_dict`）；周期性（约 5s）与暂停/退出时保存。
  启动时先用 `read_resume_data` 恢复，损坏或缺失时回退到原始 source（magnet 或已保存的 .torrent）。
- 退出：处理 `app.shutdown` / stdin EOF / SIGTERM，请求全部 resume，等待 alert 最多 3 秒后退出。
- 安全：只接受 `magnet:` 与存在的 `.torrent` 路径；错误统一转成 `{code, message}`，不打印 traceback 到 stdout。

## 界面方向

「深海墨水 + 海玻璃」：墨黑底、低饱和薄荷绿强调色，无紫色渐变；大号等宽数字读速度，细线进度条，
克制的边框与层次。信息架构：自定义标题栏 → 侧栏（筛选 + 引擎状态）→ 主区（遥测条：下载/上传速度与
sparkline → 任务列表）→ 右侧任务详情抽屉；添加/设置用模态；空状态为水面波纹并支持拖入 .torrent。
中文界面，键盘可达、可见焦点、`prefers-reduced-motion` 降级。

## 托盘与关闭（2026-12-31 增补）

- 标题栏关闭、Alt+F4 等窗口关闭请求先弹原生提示：默认「最小化到托盘」，或「直接关闭」。
- 最小化到托盘只隐藏窗口，引擎与任务继续；托盘单击/双击或菜单恢复窗口。悬停托盘图标显示任务数、
  实时总速度与前两条任务的进度/速度（长文案截断到 127 字符）。
- 直接关闭与托盘菜单退出均走同一路径：`before-quit` 先请求 `torrent.pause_all`（逐任务持久化
  `paused=true`），再停止 Python sidecar；重新打开后任务保持暂停，由用户决定何时继续。
- 打包时 `build/icon.ico` 作为 `resources/tray.ico` 随应用分发；E2E 模式 (`TIDE_E2E=1`) 暴露
  仅用于自动化的显示窗口与读取 tooltip 钩子。

## 验证

- pytest：本地真实 libtorrent 做种/下载（.torrent）、磁力元数据与下载、限速下的中途关停重启续传、
  暂停/继续、去重、移除、文件列表、非法输入、resume 数据 round-trip。
- 前端：vitest 测格式化与筛选纯函数；vue-tsc / electron-vite build 通过。
- 端到端：启动 Electron + Python，实际添加本地种子/磁力，在界面中看到进度并截图；重启进程验证续传。
- 托盘/关闭：真实 Electron E2E 验证默认最小化后进度继续、tooltip 更新、直接关闭后 `paused=true` 并保持；
  原生关闭对话框另经 Windows UI Automation 核对文案与按钮。
