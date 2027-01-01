import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell } from 'electron'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { answer, createApi, type Shell } from './api.js'
import { UserError } from './errors.js'
import { Library } from './library.js'
import { Updater } from './updater.js'

const root = new URL('../../', import.meta.url)
const distPath = fileURLToPath(new URL('dist/', root))
const preloadPath = fileURLToPath(new URL('./preload.cjs', import.meta.url))
const devServerUrl = app.isPackaged ? undefined : process.env.AWLIB_DEV_SERVER_URL
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as { version: string; repository?: { url: string } }

// The Electron test (scripts/test-electron.mjs) runs in a profile of its own, never the user's.
if (process.env.AWLIB_USER_DATA) app.setPath('userData', process.env.AWLIB_USER_DATA)

const SCHEME = 'awlib'
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "object-src 'none'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ')

// The app runs from its own origin, not file://, so the page can never read local files.
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }])

let window: BrowserWindow | null = null
let library: Library | null = null

function registerAppProtocol(): void {
  protocol.handle(SCHEME, async request => {
    const { host, pathname } = new URL(request.url)
    const file = path.join(distPath, decodeURIComponent(pathname))
    if (host !== 'app' || !file.startsWith(distPath)) return new Response(null, { status: 404 })
    const response = await net.fetch(pathToFileURL(file).href)
    const headers = new Headers(response.headers)
    headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY)
    return new Response(response.body, { status: response.status, headers })
  })
}

function createShell(updater: Updater): Shell {
  const open = async (options: Electron.OpenDialogOptions): Promise<string | null> => (await dialog.showOpenDialog(window!, options)).filePaths[0] ?? null
  return {
    openFile: (title, filters) => open({ title, filters, properties: ['openFile'] }),
    openFolder: title => open({ title, properties: ['openDirectory', 'createDirectory'] }),
    saveFile: async (title, name, filters) => {
      const { filePath } = await dialog.showSaveDialog(window!, { title, filters, defaultPath: path.join(app.getPath('documents'), name) })
      return filePath || null
    },
    openExternal: url => shell.openExternal(url),
    checkUpdate: () => updater.check(),
    installUpdate: async () => {
      const file = await updater.download()
      library!.backups.safety(library!.store)
      if (await updater.install(file) === 'restart') app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE, args: [] } : {})
      setTimeout(() => app.quit(), 300)
    },
  }
}

async function createWindow(): Promise<void> {
  window = new BrowserWindow({
    title: 'awLIB | mADEMatik Solutions',
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#ffffff',
    icon: path.join(devServerUrl ? fileURLToPath(new URL('public/', root)) : distPath, 'img/app-icon.png'),
    autoHideMenuBar: true,
    show: false,
    fullscreenable: false,
    webPreferences: { preload: preloadPath, nodeIntegration: false, contextIsolation: true, sandbox: true, spellcheck: false },
  })
  window.once('ready-to-show', () => window?.maximize())
  window.on('closed', () => { window = null })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  // Never real full screen: the system's task bar stays in sight (the user's wish, 2026-12-30).
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'F11') return
    event.preventDefault()
    if (window?.isMaximized()) window.unmaximize()
    else window?.maximize()
  })
  await window.loadURL(devServerUrl || `${SCHEME}://app/index.html`)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  /** True while the closed program still sends the web catalogue; opening it again meanwhile starts it anew. */
  let sending = false
  let again = false
  const leave = (): void => {
    if (again) app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE, args: [] } : {})
    app.quit()
  }
  app.on('second-instance', () => {
    if (sending) {
      again = true
      leave()
      return
    }
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('window-all-closed', () => {
    const pack = library?.closeWithCatalog()
    if (!pack) return app.quit()
    sending = true
    library!.catalog.send(pack).catch(error => console.error((error as Error).message)).finally(leave)
  })
  // The day's last backup is taken as the program closes.
  app.on('will-quit', () => library?.close())

  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null)
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    registerAppProtocol()
    const userData = app.getPath('userData')
    library = new Library(userData, async url => {
      const response = await net.fetch(url, { headers: { accept: 'application/json', 'user-agent': 'awLIB' }, signal: AbortSignal.timeout(30_000) })
      if (!response.ok) throw new Error(String(response.status))
      return response.text()
    }, async (url, key, body) => {
      // A redirect would carry the key to another address.
      const response = await net.fetch(url, { method: 'POST', body, redirect: 'error', headers: { 'content-type': 'application/gzip', 'x-katalog-anahtar': key, 'user-agent': 'awLIB' }, signal: AbortSignal.timeout(60_000) })
      return { status: response.status, text: await response.text() }
    }, async url => {
      const response = await net.fetch(url, { headers: { 'user-agent': 'awLIB' }, signal: AbortSignal.timeout(20_000) })
      if (!response.ok) throw new Error(String(response.status))
      return new Uint8Array(await response.arrayBuffer())
    })
    const updater = new Updater({
      repository: manifest.repository?.url.match(/github\.com\/([^/]+\/[^/.]+)/)?.[1] ?? '',
      version: manifest.version,
      folder: path.join(userData, 'guncelleme'),
      fetch: (url, init) => net.fetch(url, init),
    })
    const api = createApi(library, createShell(updater))
    ipcMain.handle('api', (event, name: unknown, values: unknown) => {
      if (event.sender !== window?.webContents) throw new UserError('Bilinmeyen pencere.')
      return answer(api, library!, name, Array.isArray(values) ? values : [])
    })

    const daily = (): void => {
      try {
        if (library!.phase === 'ready' && !library!.backups.hasToday(library!.store)) library!.backup()
      } catch (error) {
        console.error(error)
      }
    }
    daily()
    // A computer that is left on still gets its daily backup.
    setInterval(daily, 30 * 60_000)
    await createWindow()
  }).catch((error: unknown) => {
    console.error(error)
    dialog.showErrorBox('awLIB açılamadı', String((error as Error).message ?? error))
    app.exit(1)
  })
}
