param([Parameter(Mandatory)][string]$Serial,
      [string]$Adb="$env:LOCALAPPDATA\SwitkoboManager\scrcpy\adb.exe",
      [string]$PixelIp,
      [switch]$RotateAccess)
$ErrorActionPreference='Stop'
Set-Location "$PSScriptRoot\.."
$expected=(Get-Content "$env:LOCALAPPDATA\SwitkoboManager\pixel-serial" -Raw).Trim()
if((& $adb -P 5039 -s $serial shell getprop ro.serialno).Trim() -ne $expected){throw 'Pixel mismatch'}
$path="$env:LOCALAPPDATA\SwitkoboManager\Mobile"
New-Item -Force -ItemType Directory $path | Out-Null
if($RotateAccess -or !(Test-Path "$path\admin.key")){
  $token=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
  [IO.File]::WriteAllText("$path\admin.key",$token)
}
if(!(Test-Path "$path\dashboard.pfx")){
  $pass=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
  $rsa=[Security.Cryptography.RSA]::Create(2048)
  $req=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=switkobo.local',$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $san=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $san.AddDnsName("switkobo.local")
  if($PixelIp){$san.AddIpAddress([ipaddress]$PixelIp)}
  $req.CertificateExtensions.Add($san.Build())
  $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false,$false,0,$true))
  $oids=[Security.Cryptography.OidCollection]::new()
  [void]$oids.Add([Security.Cryptography.Oid]::new("1.3.6.1.5.5.7.3.1"))
  [void]$oids.Add([Security.Cryptography.Oid]::new("1.3.6.1.5.5.7.3.2"))
  $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($oids,$false))
  $cert=$req.CreateSelfSigned([datetimeoffset]::UtcNow.AddDays(-1),[datetimeoffset]::UtcNow.AddDays(360))
  [IO.File]::WriteAllBytes("$path\dashboard.pfx",$cert.Export('Pfx',$pass))
  [IO.File]::WriteAllBytes("$path\dashboard.cer",$cert.RawData)
  [IO.File]::WriteAllText("$path\tls.key",$pass)
}
(Get-FileHash "$path\pixel-ca.cer").Hash
node -e "const fs=require('fs'),q=require('./web/node_modules/qrcode'),d=process.argv[1];q.toFile('deliverables/Pixel-Admin-Private.png','https://switkobo.local:48768/#'+fs.readFileSync(d+'/admin.key','utf8').trim(),{scale:10,margin:4})" $path

if(!(Test-Path "$path\pixel.pem")){throw 'Pair Android service before deploying'}
node mobile/verify-qr.cjs
if($LASTEXITCODE){throw 'Check dashboard QR'}
$ErrorActionPreference='Stop'
$path="$env:LOCALAPPDATA\SwitkoboManager\Mobile"
$pkg="$path\mobile.tgz"
tar -czf $pkg -C mobile server.mjs index.html style.css ui.js mark.png install.sh ensure.sh -C $path dashboard.pfx admin.key tls.key pixel.pem pixel-ca.cer web.pfx -C "$pwd\web" local-name.mjs
if($LASTEXITCODE){throw 'package failed'}
$sum=(Get-FileHash $pkg).Hash.ToLowerInvariant()
$id=[guid]::NewGuid().ToString('N')
& $adb -P 5039 -s $serial reverse tcp:38628 tcp:38628
if($LASTEXITCODE){throw 'reverse failed'}
$server=Start-Process -FilePath (Get-Command node).Source -ArgumentList "mobile/serve-package.cjs $id `"$pkg`"" -WindowStyle Hidden -PassThru
& $adb -P 5039 -s $serial shell 'input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; am start -n com.termux/.app.TermuxActivity; sleep 1'
$focus=(& $adb -P 5039 -s $serial shell dumpsys window | Select-String 'mCurrentFocus=' | Out-String)
if($focus -notlike '*com.termux/com.termux.app.TermuxActivity*'){throw 'Termux unavailable'}
$line="cd ~/pixel-tv && umask 077 && curl -fsS 127.0.0.1:38628/$id -o mobile.tgz && sha256sum mobile.tgz | grep -q ^$sum && mkdir -p mobile-new && tar xzf mobile.tgz -C mobile-new && bash mobile-new/install.sh"
$line=$line.Replace(' ','%s')
& $adb -P 5039 -s $serial shell "input keycombination 113 49; input text '$line'; input keyevent ENTER; sleep 4; logcat -d -s SwitMobile | tail -2"
& $adb -P 5039 -s $serial reverse --remove tcp:38628
if(!$server.HasExited){$server.Kill()}
