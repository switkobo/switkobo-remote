param([string]$OutputPath)
$ErrorActionPreference='Stop'
$fx="$env:windir\Microsoft.NET\Framework64\v4.0.30319"
$out=Join-Path $PSScriptRoot '..\deliverables\Switkobo Manager.exe'
if($OutputPath){$out=[IO.Path]::GetFullPath($OutputPath)}
Push-Location $PSScriptRoot
try {
    # Render the actual WPF brand mark at Windows shell and high-DPI sizes.
    Add-Type -AssemblyName PresentationFramework
    [xml]$layout=[IO.File]::ReadAllText("$PSScriptRoot\Main.xaml")
    $mark=[Windows.Markup.XamlReader]::Parse($layout.SelectSingleNode("//*[@Name='BrandMark']").OuterXml)
    $mark.Measure([Windows.Size]::new(36,36))
    $mark.Arrange([Windows.Rect]::new(0,0,36,36))
    $mark.UpdateLayout()
    $sizes=16,20,24,32,40,48,64,96,128,256
    $writer=[IO.BinaryWriter]::new([IO.File]::Create("$PSScriptRoot\..\deliverables\manager.ico"))
    try {
        $writer.Write([uint16]0);$writer.Write([uint16]1);$writer.Write([uint16]$sizes.Count)
        $offset=6+16*$sizes.Count
        foreach($size in $sizes){
            $dpi=96.0*$size/36
            $image=[Windows.Media.Imaging.RenderTargetBitmap]::new($size,$size,$dpi,$dpi,[Windows.Media.PixelFormats]::Pbgra32)
            $image.Render($mark)
            $png=[Windows.Media.Imaging.PngBitmapEncoder]::new()
            $png.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($image))
            $stream=[IO.MemoryStream]::new()
            $png.Save($stream)
            $entry=[byte]($size % 256)
            $writer.Write($entry);$writer.Write($entry);$writer.Write([uint16]0)
            $writer.Write([uint16]1);$writer.Write([uint16]32)
            $writer.Write([int]$stream.Length);$writer.Write([int]$offset)
            $pos=$writer.BaseStream.Position
            $writer.BaseStream.Position=$offset
            $writer.Write($stream.ToArray())
            $offset+=$stream.Length
            $writer.BaseStream.Position=$pos
            $stream.Dispose()
        }
    } finally {$writer.Dispose()}
    node build-qr.cjs ..\deliverables\local-qr.cjs
    if($LASTEXITCODE){throw 'QR build failed'}
    & "$fx\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /win32icon:..\deliverables\manager.ico /resource:Main.xaml,Main.xaml /resource:..\deliverables\local-qr.cjs,local-qr.cjs /resource:bundle.cjs,bundle.cjs /resource:..\web\scripts\pwa-assets.mjs,pwa-assets.mjs "/out:$out" "/r:$fx\WPF\PresentationCore.dll" "/r:$fx\WPF\PresentationFramework.dll" "/r:$fx\WPF\WindowsBase.dll" /r:System.Xaml.dll /r:System.Security.dll /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll Manager.cs Wireless.cs PixelViewer.cs
    if($LASTEXITCODE){throw 'Manager compile failed'}
} finally {Pop-Location}
