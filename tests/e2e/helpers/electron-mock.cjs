if (!Array.prototype.toReversed) {
  Object.defineProperty(Array.prototype, "toReversed", {
    value() { return [...this].reverse() },
    configurable: true,
    writable: true,
  })
}

const fs = require("fs")
const os = require("os")
const path = require("path")

const userDataDir =
  process.env.QUOTA2API_E2E_USER_DATA ||
  fs.mkdtempSync(path.join(os.tmpdir(), "quota2api-e2e-store-"))

class MockWebContents {
  constructor(win) {
    this.win = win
    this.url = "about:blank"
    this.events = {}
    this.calls = { executeJavaScript: [], loadURL: [] }
    this.cookies = {}
    this.session = {
      cookies: {
        set: async ({ name, value }) => {
          this.cookies[name] = value
        },
        get: async ({ name }) =>
          this.cookies[name] === undefined ? [] : [{ name, value: this.cookies[name] }],
      },
      setPermissionRequestHandler(handler) {
        win.permissionHandler = handler
      },
      setPermissionCheckHandler(handler) {
        win.permissionCheckHandler = handler
      },
    }
  }

  on(event, listener) {
    this.events[event] = listener
  }

  setWindowOpenHandler(handler) {
    this.win.openHandler = handler
  }

  getURL() {
    return this.url
  }

  async loadURL(url) {
    this.calls.loadURL.push(url)
    this.url = url
    const handler = MockBrowserWindow.handlers.loadURL
    return handler ? handler(url, this) : undefined
  }

  async executeJavaScript(script, userGesture) {
    this.calls.executeJavaScript.push(script)
    const handler = MockBrowserWindow.handlers.executeJavaScript
    if (!handler) throw new Error("MockBrowserWindow.handlers.executeJavaScript is not set")
    return handler(script, this)
  }
}

/**
 * Scripted stand-in for Electron's BrowserWindow, enough for code that drives a
 * page through `webContents` (executeJavaScript / loadURL / session.cookies).
 * A test sets behaviour on `MockBrowserWindow.handlers` (executeJavaScript,
 * loadURL) and inspects `MockBrowserWindow.instances[i].webContents.calls`.
 */
const MockBrowserWindow = class MockBrowserWindow {
  static instances = []
  static handlers = {}

  constructor(options = {}) {
    this.options = options
    this.destroyed = false
    this.events = {}
    this.shown = 0
    this.hidden = 0
    this.openHandler = null
    this.permissionHandler = null
    this.permissionCheckHandler = null
    this.webContents = new MockWebContents(this)
    MockBrowserWindow.instances.push(this)
  }

  static getAllWindows() {
    return MockBrowserWindow.instances.filter((win) => !win.destroyed)
  }

  static reset() {
    MockBrowserWindow.instances = []
    MockBrowserWindow.handlers = {}
  }

  on(event, listener) {
    this.events[event] = listener
  }

  isDestroyed() {
    return this.destroyed
  }

  /** Electron's BrowserWindow.loadURL delegates to webContents. */
  loadURL(url) {
    return this.webContents.loadURL(url)
  }

  show() {
    this.shown += 1
  }

  focus() {}

  hide() {
    this.hidden += 1
  }
}

module.exports = {
  app: {
    getPath(name) {
      if (name === "userData" || name === "appData") return userDataDir
      return os.tmpdir()
    },
    getVersion() {
      return "1.4.1-e2e"
    },
    isPackaged: false,
    on() {},
  },
  safeStorage: {
    isEncryptionAvailable() {
      return false
    },
    encryptString(str) {
      return Buffer.from(str, "utf8")
    },
    decryptString(buf) {
      return Buffer.from(buf).toString("utf8")
    },
  },
  shell: {
    openExternal: async () => {},
  },
  BrowserWindow: MockBrowserWindow,
  ipcMain: {
    handle() {},
    on() {},
  },
  net: {},
}
