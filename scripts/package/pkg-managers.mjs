#!/usr/bin/env node
/**
 * Generate package manager manifests (Homebrew Cask, Scoop, Winget) for Quota2API.
 *
 * Usage:
 *   node scripts/package/pkg-managers.mjs homebrew --version 1.7.0 --sha256-arm64 <hash> --sha256-x64 <hash> --out <file>
 *   node scripts/package/pkg-managers.mjs scoop    --version 1.7.0 --sha256-x64 <hash> --out <file>
 *   node scripts/package/pkg-managers.mjs winget   --version 1.7.0 --sha256-x64 <hash> --out-dir <dir>
 *
 * Optional flags:
 *   --repo <owner/repo>   GitHub repository (default: margrop/Quota2API)
 */

import fs from 'node:fs'
import path from 'node:path'

const DEFAULT_REPO = 'margrop/Quota2API'

function parseArgs(argv) {
  const [command, ...rest] = argv
  const options = {}
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i]
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected positional argument: ${token}`)
    }
    const key = token.slice(2)
    const value = rest[i + 1]
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for option --${key}`)
    }
    options[key] = value
    i += 1
  }
  return { command, options }
}

function requireOption(options, key) {
  const value = options[key]?.trim()
  if (!value) {
    throw new Error(`Missing required option: --${key}`)
  }
  return value
}

function validateSha256(hash, label) {
  if (!/^[a-fA-F0-9]{64}$/.test(hash)) {
    throw new Error(`Invalid SHA256 for ${label}: ${hash}`)
  }
  return hash.toLowerCase()
}

function normalizeVersion(rawVersion) {
  const cleaned = rawVersion.replace(/^v/i, '').trim()
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(cleaned)) {
    throw new Error(`Invalid semantic version: ${rawVersion}`)
  }
  return cleaned
}

function generateHomebrewCask({ version, sha256Arm64, sha256X64, repo }) {
  return `cask "quota2api" do
  arch arm: "arm64", intel: "x64"

  version "${version}"
  sha256 arm:   "${sha256Arm64}",
         intel: "${sha256X64}"

  url "https://github.com/${repo}/releases/download/v#{version}/Quota2API-#{version}-mac-#{arch}.dmg"
  name "Quota2API"
  desc "Multi-platform AI service unified management tool and OpenAI-compatible API gateway"
  homepage "https://github.com/${repo}"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "Quota2API.app"

  postflight do
    system_command "/usr/bin/xattr",
                   args: ["-cr", "#{appdir}/Quota2API.app"],
                   sudo: false
  end

  zap trash: [
    "~/.quota2api",
    "~/Library/Application Support/quota2api",
    "~/Library/Logs/Quota2API",
    "~/Library/Preferences/com.quota2api.manager.plist",
    "~/Library/Saved Application State/com.quota2api.manager.savedState",
  ]
end
`
}

function generateScoopManifest({ version, sha256X64, repo }) {
  const manifest = {
    version,
    description: 'Multi-platform AI service unified management tool and OpenAI-compatible API gateway',
    homepage: `https://github.com/${repo}`,
    license: 'GPL-3.0-only',
    architecture: {
      '64bit': {
        url: `https://github.com/${repo}/releases/download/v${version}/Quota2API-${version}-x64-portable.exe#/Quota2API.exe`,
        hash: sha256X64,
      },
    },
    shortcuts: [['Quota2API.exe', 'Quota2API']],
    checkver: {
      github: `https://github.com/${repo}`,
    },
    autoupdate: {
      architecture: {
        '64bit': {
          url: `https://github.com/${repo}/releases/download/v$version/Quota2API-$version-x64-portable.exe#/Quota2API.exe`,
        },
      },
    },
  }
  return `${JSON.stringify(manifest, null, 2)}\n`
}

function generateWingetManifests({ version, sha256X64, repo, releaseDate }) {
  const id = 'margrop.Quota2API'
  const installerUrl = `https://github.com/${repo}/releases/download/v${version}/Quota2API-${version}-x64-setup.exe`
  const shaUpper = sha256X64.toUpperCase()
  const dateStr = releaseDate || new Date().toISOString().slice(0, 10)

  const versionYaml = `# yaml-language-server: $schema=https://aka.ms/winget-manifest.version.1.28.0.schema.json
PackageIdentifier: ${id}
PackageVersion: ${version}
DefaultLocale: en-US
ManifestType: version
ManifestVersion: 1.28.0
`

  const installerYaml = `# yaml-language-server: $schema=https://aka.ms/winget-manifest.installer.1.28.0.schema.json
PackageIdentifier: ${id}
PackageVersion: ${version}
InstallerType: nullsoft
UpgradeBehavior: install
ReleaseDate: ${dateStr}
Installers:
  - Architecture: x64
    Scope: user
    InstallerUrl: ${installerUrl}
    InstallerSha256: ${shaUpper}
    InstallerSwitches:
      Custom: /currentuser
  - Architecture: x64
    Scope: machine
    InstallerUrl: ${installerUrl}
    InstallerSha256: ${shaUpper}
    InstallerSwitches:
      Custom: /allusers
    ElevationRequirement: elevationRequired
ManifestType: installer
ManifestVersion: 1.28.0
`

  const localeEnYaml = `# yaml-language-server: $schema=https://aka.ms/winget-manifest.defaultLocale.1.28.0.schema.json
PackageIdentifier: ${id}
PackageVersion: ${version}
PackageLocale: en-US
Publisher: Quota2API Team
PublisherUrl: https://github.com/${repo}
PublisherSupportUrl: https://github.com/${repo}/issues
PrivacyUrl: https://github.com/${repo}/blob/main/PRIVACY.md
PackageName: Quota2API
PackageUrl: https://github.com/${repo}
License: GPL-3.0
LicenseUrl: https://github.com/${repo}/blob/main/LICENSE
ShortDescription: Unified management tool that turns web AI quotas into an OpenAI-compatible API gateway
Tags:
  - ai
  - api
  - proxy
  - openai
  - llm
ReleaseNotesUrl: https://github.com/${repo}/releases/tag/v${version}
ManifestType: defaultLocale
ManifestVersion: 1.28.0
`

  const localeZhYaml = `# yaml-language-server: $schema=https://aka.ms/winget-manifest.locale.1.28.0.schema.json
PackageIdentifier: ${id}
PackageVersion: ${version}
PackageLocale: zh-CN
Publisher: Quota2API Team
PublisherUrl: https://github.com/${repo}
PublisherSupportUrl: https://github.com/${repo}/issues
PrivacyUrl: https://github.com/${repo}/blob/main/PRIVACY.md
PackageName: Quota2API
PackageUrl: https://github.com/${repo}
License: GPL-3.0
LicenseUrl: https://github.com/${repo}/blob/main/LICENSE
ShortDescription: 统一管理多个 AI 服务提供商，将网页端 AI 额度转为 OpenAI 兼容 API 接口
ReleaseNotesUrl: https://github.com/${repo}/releases/tag/v${version}
ManifestType: locale
ManifestVersion: 1.28.0
`

  return [
    { filename: `${id}.yaml`, content: versionYaml },
    { filename: `${id}.installer.yaml`, content: installerYaml },
    { filename: `${id}.locale.en-US.yaml`, content: localeEnYaml },
    { filename: `${id}.locale.zh-CN.yaml`, content: localeZhYaml },
  ]
}

function writeFileEnsureDir(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content, 'utf8')
}

function main() {
  const { command, options } = parseArgs(process.argv.slice(2))
  if (!command || command === '--help' || command === '-h') {
    console.log(
      'Usage: node scripts/package/pkg-managers.mjs <homebrew|scoop|winget> [options]'
    )
    process.exit(0)
  }

  const version = normalizeVersion(requireOption(options, 'version'))
  const repo = options.repo?.trim() || DEFAULT_REPO

  if (command === 'homebrew') {
    const sha256Arm64 = validateSha256(requireOption(options, 'sha256-arm64'), 'arm64')
    const sha256X64 = validateSha256(requireOption(options, 'sha256-x64'), 'x64')
    const outPath = requireOption(options, 'out')
    const content = generateHomebrewCask({ version, sha256Arm64, sha256X64, repo })
    writeFileEnsureDir(outPath, content)
    console.log(`Generated Homebrew Cask: ${outPath}`)
    return
  }

  if (command === 'scoop') {
    const sha256X64 = validateSha256(requireOption(options, 'sha256-x64'), 'x64')
    const outPath = requireOption(options, 'out')
    const content = generateScoopManifest({ version, sha256X64, repo })
    writeFileEnsureDir(outPath, content)
    console.log(`Generated Scoop manifest: ${outPath}`)
    return
  }

  if (command === 'winget') {
    const sha256X64 = validateSha256(requireOption(options, 'sha256-x64'), 'x64')
    const outDir = requireOption(options, 'out-dir')
    const files = generateWingetManifests({
      version,
      sha256X64,
      repo,
      releaseDate: options['release-date'],
    })
    for (const file of files) {
      const target = path.join(outDir, file.filename)
      writeFileEnsureDir(target, file.content)
      console.log(`Generated Winget manifest: ${target}`)
    }
    return
  }

  throw new Error(`Unknown command: ${command}`)
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
