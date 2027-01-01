# Run with the paired Pixel unlocked and an idle Termux shell.
param([int]$Port=0,[ValidateSet(5037,5039)][int]$AdbServer=5039)
$ErrorActionPreference='Stop'
Set-Location "$PSScriptRoot\.."
$dir="$env:LOCALAPPDATA\SwitkoboManager"
$adb="$dir\scrcpy\adb.exe"
$expected=(Get-Content "$dir\pixel-serial" -Raw).Trim()
$device=$expected
if($Port){
    $ip=(Get-Content "$dir\last-ip" -Raw).Trim()
    if($Port -le 1024 -or $Port -gt 65535 -or $ip -notmatch '^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)[\d.]+$'){throw 'Invalid endpoint'}
    $device="$ip"+":$Port"
    & $adb -P $AdbServer connect $device | Out-Null
}
if(!$expected -or (& $adb -P $AdbServer -s $device shell getprop ro.serialno) -cne $expected){throw 'Unlock and authorize the paired Pixel first.'}
$id=[guid]::NewGuid().ToString('N')
$pkg="$dir\wireless-$id.tgz"
tar -czf $pkg -C manager control.mjs health.mjs wireless.mjs pixel-control.mjs install-wireless.sh
if($LASTEXITCODE){throw 'Packaging failed'}
$sum=(Get-FileHash $pkg).Hash.ToLowerInvariant()
& $adb -P $AdbServer -s $device reverse --no-rebind tcp:38628 tcp:38628
if($LASTEXITCODE){throw 'Port forwarding unavailable'}
try{
    $server=Start-Process node -ArgumentList "mobile/serve-package.cjs $id `"$pkg`"" -WindowStyle Hidden -PassThru
    & $adb -P $AdbServer -s $device shell 'am start -n com.termux/.app.TermuxActivity; sleep 1' | Out-Null
    function Send-TermuxLine([string]$line){
        $focus=(& $adb -P $AdbServer -s $device shell dumpsys window | Select-String 'mCurrentFocus=' | Out-String)
        if($focus -notlike '*com.termux/com.termux.app.TermuxActivity*'){throw 'Termux unavailable'}
        $line=$line.Replace(' ','%s')
        & $adb -P $AdbServer -s $device shell "input text '$line'; input keyevent ENTER; sleep 1"
        if($LASTEXITCODE){throw 'Termux input failed'}
    }
    if($server.HasExited){throw 'Transfer service unavailable'}
    Send-TermuxLine "cd && cd pixel-tv/manager && umask 077 && mkdir stage-$id && cd stage-$id && echo stage-$id | /system/bin/log -t SwitPort"
    if(!(& $adb -P $AdbServer -s $device shell 'logcat -d -s SwitPort | tail -4' | Select-String -SimpleMatch "stage-$id")){
        throw 'The private staging directory was not confirmed. Transfer cancelled.'
    }
    Send-TermuxLine "curl -fsS 127.0.0.1:38628/$id -o update.tgz"
    if(!$server.WaitForExit(5000) -or $server.ExitCode){throw 'Transfer failed'}
    Send-TermuxLine "sha256sum update.tgz | grep -q ^$sum && tar xzf update.tgz && bash install-wireless.sh && echo $id | /system/bin/log -t SwitPort && cd .."
    $confirmed=& $adb -P $AdbServer -s $device shell 'logcat -d -s SwitPort | tail -4' | Select-String -Pattern "SwitPort:\s+$id$"
    if(!$confirmed){throw 'Pixel did not confirm the installation. Check Termux.'}
}finally{
    & $adb -P $AdbServer -s $device reverse --remove tcp:38628
    if($server -and !$server.HasExited){$server.Kill()}
}
