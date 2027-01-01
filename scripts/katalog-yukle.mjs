// Web kataloğunun sayfasını (web/katalog/) madematik.com/kutuphane/ altına yükler: `npm run katalog`.
// `-- --dry-run` yüklemeden listeler. Yalnız kendi dosyalarını yazar, hiçbir şey silmez; kitap listesine
// (katalog.json) dokunmaz, onu awLIB gönderir.
// Sunucudaki anahtar özetine (ayar.php) dokunmaz: anahtarı awLIB'den yönetici yenileyebilir. Anahtar her yerden kaybolduysa
// `-- --yeni-anahtar` yenisini üretir, .local/katalog-anahtar.txt'ye yazar (depoya girmez) ve özetini yükler.
// FTP bilgileri kardeş projenin gitignore'daki .env dosyasından okunur (aynı sunucu hesabı); ekrana yazılmaz.
import { Client } from 'basic-ftp'
import dotenv from 'dotenv'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

const FOLDER = 'kutuphane'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.join(root, 'web/katalog')
const dryRun = process.argv.includes('--dry-run')
const newKey = process.argv.includes('--yeni-anahtar')

const keyFile = path.join(root, '.local/katalog-anahtar.txt')
if ((newKey || !existsSync(keyFile)) && !dryRun) {
  mkdirSync(path.dirname(keyFile), { recursive: true })
  writeFileSync(keyFile, `${randomBytes(20).toString('hex').match(/.{8}/g).join('-')}\n`, { mode: 0o600 })
}
const settings = () => `<?php return ['key_hash' => '${createHash('sha256').update(readFileSync(keyFile, 'utf8').trim()).digest('hex')}'];\n`

const env = dotenv.config({ path: path.join(root, '../awDOC/.env'), quiet: true, processEnv: {} }).parsed ?? {}
for (const name of ['FTP_HOST', 'FTP_USER', 'FTP_PASSWORD', 'FTP_REMOTE_DIR']) if (!env[name]) throw new Error(`${name} yok`)
const target = path.posix.join(path.posix.dirname(env.FTP_REMOTE_DIR.replace(/\/+$/, '')), FOLDER)
// index.html en son: açan, yarım yüklenmiş sayfa görmez.
const files = readdirSync(source).filter(name => !/^(katalog.*\.(json|tmp)|ayar\.php)$/.test(name)).sort((a, b) => (a === 'index.html') - (b === 'index.html'))

const client = new Client(30_000)
try {
  await client.access({ host: env.FTP_HOST, port: Number(env.FTP_PORT || 21), user: env.FTP_USER, password: env.FTP_PASSWORD, secure: env.FTP_SECURE !== 'false' })
  const there = (await client.list(path.posix.dirname(target))).some(item => item.name === FOLDER)
  const present = there ? (await client.list(target)).map(item => item.name) : []
  console.log(`${target}: ${there ? `var (${present.join(', ')})` : 'yok, açılacak'}`)
  // Aynı adda başka bir şey varsa üstüne yazılmaz.
  if (present.length > 0 && !present.includes('guncelle.php')) throw new Error('Klasörde katalogdan başka dosyalar var; durduruldu.')
  const withKey = newKey || !present.includes('ayar.php')
  if (dryRun) for (const name of [...(withKey ? ['ayar.php'] : []), ...files]) console.log(`  ↑ ${name} (yüklenmedi)`)
  else {
    await client.ensureDir(target)
    if (withKey) {
      await client.uploadFrom(Readable.from([settings()]), `${target}/ayar.php`)
      console.log(`  ↑ ayar.php (anahtar: ${path.relative(root, keyFile)})`)
    }
    for (const name of files) {
      await client.uploadFrom(path.join(source, name), `${target}/${name}`)
      console.log(`  ↑ ${name}`)
    }
    console.log(`✓ https://www.madematik.com/${FOLDER}/`)
  }
} catch (error) {
  console.error('✗ Yükleme hatası:', error.message)
  process.exitCode = 1
} finally {
  client.close()
}
