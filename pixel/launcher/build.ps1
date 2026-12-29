param([string]$JavaHome=$env:JAVA_HOME,
      [string]$Sdk=$env:ANDROID_HOME)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$work="$root\.tools\home-build"
$platform="$Sdk\platforms\android-35\android.jar"
$tools="$Sdk\build-tools\35.0.0"
if (!$Sdk) {
    $platform="$root\.tools\android-35\android.jar"
    $tools="$root\.tools\android-15"
}
if (!$JavaHome) { $JavaHome=(Get-ChildItem "$root\.tools\jdk-17*" -Directory | Select-Object -First 1).FullName }
New-Item -ItemType Directory -Force "$work\classes","$root\deliverables" | Out-Null
function Invoke-AndroidBuildTool([string]$Program) {
    & $Program @args
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with $LASTEXITCODE" }
}
Push-Location $work
try {
    $java="$JavaHome\bin\java.exe"
    Invoke-AndroidBuildTool "$JavaHome\bin\javac.exe" -encoding UTF-8 -source 8 -target 8 -bootclasspath "$platform;$tools\core-lambda-stubs.jar" -d classes "$PSScriptRoot\Home.java" "$PSScriptRoot\Wireless.java" "$PSScriptRoot\Recovery.java" "$PSScriptRoot\Watchdog.java"
    Invoke-AndroidBuildTool "$JavaHome\bin\jar.exe" cf code.jar -C classes .
    Invoke-AndroidBuildTool $java -cp "$tools\lib\d8.jar" com.android.tools.r8.D8 --min-api 29 --lib $platform --output . code.jar
    Invoke-AndroidBuildTool "$tools\aapt2.exe" link -I $platform --manifest "$PSScriptRoot\AndroidManifest.xml" -o base.apk
    Invoke-AndroidBuildTool "$tools\aapt.exe" add base.apk classes.dex
    Invoke-AndroidBuildTool "$tools\zipalign.exe" -f 4 base.apk aligned.apk
    if (!(Test-Path home.p12)) {
        Invoke-AndroidBuildTool "$JavaHome\bin\keytool.exe" -genkeypair -keystore home.p12 -alias home -storepass android -keyalg RSA -keysize 2048 -validity 3650 -dname 'CN=Switkobo Local Debug'
    }
    $apk="$root\deliverables\Switkobo-Home.apk"
    Invoke-AndroidBuildTool $java -jar "$tools\lib\apksigner.jar" sign --ks home.p12 --ks-pass pass:android --out $apk aligned.apk
    Invoke-AndroidBuildTool $java -jar "$tools\lib\apksigner.jar" verify --verbose $apk
    Invoke-AndroidBuildTool tar.exe -czf "$root\deliverables\termux-home.tar.gz" -C "$root\pixel" launcher/setup.sh start.sh supervisor.mjs
} finally { Pop-Location }
