<p align="center">
  <img src="docs/banner.png" alt="Quota2API — 将网页端 AI 额度转为统一 API 网关" width="100%">
</p>

<h1 align="center">Quota2API</h1>

<p align="center">
  <img src="https://img.shields.io/github/v/release/margrop/Quota2API?style=flat-square&logo=github&label=Release" alt="Release">
  <img src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square" alt="License">
  <br>
  <a href="https://www.electronjs.org/"><img src="https://img.shields.io/badge/Electron-33+-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron"></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript"></a>
  <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey?style=flat-square" alt="Platform">
</p>

<p align="center">
  <strong><a href="README.md">English</a> | <a href="https://quota2api.margrop.net/">官方网站</a> | <a href="https://github.com/margrop/Quota2API">项目主页</a> | <a href="https://github.com/margrop/Quota2API/wiki">文档</a></strong>
</p>

<p align="center">
  <strong>多平台 AI 服务统一管理工具</strong>
</p>

<p align="center">
  Quota2API（基于 Chat2API fork 并持续演进）通过驱动各大模型的官方 Web UI，将网页端 AI 额度转化为统一的 OpenAI 兼容 API 网关，覆盖桌面端、Docker Web、NAS 套件与 npm CLI。支持 DeepSeek、GLM、Kimi、MiniMax、Qwen、Z.ai 等渠道，可无缝连接 openclaw、Cline、Roo-Code 等工具，让任何 OpenAI 兼容客户端即刻可用。
</p>

![Product Preview](docs/screenshots/preview.png)

## ✨ 功能特性

- OpenAI 兼容 API：提供标准 OpenAI 兼容接口，无缝对接现有工具
- 多服务商支持：内置 16 家服务商（DeepSeek、GLM、Kimi、MiniMax、Mimo、Perplexity、Qwen、Qwen AI、Z.ai、ModelScope、LongCat、QuWork、WorkBuddy、Trae、Qoder、豆包 Doubao）并支持自定义服务商
- 🆕 上下文管理：智能对话上下文管理，支持滑动窗口、Token 限制和总结压缩策略
- 🆕 工具调用支持：通过提示词工程为所有模型提供通用工具调用能力，兼容 Cherry Studio、Kilo Code 等客户端
- 🆕 模型映射：灵活的模型名称映射，支持通配符和首选服务商/账户选择
- 🆕 自定义参数：支持自定义 HTTP Header 开启联网搜索、深度思考、深度研究等功能
- 🆕 自动签到与每日额度刷新：参考 CreditDaddy 架构，内置后台定时签到调度器，支持按 UTC+8 业务日去重、随机抖动、Token 自动续期与管理接口（`/v0/management/checkin/*`）
- 仪表盘监控：实时请求流量、Token 使用量和成功率统计
- API Key 管理：为本地代理生成和管理密钥
- 模型管理：查看和管理所有服务商的可用模型
- 请求日志：详细的请求日志记录，便于调试和分析
- 代理配置：灵活的代理设置和路由策略
- 系统托盘集成：从菜单栏快速访问状态
- 多语言支持：支持英文和简体中文
- 现代界面：简洁响应式界面，支持深色/浅色主题

## 🤖 支持的服务商

| 服务商           | 认证类型      | OAuth | 模型 |
| ---------------- | ------------- | ----- | ---- |
| DeepSeek         | User Token    | 是    | deepseek-v4.1-flash, deepseek-v4-pro |
| GLM              | Refresh Token | 是    | GLM-5.4, GLM-5.3-Flash, GLM-5.3-FlashX, GLM-5.3, GLM-5.2 |
| Kimi             | JWT Token     | 是    | Kimi-K3.2-Flash, Kimi-K3.1-Pro, Kimi-K3.1-Pro-Highspeed, Kimi-K3 |
| MiniMax          | JWT Token     | 是    | DeepSeek-Flash, MiniMax-M4, MiniMax-M4-Highspeed, MiniMax-M3.1-Flash, MiniMax-M3 |
| Mimo             | Cookie        | 是    | MiMo-V2.6-Pro, MiMo-V2.6-Flash, MiMo-V2.6-Pro-Ultraspeed |
| Perplexity       | Cookie        | 是    | Auto |
| Qwen (国内版)    | SSO Ticket    | 是    | Qwen4-Max, Qwen4-35B-A3B, Qwen3.8-Max, Qwen3.8-Flash, Qwen3.8-Omni-Flash, Qwen3.7-Max, Qwen3.6 |
| Qwen AI (国际版) | JWT Token     | 是    | Qwen4-Max, Qwen4-35B-A3B, Qwen3.8-Max, Qwen3.8-Flash, Qwen3.8-Omni-Flash, Qwen3.8-27B, Qwen3.7-Max, Qwen3.6-Plus |
| Z.ai             | JWT Token     | 是    | 受前端验证码风控限制，暂不可用 |
| ModelScope 魔搭  | API Token     | 手动  | deepseek-ai/DeepSeek-V4.1-Flash, deepseek-ai/DeepSeek-V4-Pro, Qwen/Qwen3.8-Flash-Next, Qwen/Qwen3.8-27B, Qwen/Qwen3.5-397B-A17B, ZhipuAI/GLM-5.2, MiniMax/MiniMax-M3（支持每日魔搭币刷新） |
| LongCat 美团     | API Key       | 手动  | LongCat-2.6-Flash-Preview, LongCat-2.5（支持每日免费额度查询） |
| QuWork           | Token         | 手动  | deepseek-v4.1-flash, deepseek-v4-pro, qwen4-max, glm-5.4, kimi-k3.1-pro, minimax-m4（支持每日自动签到 + Token 自动续期） |
| WorkBuddy        | JWT Token     | 手动  | hy4, hy4-flash, deepseek-v4.1-flash-1214, deepseek-v4-pro, glm-5.4, glm-5.3-flash, kimi-k3.1-pro, kimi-k3, minimax-m4, minimax-m3.1-flash（支持每日自动签到 + JWT 自动续期） |
| Trae 国内版      | JWT Token     | 手动  | Doubao-Seed-Evolving, Doubao-Seed-2.1-Pro, Doubao-Seed-2.1-Turbo, DeepSeek-V4.1-Flash, DeepSeek-V4-Pro, Qwen-4-Max, GLM-5.3, GLM-5.3-Flash, Kimi-K3.1-Pro-highspeed, Kimi-K3, MiniMax-M3（支持每日积分签到） |
| Qoder            | PAT / Token   | 手动  | qoder-auto, Qwen4-Max, Qwen3.8-Max, Qwen3.8-Flash, DeepSeek-V4-Pro, DeepSeek-Flash, GLM-5.3, GLM-5.3-Flash, Kimi-K3.1-Pro, MiniMax-M3.1-Flash（支持 PAT 自动换票与每日活动签到，10:00 UTC+8 刷新） |
| 豆包 Doubao      | Cookie        | 手动  | doubao-seed-2.2-turbo, doubao-seed-evolving, doubao-seed-2.1-pro, doubao-seed-2.1-turbo, doubao-seed-2.1-lite（支持每日体验额度签到 +200/天） |

供应商适配说明和手动添加模型教程见 [docs/providers](docs/providers/README.md)。

## 📥 安装

### 命令行包管理器安装

- **macOS (Homebrew)**：
  ```bash
  brew tap margrop/tap
  brew install --cask quota2api
  ```
- **Windows (Winget)**：
  ```powershell
  winget install margrop.Quota2API
  ```
- **Windows (Scoop)**：
  ```powershell
  scoop bucket add margrop https://github.com/margrop/scoop-bucket
  scoop install quota2api
  ```
- **Linux (Debian / Ubuntu APT)**：
  ```bash
  curl -fsSL https://blog.margrop.net/apt-repo/KEY.gpg | sudo gpg --dearmor -o /usr/share/keyrings/quota2api.gpg
  echo "deb [signed-by=/usr/share/keyrings/quota2api.gpg] https://blog.margrop.net/apt-repo stable main" | sudo tee /etc/apt/sources.list.d/quota2api.list
  sudo apt update && sudo apt install quota2api
  ```

> 维护者发布配置说明见 [docs/package-managers.md](docs/package-managers.md)。

### 下载安装

从 [GitHub Releases](https://github.com/margrop/Quota2API/releases) 下载最新版本：

| 平台                    | 下载文件                                                                     |
| --------------------- | ------------------------------------------------------------------------ |
| macOS (Apple Silicon / Intel) | `Quota2API-x.x.x-mac-arm64.dmg` 或 `Quota2API-x.x.x-mac-x64.dmg`         |
| Windows               | `Quota2API-x.x.x-x64-setup.exe` 或 `Quota2API-x.x.x-x64-portable.exe`     |
| Linux                 | `Quota2API-x.x.x-x64/arm64.AppImage`、`.deb`（`x64`/`arm64`）或 `.tar.gz`（`x64`） |

### 从源码构建

**环境要求：**

- Node.js 18+
- npm
- Git

```bash
# 克隆仓库
git clone https://github.com/margrop/Quota2API.git
cd Quota2API

# 安装依赖
npm install

# 启动开发服务器
npx electron-vite dev 2>&1
```

### 构建生产版本

```bash
npm run typecheck          # 运行全量 TypeScript 类型检查（主进程 + 渲染进程）
npm run build              # 构建应用
npm run build:mac          # 构建 macOS 版本 (arm64 dmg)
npm run build:win          # 构建 Windows 版本 (x64 nsis, portable)
npm run build:linux        # 构建 Linux 版本 (x64/arm64 AppImage, x64 deb, x64 tar.gz)
npm run build:all          # 构建所有平台
npm run build:web          # 构建独立 Web / Docker 服务端与共享前端
npm run start:web          # 本地启动独立 Web 服务
```

### Docker Web 部署

Quota2API 同步提供与桌面端共用同一份前后端代码的 Docker Web 版本（单端口 `8080` 同时提供 Web 管理界面与 OpenAI 兼容 `/v1` API）：

```bash
# 使用 Docker Compose 一键启动
QUOTA2API_WEB_PASSWORD=your-strong-password docker compose up -d

# 或直接运行多架构官方镜像
docker run -d \
  --name quota2api \
  -p 8080:8080 \
  -v $(pwd)/data:/data \
  -e QUOTA2API_WEB_PASSWORD=your-strong-password \
  ghcr.io/margrop/quota2api:latest
```

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `QUOTA2API_HOST` | `127.0.0.1`（Docker 中为 `0.0.0.0`） | Web 管理后台与 `/v1` 代理监听地址 |
| `QUOTA2API_PORT` | `8080` | Web 管理后台与 `/v1` 代理共用的监听端口 |
| `QUOTA2API_DATA_DIR` | `/data` | 账号、配置与日志持久化目录 |
| `QUOTA2API_WEB_PASSWORD` | *(非回环绑定时自动生成)* | Web 管理后台访问密码（也支持 `QUOTA2API_WEB_PASSWORD_FILE`） |
| `QUOTA2API_API_KEY` | *(无；`/v1` 认证默认开启)* | 可选的初始 API Key，用于预置 `/v1/*` 代理访问密钥（也支持 `QUOTA2API_API_KEY_FILE`） |
| `QUOTA2API_ENCRYPTION_KEY` | *(首次启动自动生成)* | 可选 AES-256-GCM 主密钥，用于加密 `/data/data.json`（也支持 `QUOTA2API_ENCRYPTION_KEY_FILE`） |
| `QUOTA2API_PROXY_AUTO_START` | `true`（Docker Web）/ `false`（桌面端） | 启动时是否自动开启 `/v1` 代理服务 |

### NAS 套件（群晖 / 飞牛OS / 威联通）与 npm CLI

每次 GitHub Release 均会同步产出基于同一份代码的多平台安装包：

- **npm 命令行版**（`quota2api`）：
  ```bash
  npm install -g quota2api
  quota2api --port 8080 --host 0.0.0.0 --password "your-strong-password"
  ```
- **群晖 DSM 7.2+（`.spk`）**：下载 `Quota2API-Synology-<版本>-<x86_64|arm64>.spk`（内置对应架构离线 Docker 镜像，需先安装 Container Manager），在套件中心手动安装。
- **飞牛OS（`.fpk`）**：下载 `Quota2API-FnOS-<版本>-<x86|arm>.fpk`（需在飞牛应用中心安装 Node.js v24），在应用中心手动安装。
- **威联通（`.qpkg`）**：下载 `Quota2API-QNAP-<版本>-<x86_64|arm64>.qpkg`（内置对应架构离线 Docker 镜像，需先安装 Container Station），在 App Center 手动安装。

## 📖 使用方法

### 步骤 1：启动应用

安装完成后，启动 Quota2API。您将看到主仪表盘。

### 步骤 2：添加供应商

1. 从侧边栏导航到**供应商**页面
2. 点击**添加供应商**按钮
3. 选择一个内置供应商（例如 DeepSeek）
4. 输入您的认证凭证

例如，获取 DeepSeek Token：

1. 访问 [DeepSeek Chat](https://chat.deepseek.com/)
2. 开始任意对话
3. 按 `F12` 打开开发者工具
4. 转到 **Application** > **Local Storage**
5. 找到 `userToken` 并复制其值

### 步骤 3：配置代理

1. 从侧边栏导航到**代理设置**页面
2. 设置端口（默认：8080）
3. 选择负载均衡策略：
   - **轮询**：在账户间均匀分配请求
   - **填充优先**：使用一个账户直到达到限制
   - **故障转移**：失败时自动切换
4. 点击**启动代理**

### 步骤 4：测试 API

使用 Python (OpenAI SDK)：

```python
from openai import OpenAI

client = OpenAI(
    api_key="your-api-key",
    base_url="http://localhost:8080/v1"
)

response = client.chat.completions.create(
    model="deepseek-v4.1-flash",
    messages=[
        {"role": "user", "content": "你好，你是谁？"}
    ]
)

print(response.choices[0].message.content)
```

### 步骤 5：管理 API Key（可选）

为了安全，您可以启用 API Key 认证：

1. 转到 **API Keys** 页面
2. 点击**新建 API Key**
3. 输入名称和描述
4. 复制生成的密钥

## 📸 截图

| 仪表盘 | 服务商 |
|--------|--------|
| ![Dashboard](docs/screenshots/dashboard.png) | ![Providers](docs/screenshots/providers.png) |

| 代理设置 | API Key |
|----------|---------|
| ![Proxy](docs/screenshots/proxy.png) | ![API Keys](docs/screenshots/api-keys.png) |

| 模型管理 | 会话管理 |
|----------|----------|
| ![Models](docs/screenshots/models.png) | ![Session](docs/screenshots/Session.png) |

## ⚙️ 设置选项

- **端口**：更改代理监听端口（默认：8080）
- **路由策略**：轮询（Round Robin）、填充优先（Fill First）或故障转移（Failover）
- **自动启动**：应用启动时自动启动代理（桌面端默认为 `false`，Docker Web 默认为 `true`）
- **主题**：浅色、深色或跟随系统
- **语言**：英文或简体中文

## 🏗️ 项目结构

```
Quota2API/
├── src/
│   ├── main/                    # 共享后端与 Electron 主进程
│   │   ├── index.ts             # 桌面端应用入口
│   │   ├── proxy/               # Koa 代理服务、负载均衡与供应商适配器
│   │   ├── providers/           # 16 家内置供应商与自定义供应商管理
│   │   ├── oauth/               # 应用内 OAuth、cURL 解析与 Token 校验
│   │   ├── checkin/             # 每日自动签到调度器与适配器
│   │   ├── ipc/                 # IPC 处理器与通道定义
│   │   ├── store/               # 加密持久化存储与日志管理
│   │   └── tray/                # 系统托盘集成
│   ├── web/                     # 独立 Web / Docker / NAS HTTP 与 RPC 服务
│   ├── preload/                 # Electron 上下文桥接
│   ├── renderer/                # 共享 React 18 + Tailwind 前端
│   └── shared/                  # 主进程、Web 端与渲染进程共享类型
├── extension/                   # 配套 Chrome/Edge Manifest V3 浏览器扩展
├── packaging/                   # Docker、npm CLI、群晖、飞牛OS 与威联通打包脚本
├── build/                       # 桌面端构建资源
└── scripts/                     # 构建、测试与打包脚本
```

## 🔧 技术栈

| 组件   | 技术                    |
| ---- | --------------------- |
| 框架   | Electron 33+          |
| 前端   | React 18 + TypeScript |
| 样式   | Tailwind CSS          |
| 状态管理 | Zustand               |
| 构建工具 | Vite + electron-vite  |
| 打包工具 | electron-builder      |
| 服务器  | Koa                   |

## 📁 数据存储

应用数据存储在 `~/.quota2api/`（Web / Docker 模式下为 `QUOTA2API_DATA_DIR`）目录下：

- `data.json` - 统一持久化存储文件（应用配置、服务商、加密账户凭证、模型映射与统计）
- `request-logs/request-logs.ndjson` - 请求日志（默认开启敏感字段脱敏，默认不保存完整请求/响应体）
- `logs/app-logs.ndjson` - 应用诊断日志

有关本地数据持久化、加密、保留策略及第三方传输的完整说明，请参阅 [PRIVACY.md](PRIVACY.md)。

## ❓ 常见问题

### macOS 提示"应用已损坏，无法打开"？

由于 macOS 的安全机制，非 App Store 下载的应用可能会触发此提示。运行以下命令即可修复：

```bash
sudo xattr -rd com.apple.quarantine "/Applications/Quota2API.app"
```

### 如何更新？

在 **关于** 页面检查更新，或从 [GitHub Releases](https://github.com/margrop/Quota2API/releases) 下载最新版本。

## 🤝 贡献

1. Fork 本项目
2. 创建功能分支 (`git checkout -b feature/amazing-feature`)
3. 提交更改 (`git commit -m 'Add amazing feature'`)
4. 推送到分支 (`git push origin feature/amazing-feature`)
5. 提交 Pull Request

## 📄 许可证

GNU 通用公共许可证 v3.0。详见 [LICENSE](LICENSE)。

这意味着：

- ✅ 可以自由使用、修改和分发
- ✅ 衍生作品必须以相同许可证开源
- ✅ 必须保留原始版权声明

## 🙏 致谢

- [Electron](https://www.electronjs.org/) - 跨平台框架
- [React](https://react.dev/) - UI 框架
- [TypeScript](https://www.typescriptlang.org/) - 类型安全的 JavaScript
- [Tailwind CSS](https://tailwindcss.com/) - CSS 框架
- [Zustand](https://zustand-demo.pmnd.rs/) - 状态管理
- [Koa](https://koajs.com/) - HTTP 服务器
