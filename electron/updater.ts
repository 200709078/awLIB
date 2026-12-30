import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { UserError } from './errors.js'

/** `current`: nothing newer; `unknown`: no network or no release to ask. */
export type UpdateState = { kind: 'current' | 'unknown'; version: string } | { kind: 'available'; version: string; installable: boolean }

type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>
interface Release { version: string; assets: Map<string, string> }

/** True when `next` is a newer x.y.z than `current`. */
export function isNewer(next: string, current: string): boolean {
  const parse = (version: string): number[] | null => version.match(/^v?(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number) ?? null
  const [a, b] = [parse(next), parse(current)]
  if (!a || !b) return false
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index]! > b[index]!
  return false
}

/** The hash SHA256SUMS.txt gives for a file, or ''. */
export function sumOf(sums: string, file: string): string {
  return sums.split('\n').map(line => line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/)).find(match => match?.[2] === file)?.[1] ?? ''
}

/**
 * Looks at the project's latest GitHub release and installs its package for this system. The release
 * has fixed file names and SHA256SUMS.txt (scripts/release-assets.mjs); nothing is installed unless
 * the sum matches.
 */
export class Updater {
  readonly #options: { repository: string; version: string; folder: string; fetch: Fetch }
  #release: Release | null = null

  constructor(options: { repository: string; version: string; folder: string; fetch: Fetch }) {
    this.#options = options
  }

  /** The package that suits how the program was installed; null for a copy run from its source. */
  get package(): string | null {
    if (process.platform === 'win32') return 'awLIB-win-x64.exe'
    if (process.env.APPIMAGE) return 'awLIB-linux-x86_64.AppImage'
    return process.platform === 'linux' && process.execPath.startsWith('/opt/') ? 'awLIB-linux-amd64.deb' : null
  }

  async check(): Promise<UpdateState> {
    const { repository, version, fetch } = this.#options
    try {
      const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'awLIB' },
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) return { kind: 'unknown', version }
      const release = await response.json() as { tag_name: string; assets: { name: string; browser_download_url: string }[] }
      if (!isNewer(release.tag_name, version)) return { kind: 'current', version }
      this.#release = { version: release.tag_name.replace(/^v/, ''), assets: new Map(release.assets.map(asset => [asset.name, asset.browser_download_url])) }
      const file = this.package
      return { kind: 'available', version: this.#release.version, installable: file !== null && this.#release.assets.has(file) && this.#release.assets.has('SHA256SUMS.txt') }
    } catch {
      return { kind: 'unknown', version }
    }
  }

  async download(): Promise<string> {
    const file = this.package
    const url = file && this.#release?.assets.get(file)
    const sumsUrl = this.#release?.assets.get('SHA256SUMS.txt')
    if (!file || !url || !sumsUrl) throw new UserError('Bu bilgisayar için güncelleme paketi bulunamadı.')
    const get = async (address: string, time: number): Promise<Buffer> => {
      if (!address.startsWith(`https://github.com/${this.#options.repository}/`)) throw new UserError('Güncelleme adresi tanınmadı.')
      const response = await this.#options.fetch(address, { signal: AbortSignal.timeout(time) })
      if (!response.ok) throw new Error(String(response.status))
      return Buffer.from(await response.arrayBuffer())
    }
    let data: Buffer
    let sum: string
    try {
      sum = sumOf((await get(sumsUrl, 30_000)).toString('utf8'), file)
      data = await get(url, 30 * 60_000)
    } catch (error) {
      if (error instanceof UserError) throw error
      throw new UserError('Güncelleme indirilemedi. İnternet bağlantısını denetleyip yeniden deneyin.')
    }
    if (!sum || createHash('sha256').update(data).digest('hex') !== sum) throw new UserError('İndirilen dosya doğrulanamadı; kurulmadı.')
    rmSync(this.#options.folder, { recursive: true, force: true })
    mkdirSync(this.#options.folder, { recursive: true })
    const target = path.join(this.#options.folder, file)
    writeFileSync(target, data)
    return target
  }

  /**
   * Installs a downloaded package. On Windows the installer waits for the program to close;
   * on Linux the package is in place when this returns.
   */
  async install(file: string): Promise<'restart' | 'quit'> {
    if (process.platform === 'win32') {
      await new Promise<void>((resolve, reject) => {
        // The arguments electron-builder's installer knows: quiet, and start the program again.
        const child = spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' })
        child.once('error', () => reject(new UserError('Güncelleme başlatılamadı.')))
        child.once('spawn', () => {
          child.unref()
          resolve()
        })
      })
      return 'quit'
    }
    const { APPIMAGE } = process.env
    if (APPIMAGE && existsSync(APPIMAGE)) {
      const partial = `${APPIMAGE}.yeni`
      try {
        copyFileSync(file, partial)
        chmodSync(partial, 0o755)
        renameSync(partial, APPIMAGE)
      } catch {
        rmSync(partial, { force: true })
        throw new UserError('Program dosyası değiştirilemedi. Bulunduğu klasöre yazma izni gerekir.')
      }
      return 'restart'
    }
    try {
      await promisify(execFile)('pkexec', ['apt-get', 'install', '-y', file])
    } catch {
      throw new UserError('Güncelleme kurulmadı. Bilgisayarın yönetici parolası gerekir.')
    }
    return 'restart'
  }
}
