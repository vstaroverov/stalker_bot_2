$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot
$extension = Join-Path $workspace 'Stalker_bot_game_2'
$manifest = Get-Content -LiteralPath (Join-Path $extension 'manifest.json') -Raw | ConvertFrom-Json
$package = Join-Path $workspace ("Stalker_bot_game_2-store-{0}.zip" -f $manifest.version)
$files = 'manifest.json', 'engine.js', 'screen.js', 'runner.js', 'worker.js', 'panel.html', 'panel.css', 'panel.js', 'rules.json'
node (Join-Path $PSScriptRoot 'build-extension.cjs')
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать расширение.' }
Compress-Archive -LiteralPath @($files | ForEach-Object { Join-Path $extension $_ }) -DestinationPath $package -Force
$zip = [IO.Compression.ZipFile]::OpenRead($package)
try {
    if (Compare-Object ($files | Sort-Object) ($zip.Entries.FullName | Sort-Object)) {
        throw 'Состав пакета отличается от ожидаемого.'
    }
} finally {
    $zip.Dispose()
}
Get-Item -LiteralPath $package
