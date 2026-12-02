param([string]$Browser = 'C:\Program Files\Yandex\YandexBrowser\Application\browser.exe')
$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot
$extension = Join-Path $workspace 'Stalker_bot_game_2'
$package = Join-Path $workspace 'Stalker_bot_game_2.crx'
$keyDirectory = Join-Path $env:LOCALAPPDATA 'Stalker_bot_game_2'
$key = Join-Path $keyDirectory 'signing-key.pem'
if (!(Test-Path -LiteralPath $key)) { throw "Не найден ключ сборки: $key" }
node (Join-Path $PSScriptRoot 'build-extension.cjs')
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать расширение.' }
$before = if (Test-Path -LiteralPath $package) { (Get-Item -LiteralPath $package).LastWriteTimeUtc } else { [DateTime]::MinValue }
$profile = Join-Path ([IO.Path]::GetTempPath()) ('stalker-pack-' + [Guid]::NewGuid())
$args = '--headless --no-first-run --user-data-dir="' + $profile + '" --pack-extension="' + $extension + '" --pack-extension-key="' + $key + '"'
$p = Start-Process -FilePath $Browser -ArgumentList $args -PassThru -WindowStyle Hidden
if (!$p.WaitForExit(12000)) { throw 'Упаковщик не завершился.' }
if (!(Test-Path -LiteralPath $package) -or (Get-Item -LiteralPath $package).LastWriteTimeUtc -le $before) {
    throw 'Упаковщик не создал новый CRX.'
}
$bytes = [IO.File]::ReadAllBytes($package)
if ([Text.Encoding]::ASCII.GetString($bytes, 0, 4) -ne 'Cr24' -or [BitConverter]::ToUInt32($bytes, 4) -ne 3) {
    throw 'Формат файла отличается от CRX3.'
}
& (Join-Path $PSScriptRoot 'publish-local-extension.ps1')
Get-Item -LiteralPath $package
