$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot
$source = Join-Path $workspace 'Stalker_bot_game_2'
$target = Join-Path $workspace 'Stalker_bot_game_2-store-2.2.1'
if (!(Test-Path -LiteralPath $target -PathType Container)) { return }
$manifest = Get-Content -LiteralPath (Join-Path $source 'manifest.json') -Raw | ConvertFrom-Json
$installed = Get-Content -LiteralPath (Join-Path $target 'manifest.json') -Raw | ConvertFrom-Json
if ($installed.name -ne $manifest.name) { throw 'Папка загрузки содержит другое расширение.' }
if ([version]$installed.version -gt [version]$manifest.version) { throw 'В папке браузера установлена более новая версия.' }
$files = 'engine.js', 'screen.js', 'runner.js', 'worker.js', 'panel.html', 'panel.css', 'panel.js', 'rules.json', 'manifest.json'
foreach ($file in $files) {
    $from = Join-Path $source $file
    $to = Join-Path $target $file
    if (!(Test-Path -LiteralPath $to) -or (Get-FileHash -LiteralPath $from).Hash -ne (Get-FileHash -LiteralPath $to).Hash) {
        Copy-Item -LiteralPath $from -Destination $to
    }
    if ((Get-FileHash -LiteralPath $from).Hash -ne (Get-FileHash -LiteralPath $to).Hash) { throw "Не совпала контрольная сумма $file" }
}
$marker = Join-Path $target 'local-release.json'
$temp = $marker + '.tmp'
@{ version = $manifest.version } | ConvertTo-Json -Compress | Set-Content -LiteralPath $temp -Encoding utf8
[IO.File]::Move($temp, $marker, $true)
Write-Output ("Обновлена папка Яндекс Браузера до {0}" -f $manifest.version)
