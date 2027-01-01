# Privacy Policy

**Effective Date:** January 1, 2027  
**Product:** Quota2API (Desktop, Web/Docker/NAS editions, npm CLI, and companion browser extension)  
**Project Home:** https://github.com/margrop/Quota2API

Quota2API is an open-source, self-hosted AI API gateway that runs entirely on your own device or server. This Privacy Policy explains what data Quota2API stores, processes, and transmits, and how you can control or delete it.

---

## 1. Summary

- **Local-first by design:** Quota2API does not operate developer-hosted backend servers or cloud databases.
- **No developer telemetry:** Quota2API does not send analytics, usage telemetry, crash reports, conversation contents, or provider credentials to the Quota2API maintainers.
- **Direct third-party proxying:** Requests are sent directly from your device or server to the AI service providers you configure. Those providers handle your data under their own privacy policies and terms of service.

---

## 2. Data Stored Locally

All persistent application data is stored locally on the device or volume where you run Quota2API, under `~/.quota2api/` by default (or the directory specified by `QUOTA2API_DATA_DIR`, such as `/data` in Docker Web mode):

| Data Category | Storage Location | Purpose & Details |
| --- | --- | --- |
| **Provider credentials & account metadata** | `data.json` | OAuth tokens, refresh tokens, JWTs, API keys, SSO tickets, session cookies, and optional account details returned by providers (such as user ID, email, or display name) required to authenticate with providers you add. |
| **Proxy API keys & configuration** | `data.json` | Locally generated API keys protecting your `/v1` endpoint, provider configs, model mappings, routing/proxy settings, auto check-in schedules, and UI preferences. |
| **Usage statistics** | `data.json` | Aggregated local counters (`dailyStats`), including total/success/failed request counts, latency totals, and per-model / per-provider usage counts. |
| **Conversation session context** | `data.json` | Local session records and message history used for conversation management (governed by configurable limits; by default 30-minute timeout, max 50 messages per session, and max 3 sessions per account). |
| **Request logs** | `request-logs/request-logs.ndjson` | Request metadata (timestamp, status, HTTP code, method, URL path, requested/actual model, provider/account IDs and names) plus truncated input/output previews and error messages. By default: enabled (`maxEntries: 200`), full request/response bodies disabled (`includeBodies: false`), and automatic redaction of common sensitive values enabled (`redactSensitiveData: true`). When `includeBodies` is explicitly enabled, bodies are stored up to `maxBodyChars` (default `8000`). |
| **Application logs** | `logs/app-logs.ndjson` | Local diagnostic and operational logs (default retention limit: `7000` entries). |
| **In-app login browser data (Desktop)** | Electron app session storage | When using the built-in browser login window, Chromium/Electron cookies and local storage are stored locally to complete provider sign-in and extract credentials. |

### Optional Companion Browser Extension

If you install the optional **Quota2API Credential Sync** Chrome/Edge extension, it requests `cookies`, `activeTab`, `scripting`, and `storage` permissions only to read session cookies or tokens from supported AI provider domains you visit and send them directly to the self-hosted Quota2API server URL you configure.

---

## 3. How Data Is Protected

- **Desktop encryption:** On desktop platforms, Quota2API uses Electron's `safeStorage` API (backed by the operating system's credential store where available) to protect the local master key and encrypt stored credentials. If OS keyring encryption is unavailable on a given environment, Quota2API logs a warning and falls back to plaintext local storage.
- **Web / Docker / NAS encryption:** In standalone Web, Docker, and NAS deployments, `data.json` is encrypted using AES-256-GCM with an HKDF-SHA256 derived key from `QUOTA2API_ENCRYPTION_KEY`, `QUOTA2API_ENCRYPTION_KEY_FILE`, or an auto-generated per-install key.
- **Log directory permissions & redaction:** Log directories are created with owner-only permissions (`0700` on POSIX systems). Common sensitive fields (`Authorization`, `Cookie`, `Set-Cookie`, API keys, tokens, passwords, and secrets) are redacted from request logs when `redactSensitiveData` is enabled (on by default).
- **Access control:** `/v1` API key authentication is enabled by default. Non-loopback Web UI deployments require password protection (`QUOTA2API_WEB_PASSWORD`).

---

## 4. Data Transmitted to Third Parties

Quota2API transmits data outside your device only in the following circumstances:

1. **AI Service Providers you configure:** When you add a provider account, run token validation, trigger auto check-in/token refresh, or send API requests through the proxy, Quota2API transmits the relevant credentials, prompts, messages, uploaded files, and request parameters directly to that provider's endpoints (built-in providers include DeepSeek, GLM, Kimi, MiniMax, Mimo, Perplexity, Qwen, Qwen AI, Z.ai, ModelScope, LongCat, QuWork, WorkBuddy, Trae, Qoder, and Doubao, plus any custom provider you add). Those third-party services are governed by their own privacy policies and terms.
2. **User-configured outbound proxy:** If you configure an HTTP/HTTPS/SOCKS proxy, outbound requests are routed through the proxy server you specify.
3. **Update checks (Desktop):** When checking for or downloading updates via `electron-updater`, the desktop app connects to GitHub Releases (`github.com/margrop/Quota2API`). Those requests are subject to GitHub's privacy policy.

Quota2API does **not** sell, rent, or share your data with advertisers, data brokers, or unrelated third parties.

---

## 5. Retention, User Control, and Deletion

You have full control over all data stored by Quota2API:

- **Configure logging:** You can disable request logging, reduce `maxEntries`, keep `includeBodies` disabled, and keep `redactSensitiveData` enabled in application settings or configuration.
- **Clear logs and sessions:** Request logs, application logs, sessions, API keys, and accounts can be deleted from the UI or Management API at any time.
- **Complete removal:** To permanently delete all locally stored Quota2API data, stop the application and remove the data directory (`~/.quota2api/` on Desktop/CLI, or your configured `QUOTA2API_DATA_DIR` / Docker volume). Removing an account from Quota2API deletes local credentials only; to revoke access on the provider side, sign out or revoke the token directly in that provider's account settings.

---

## 6. Children's Privacy

Quota2API is a developer and power-user tool not intended for children under 13 (or the minimum age required by applicable law in your jurisdiction). We do not knowingly collect personal information from children.

---

## 7. Changes to This Policy

If Quota2API's data handling practices change materially, this file will be updated in the repository with a revised Effective Date.

---

## 8. Contact

If you have questions or privacy concerns, please open an issue at:  
https://github.com/margrop/Quota2API/issues

---

# 隐私政策（简体中文摘要）

**生效日期：** 2027 年 1 月 1 日  
**适用范围：** Quota2API 桌面端、Web/Docker/NAS 版、npm CLI 及配套浏览器扩展

- **纯本地部署，无开发者遥测：** Quota2API 不运营任何开发者云端服务器，也不会向维护者发送分析数据、使用统计、崩溃报告、对话内容或服务商凭据。
- **本地存储内容：** 所有持久化数据均存储在您本地的 `~/.quota2api/`（或 `QUOTA2API_DATA_DIR`，Docker 默认 `/data`）目录中，包括：
  - 服务商凭据与账号信息（`data.json`，如 OAuth Token、Refresh Token、JWT、API Key、SSO Ticket、Cookie 等）；
  - 本地代理 API Key、服务商/路由/模型映射配置与界面偏好（`data.json`）；
  - 本地统计计数（`data.json` 中的 `dailyStats`）；
  - 会话上下文记录（`data.json`，受超时和条数上限控制）；
  - 请求日志（`request-logs/request-logs.ndjson`，默认保留最近 200 条、默认**不保存**完整请求/响应体，并默认开启敏感字段脱敏）；
  - 应用日志（`logs/app-logs.ndjson`，默认保留 7000 条）。
- **加密与安全：** 桌面端优先使用 Electron `safeStorage`（系统密钥链）加密凭据（若系统不可用会记录警告并回退为本地明文）；Web/Docker/NAS 端使用 AES-256-GCM（HKDF-SHA256 派生密钥）加密 `data.json`。`/v1` 接口默认启用 API Key 鉴权。
- **对外传输：** 仅向您主动配置的目标 AI 服务商发送请求与认证凭据，或经您配置的代理转发；桌面端检查更新时会访问 GitHub Releases。
- **删除与控制：** 您可随时在界面中关闭或清理日志、删除账号/会话，或通过删除 `~/.quota2api/`（或 `QUOTA2API_DATA_DIR`）彻底清除全部本地数据。
- **联系方式：** 如有疑问，请在 https://github.com/margrop/Quota2API/issues 提交 Issue。

> 若中英文表述存在差异，以英文正文为准。
