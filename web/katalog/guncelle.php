<?php
// Web kataloğunun güncelleme ucu: awLIB'in gönderdiği kitap listesini denetler ve katalog.json olarak yazar; ardından
// sunucuda olmayan kapak görsellerini alır (kapak/<içeriğin özeti>.jpg). Listede artık olmayan kapak silinir.
// İstek: POST, gövde gzip'lenmiş JSON, başlık X-Katalog-Anahtar. Anahtarın kendisi sunucuda durmaz, yalnız özeti
// (ayar.php). Yanıt: {"books": sayı, "missing": [kapak adları]}, {"covers": sayı}, {"key": true} ya da {"error": "neden"}.

declare(strict_types=1);

const MAX_PACKED = 4_000_000;
const MAX_PLAIN = 24_000_000;
const MAX_BOOKS = 100_000;
const MAX_COVER = 200_000;
const COVERS = __DIR__ . '/kapak';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function answer(int $status, array $value): never
{
    http_response_code($status);
    echo json_encode($value, JSON_UNESCAPED_UNICODE);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') answer(405, ['error' => 'method']);
$settings = is_file(__DIR__ . '/ayar.php') ? require __DIR__ . '/ayar.php' : [];
$hash = is_array($settings) ? (string) ($settings['key_hash'] ?? '') : '';
if (strlen($hash) !== 64 || !hash_equals($hash, hash('sha256', (string) ($_SERVER['HTTP_X_KATALOG_ANAHTAR'] ?? '')))) answer(403, ['error' => 'key']);

$packed = file_get_contents('php://input', false, null, 0, MAX_PACKED + 1);
if ($packed === false || $packed === '' || strlen($packed) > MAX_PACKED) answer(413, ['error' => 'size']);
$plain = @gzdecode($packed, MAX_PLAIN);
$data = $plain === false ? null : json_decode($plain, true, 8);

$text = static fn (mixed $value, int $max): bool => is_string($value) && mb_strlen($value) <= $max;
$count = static fn (mixed $value): bool => is_int($value) && $value >= 0 && $value <= 10_000;

// Önce yanına yazılır, sonra yerine konur: o anda açan yarım dosya görmez.
function put(string $target, string $content): bool
{
    $partial = __DIR__ . '/katalog-' . bin2hex(random_bytes(6)) . '.tmp';
    if (@file_put_contents($partial, $content) === strlen($content) && @rename($partial, $target)) return true;
    @unlink($partial);
    return false;
}

// Anahtar yenileme: eski anahtarla gelen program yenisinin özetini verir; bundan sonra yalnız yenisi geçer.
if (is_array($data) && ($data['version'] ?? null) === 2 && array_key_exists('key_hash', $data)) {
    $next = $data['key_hash'];
    if (!is_string($next) || !preg_match('/^[0-9a-f]{64}$/D', $next)) answer(422, ['error' => 'key_hash']);
    if (!put(__DIR__ . '/ayar.php', "<?php return ['key_hash' => '$next'];\n")) answer(500, ['error' => 'write']);
    if (function_exists('opcache_invalidate')) @opcache_invalidate(__DIR__ . '/ayar.php', true);
    answer(200, ['key' => true]);
}

if (is_array($data) && ($data['version'] ?? null) === 2 && is_array($data['covers'] ?? null)) {
    if (!is_dir(COVERS) && !@mkdir(COVERS, 0755)) answer(500, ['error' => 'write']);
    $images = [];
    foreach ($data['covers'] as $name => $value) {
        $image = is_string($value) ? base64_decode($value, true) : false;
        // Ad, içeriğin özetidir: başka bir dosyanın üstüne yazılamaz. Yalnız JPEG kabul edilir.
        if ($image === false || strlen($image) > MAX_COVER || substr(hash('sha256', $image), 0, 20) !== (string) $name
            || (@getimagesizefromstring($image)[2] ?? 0) !== IMAGETYPE_JPEG) answer(422, ['error' => 'covers']);
        $images[(string) $name] = $image;
    }
    foreach ($images as $name => $image) if (!put(COVERS . "/$name.jpg", $image)) answer(500, ['error' => 'write']);
    answer(200, ['covers' => count($images)]);
}

// Yalnız bilinen alanlar yazılır; fazladan gelen bir alan (ör. üye bilgisi) siteye hiç çıkmaz.
if (!is_array($data) || ($data['version'] ?? null) !== 2 || !$text($data['school'] ?? null, 200)
    || !is_string($data['at'] ?? null) || !preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/', $data['at'])
    || !is_array($data['groups'] ?? null) || !is_array($data['topics'] ?? null)
    || !is_array($data['books'] ?? null) || !array_is_list($data['books']) || count($data['books']) > MAX_BOOKS) answer(422, ['error' => 'content']);
foreach ($data['groups'] as $group) {
    if (!is_array($group) || !array_is_list($group) || count($group) !== 2 || !$text($group[0], 20) || !$text($group[1], 200)) answer(422, ['error' => 'groups']);
}
foreach ($data['topics'] as $name) if (!$text($name, 200)) answer(422, ['error' => 'topics']);
foreach ($data['books'] as $book) {
    if (!is_array($book) || !array_is_list($book) || count($book) !== 11
        || !$text($book[0], 1000) || !$text($book[1], 1000) || !$text($book[2], 20) || !$text($book[3], 20)
        || !$count($book[4]) || !$count($book[5]) || !is_array($book[6]) || !array_is_list($book[6])
        || !$text($book[7], 500) || !$text($book[8], 50) || !$text($book[9], 20)
        || !is_string($book[10]) || !preg_match('/^([0-9a-f]{20})?$/D', $book[10])) answer(422, ['error' => 'books']);
    foreach ($book[6] as $place) if (!$text($place, 200)) answer(422, ['error' => 'places']);
}

$json = json_encode([
    'version' => 2, 'school' => $data['school'], 'at' => $data['at'],
    'groups' => array_values($data['groups']), 'topics' => (object) $data['topics'], 'books' => $data['books'],
], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
if ($json === false || !put(__DIR__ . '/katalog.json', $json)) answer(500, ['error' => 'write']);

$wanted = array_fill_keys(array_filter(array_column($data['books'], 10)), true);
foreach (glob(COVERS . '/*.jpg') ?: [] as $file) {
    $name = basename($file, '.jpg');
    if (isset($wanted[$name])) unset($wanted[$name]);
    elseif (preg_match('/^[0-9a-f]{20}$/D', $name)) @unlink($file);
}
answer(200, ['books' => count($data['books']), 'missing' => array_map('strval', array_keys($wanted))]);
