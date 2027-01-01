<p align="center">
  <img src="docs/banner.png" alt="Quota2API — Turn Web AI Quotas into a Unified API Gateway" width="100%">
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
  <strong><a href="README_CN.md">中文</a> | <a href="https://quota2api.margrop.net/">Website</a> | <a href="https://github.com/margrop/Quota2API">Project Home</a> | <a href="https://github.com/margrop/Quota2API/wiki">Documentation</a></strong>
</p>

<p align="center">
  <strong>Multi-platform AI Service Unified Management Tool</strong>
</p>

<p align="center">
  Quota2API (forked and evolved from Chat2API) turns official AI web quotas into a unified OpenAI-compatible API gateway across Desktop, Docker Web, NAS, and npm CLI. It supports providers such as DeepSeek, GLM, Kimi, MiniMax, Qwen, and Z.ai, and seamlessly integrates with tools like openclaw, Cline, and Roo-Code — making any OpenAI-compatible client work out of the box.
</p>

![Product Preview](docs/screenshots/preview.png)

## ✨ Features

- OpenAI Compatible API: Provides standard OpenAI-compatible API endpoints for seamless integration
- Multi-Provider Support: 16 built-in providers (DeepSeek, GLM, Kimi, MiniMax, Mimo, Perplexity, Qwen, Qwen AI, Z.ai, ModelScope, LongCat, QuWork, WorkBuddy, Trae, Qoder, Doubao) plus custom providers
- 🆕 Context Management: Intelligent conversation context management with sliding window, token limit, and summary strategies
- 🆕 Function Calling Support: Universal tool calling capability for all models via prompt engineering, compatible with Cherry Studio, Kilo Code, and other clients
- 🆕 Model Mapping: Flexible model name mapping with wildcard support and preferred provider/account selection
- 🆕 Custom Parameters: Support for custom HTTP headers to enable web search, thinking mode, and deep research features
- 🆕 Auto Check-in & Daily Quota Refresh: Background scheduler (inspired by CreditDaddy) with UTC+8 business-day deduplication, random jitter, automatic token refresh, and Management API (`/v0/management/checkin/*`)
- Dashboard Monitoring: Real-time request traffic, token usage, and success rates
- API Key Management: Generate and manage keys for your local proxy
- Model Management: View and manage available models from all providers
- Request Logs: Detailed request logging for debugging and analysis
- Proxy Configuration: Flexible proxy settings and routing strategies
- System Tray Integration: Quick access to status from menu bar
- Multilingual: English and Simplified Chinese support
- Modern UI: Clean, responsive interface with dark/light theme support

## 🤖 Supported Providers

| Provider         | Auth Type     | OAuth  | Models |
| ---------------- | ------------- | ------ | ------ |
| DeepSeek         | User Token    | Yes    | deepseek-v4.1-flash, deepseek-v4-pro |
| GLM              | Refresh Token | Yes    | GLM-5.4, GLM-5.3-Flash, GLM-5.3-FlashX, GLM-5.3, GLM-5.2 |
| Kimi             | JWT Token     | Yes    | Kimi-K3.2-Flash, Kimi-K3.1-Pro, Kimi-K3.1-Pro-Highspeed, Kimi-K3 |
| MiniMax          | JWT Token     | Yes    | DeepSeek-Flash, MiniMax-M4, MiniMax-M4-Highspeed, MiniMax-M3.1-Flash, MiniMax-M3 |
| Mimo             | Cookie        | Yes    | MiMo-V2.6-Pro, MiMo-V2.6-Flash, MiMo-V2.6-Pro-Ultraspeed |
| Perplexity       | Cookie        | Yes    | Auto |
| Qwen (CN)        | SSO Ticket    | Yes    | Qwen4-Max, Qwen4-35B-A3B, Qwen3.8-Max, Qwen3.8-Flash, Qwen3.8-Omni-Flash, Qwen3.7-Max, Qwen3.6 |
| Qwen AI (Global) | JWT Token     | Yes    | Qwen4-Max, Qwen4-35B-A3B, Qwen3.8-Max, Qwen3.8-Flash, Qwen3.8-Omni-Flash, Qwen3.8-27B, Qwen3.7-Max, Qwen3.6-Plus |
| Z.ai             | JWT Token     | Yes    | Temporarily unavailable due to frontend captcha risk control |
| ModelScope       | API Token     | Manual | deepseek-ai/DeepSeek-V4.1-Flash, deepseek-ai/DeepSeek-V4-Pro, Qwen/Qwen3.8-Flash-Next, Qwen/Qwen3.8-27B, Qwen/Qwen3.5-397B-A17B, ZhipuAI/GLM-5.2, MiniMax/MiniMax-M3 (Auto Check-in: Magicubes refresh) |
| LongCat          | API Key       | Manual | LongCat-2.6-Flash-Preview, LongCat-2.5 (Auto Check-in: Quota check) |
| QuWork           | Token         | Manual | deepseek-v4.1-flash, deepseek-v4-pro, qwen4-max, glm-5.4, kimi-k3.1-pro, minimax-m4 (Auto Check-in + Token Refresh) |
| WorkBuddy        | JWT Token     | Manual | hy4, hy4-flash, deepseek-v4.1-flash-1214, deepseek-v4-pro, glm-5.4, glm-5.3-flash, kimi-k3.1-pro, kimi-k3, minimax-m4, minimax-m3.1-flash (Auto Check-in + JWT Refresh) |
| Trae             | JWT Token     | Manual | Doubao-Seed-Evolving, Doubao-Seed-2.1-Pro, Doubao-Seed-2.1-Turbo, DeepSeek-V4.1-Flash, DeepSeek-V4-Pro, Qwen-4-Max, GLM-5.3, GLM-5.3-Flash, Kimi-K3.1-Pro-highspeed, Kimi-K3, MiniMax-M3 (Auto Check-in) |
| Qoder            | PAT / Token   | Manual | qoder-auto, Qwen4-Max, Qwen3.8-Max, Qwen3.8-Flash, DeepSeek-V4-Pro, DeepSeek-Flash, GLM-5.3, GLM-5.3-Flash, Kimi-K3.1-Pro, MiniMax-M3.1-Flash (Auto Check-in, 10:00 UTC+8 reset) |
| Doubao           | Cookie        | Manual | doubao-seed-2.2-turbo, doubao-seed-evolving, doubao-seed-2.1-pro, doubao-seed-2.1-turbo, doubao-seed-2.1-lite (Auto Check-in +200 credits/day) |

Provider adaptation notes and manual model-addition guides are in [docs/providers](docs/providers/README.md).

## 📥 Installation

### Package Managers

- **macOS (Homebrew)**:
  ```bash
  brew tap margrop/tap
  brew install --cask quota2api
  ```
- **Windows (Winget)**:
  ```powershell
  winget install margrop.Quota2API
  ```
- **Windows (Scoop)**:
  ```powershell
  scoop bucket add margrop https://github.com/margrop/scoop-bucket
  scoop install quota2api
  ```
- **Linux (Debian / Ubuntu APT)**:
  ```bash
  curl -fsSL https://blog.margrop.net/apt-repo/KEY.gpg | sudo gpg --dearmor -o /usr/share/keyrings/quota2api.gpg
  echo "deb [signed-by=/usr/share/keyrings/quota2api.gpg] https://blog.margrop.net/apt-repo stable main" | sudo tee /etc/apt/sources.list.d/quota2api.list
  sudo apt update && sudo apt install quota2api
  ```

> Maintainer setup guide: [docs/package-managers.md](docs/package-managers.md).

### Download

Download the latest release from [GitHub Releases](https://github.com/margrop/Quota2API/releases):

| Platform                      | Download                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------- |
| macOS (Apple Silicon / Intel) | `Quota2API-x.x.x-mac-arm64.dmg` or `Quota2API-x.x.x-mac-x64.dmg`              |
| Windows                       | `Quota2API-x.x.x-x64-setup.exe` or `Quota2API-x.x.x-x64-portable.exe`         |
| Linux                         | `Quota2API-x.x.x-x64/arm64.AppImage`, `.deb` (`x64`/`arm64`), or `.tar.gz` (`x64`) |

### Build from Source

**Requirements:**

- Node.js 18+
- npm
- Git

```bash
# Clone the repository
git clone https://github.com/margrop/Quota2API.git
cd Quota2API

# Install dependencies
npm install

# Start development server
npx electron-vite dev 2>&1
```

### Build for Production

```bash
npm run typecheck          # Run full TypeScript check (main + renderer)
npm run build              # Build the application
npm run build:mac          # Build for macOS (arm64 dmg)
npm run build:win          # Build for Windows (x64 nsis, portable)
npm run build:linux        # Build for Linux (x64/arm64 AppImage, x64 deb, x64 tar.gz)
npm run build:all          # Build for all platforms
npm run build:web          # Build standalone Web / Docker server + shared UI
npm run start:web          # Run standalone Web server locally
```

### Docker Web Deployment

Quota2API also ships a Docker Web edition built from the exact same frontend and backend codebase (single port `8080` serves both the Web management UI and the OpenAI-compatible `/v1` API):

```bash
# Quick start with Docker Compose
QUOTA2API_WEB_PASSWORD=your-strong-password docker compose up -d

# Or run the prebuilt multi-arch image directly
docker run -d \
  --name quota2api \
  -p 8080:8080 \
  -v $(pwd)/data:/data \
  -e QUOTA2API_WEB_PASSWORD=your-strong-password \
  ghcr.io/margrop/quota2api:latest
```

| Environment Variable | Default | Description |
| --- | --- | --- |
| `QUOTA2API_HOST` | `127.0.0.1` (`0.0.0.0` in Docker) | Bind address for the Web UI and `/v1` proxy server |
| `QUOTA2API_PORT` | `8080` | HTTP port for both Web UI and `/v1` OpenAI proxy |
| `QUOTA2API_DATA_DIR` | `/data` | Persistent storage directory for accounts, config, and logs |
| `QUOTA2API_WEB_PASSWORD` | *(auto-generated on non-loopback)* | Password protecting the Web management UI (also supports `QUOTA2API_WEB_PASSWORD_FILE`) |
| `QUOTA2API_API_KEY` | *(none; `/v1` auth enabled by default)* | Optional initial API Key seeded into storage for `/v1/*` proxy requests (also supports `QUOTA2API_API_KEY_FILE`) |
| `QUOTA2API_ENCRYPTION_KEY` | *(auto-generated per install)* | Optional AES-256-GCM master key for `/data/data.json` (also supports `QUOTA2API_ENCRYPTION_KEY_FILE`) |
| `QUOTA2API_PROXY_AUTO_START` | `true` (Docker Web) / `false` (Desktop) | Automatically start the `/v1` proxy service on startup |

### NAS Packages (Synology / fnOS / QNAP) & npm CLI

Every GitHub Release also publishes ready-to-install packages built from the same codebase:

- **npm CLI** (`quota2api`):
  ```bash
  npm install -g quota2api
  quota2api --port 8080 --host 0.0.0.0 --password "your-strong-password"
  ```
- **Synology DSM 7.2+ (`.spk`)**: Download `Quota2API-Synology-<version>-<x86_64|arm64>.spk` (preloaded offline Docker image, requires Container Manager) and install via Package Center -> Manual Install.
- **fnOS (`.fpk`)**: Download `Quota2API-FnOS-<version>-<x86|arm>.fpk` (requires Node.js v24 from fnOS App Center) and install via App Center -> Manual Install.
- **QNAP (`.qpkg`)**: Download `Quota2API-QNAP-<version>-<x86_64|arm64>.qpkg` (preloaded offline Docker image, requires Container Station) and install via App Center -> Install Manually.

## 📖 Usage

### Step 1: Launch the App

After installation, launch Quota2API. You'll see the main dashboard.

### Step 2: Add a Provider

1. Navigate to **Providers** from the sidebar
2. Click **Add Provider** button
3. Select a built-in provider (e.g., DeepSeek)
4. Enter your authentication credentials

For example, to get a DeepSeek token:

1. Visit [DeepSeek Chat](https://chat.deepseek.com/)
2. Start any conversation
3. Press `F12` to open Developer Tools
4. Go to **Application** > **Local Storage**
5. Find `userToken` and copy its value

### Step 3: Configure Proxy

1. Navigate to **Proxy Settings** from the sidebar
2. Set the port (default: 8080)
3. Choose a load balancing strategy:
   - **Round Robin**: Distributes requests evenly across accounts
   - **Fill First**: Uses one account until limit is reached
   - **Failover**: Automatically switches on failure
4. Click **Start Proxy**

### Step 4: Test the API

Using Python (OpenAI SDK):

```python
from openai import OpenAI

client = OpenAI(
    api_key="your-api-key",
    base_url="http://localhost:8080/v1"
)

response = client.chat.completions.create(
    model="deepseek-v4.1-flash",
    messages=[
        {"role": "user", "content": "Hello, who are you?"}
    ]
)

print(response.choices[0].message.content)
```

### Step 5: Manage API Keys (Optional)

For security, you can enable API Key authentication:

1. Go to **API Keys** page
2. Click **New API Key**
3. Enter a name and description
4. Copy the generated key

## 📸 Screenshots

| Dashboard | Providers |
|-----------|-----------|
| ![Dashboard](docs/screenshots/dashboard.png) | ![Providers](docs/screenshots/providers.png) |

| Proxy Settings | API Keys |
|----------------|----------|
| ![Proxy](docs/screenshots/proxy.png) | ![API Keys](docs/screenshots/api-keys.png) |

| Models | Session |
|--------|---------|
| ![Models](docs/screenshots/models.png) | ![Session](docs/screenshots/Session.png) |

## ⚙️ Settings

- **Port**: Change the proxy listening port (default: 8080)
- **Routing Strategy**: Round Robin, Fill First, or Failover
- **Auto-start**: Launch proxy automatically on app startup (defaults to `false` on Desktop, `true` in Docker Web)
- **Theme**: Light, Dark, or System preference
- **Language**: English or Simplified Chinese

## 🏗️ Architecture

```
Quota2API/
├── src/
│   ├── main/                    # Shared backend & Electron main process
│   │   ├── index.ts             # Electron app entry point
│   │   ├── proxy/               # Koa proxy server, load balancer & provider adapters
│   │   ├── providers/           # 16 built-in providers & custom provider manager
│   │   ├── oauth/               # In-app OAuth, cURL parser & token validation
│   │   ├── checkin/             # Daily check-in scheduler & provider adapters
│   │   ├── ipc/                 # IPC handlers & channels
│   │   ├── store/               # Encrypted FileStore/electron-store & log managers
│   │   └── tray/                # System tray integration
│   ├── web/                     # Standalone Web / Docker / NAS HTTP & RPC server
│   ├── preload/                 # Electron context bridge
│   ├── renderer/                # Shared React 18 + Tailwind frontend
│   └── shared/                  # Shared types across main, web & renderer
├── extension/                   # Companion Chrome/Edge Manifest V3 extension
├── packaging/                   # Docker, npm CLI, Synology, fnOS & QNAP packages
├── build/                       # Desktop build resources
└── scripts/                     # Build, test & packaging scripts
```

## 🔧 Tech Stack

| Component | Technology            |
| --------- | --------------------- |
| Framework | Electron 33+          |
| Frontend  | React 18 + TypeScript |
| Styling   | Tailwind CSS          |
| State     | Zustand               |
| Build     | Vite + electron-vite  |
| Packaging | electron-builder      |
| Server    | Koa                   |

## 📁 Data Storage

Application data is stored in `~/.quota2api/` (or `QUOTA2API_DATA_DIR` in Web/Docker mode):

- `data.json` - Unified persistent store containing configuration, providers, encrypted accounts, model mappings, and statistics
- `request-logs/request-logs.ndjson` - Request logs (sensitive data redacted by default; full bodies disabled by default)
- `logs/app-logs.ndjson` - Application diagnostic logs

See [PRIVACY.md](PRIVACY.md) for full details on local data persistence, encryption, retention, and third-party transmission.

## ❓ FAQ

### macOS: "App is damaged and can't be opened"

Due to macOS security mechanisms, apps downloaded outside the App Store may trigger this warning. Run the following command to fix it:

```bash
sudo xattr -rd com.apple.quarantine "/Applications/Quota2API.app"
```

### How to update?

Check for updates in the **About** page, or download the latest version from [GitHub Releases](https://github.com/margrop/Quota2API/releases).

## 🤝 Contributing

1. Fork the project
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit changes (`git commit -m 'Add amazing feature'`)
4. Push to branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📄 License

GNU General Public License v3.0. See [LICENSE](LICENSE) for details.

This means:

- ✅ Free to use, modify, and distribute
- ✅ Derivative works must be open-sourced under the same license
- ✅ Must preserve original copyright notices

## 🙏 Acknowledgments

- [Electron](https://www.electronjs.org/) - Cross-platform framework
- [React](https://react.dev/) - UI framework
- [TypeScript](https://www.typescriptlang.org/) - Type-safe JavaScript
- [Tailwind CSS](https://tailwindcss.com/) - CSS framework
- [Zustand](https://zustand-demo.pmnd.rs/) - State management
- [Koa](https://koajs.com/) - HTTP server
