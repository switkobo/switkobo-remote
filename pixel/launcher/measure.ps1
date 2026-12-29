# Start before a manually initiated reboot. This script never powers off the phone.
param([string]$Adb = "$HOME\Downloads\scrcpy-win64-v5.0.1\adb.exe",
      [string]$Serial = '0A291JEC221095')
$ErrorActionPreference='Stop'
function Read-BootCount {
    $count = & $Adb -s $Serial shell settings get global boot_count 2>$null
    if ($LASTEXITCODE -eq 0 -and "$count" -match '^\d+$') { return [int]$count }
}
$before=Read-BootCount
if ($null -eq $before) { throw 'Connect the authorized Pixel before measuring.' }
Write-Output "Waiting for a new boot after $before"
$end=(Get-Date).AddMinutes(10)
while ((Get-Date) -lt $end) {
    Start-Sleep -Seconds 1
    $boot=Read-BootCount
    if ($null -eq $boot -or $boot -le $before) { continue }
    $result=& $Adb -s $Serial shell "echo -e 'GET / HTTP/1.0\r\nHost: 127.0.0.1:48765\r\n\r\n' | nc -w 1 127.0.0.1 48765 | head -1; cat /proc/uptime" 2>$null
    if ($result.Count -ge 2 -and $result[0] -match '^HTTP/1\.[01] 200 ') {
        $elapsed=($result[-1] -split ' ')[0]
        Write-Output "Boot $boot first observed local HTTP success at $elapsed seconds of uptime."
        Write-Output 'Check Wi-Fi and the TV separately. ADB may reconnect after the server starts.'
        return
    }
}
throw 'No new boot with an accessible remote was observed in ten minutes.'
