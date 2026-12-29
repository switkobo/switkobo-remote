param([Parameter(Mandatory)][string]$PixelIp)
$ErrorActionPreference='Stop'
$path="$env:LOCALAPPDATA\SwitkoboManager\Mobile"
if(!(Test-Path "$path\web.pfx")){
  $caKey=[Security.Cryptography.RSA]::Create(3072)
  $key=[Security.Cryptography.RSA]::Create(2048)
  try{
    $sha=[Security.Cryptography.HashAlgorithmName]::SHA256
    $padding=[Security.Cryptography.RSASignaturePadding]::Pkcs1
    $ca=[Security.Cryptography.X509Certificates.CertificateRequest]::new("CN=Switkobo Pixel Local CA",$caKey,$sha,$padding)
    $ca.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true,$true,0,$true))
    $ca.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new('KeyCertSign,CrlSign',$true))
    $ca.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($ca.PublicKey,$false))
    $now=[datetimeoffset]::UtcNow
    $root=$ca.CreateSelfSigned($now.AddDays(-2),$now.AddDays(366))
    $req=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=switkobo.local',$key,$sha,$padding)
    $san=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
    $san.AddDnsName('switkobo.local')
    $san.AddIpAddress([ipaddress]$PixelIp)
    $req.CertificateExtensions.Add($san.Build())
    $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false,$false,0,$true))
    $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new('DigitalSignature,KeyEncipherment',$true))
    $oids=[Security.Cryptography.OidCollection]::new()
    [void]$oids.Add([Security.Cryptography.Oid]::new("1.3.6.1.5.5.7.3.1"))
    $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($oids,$false))
    $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($req.PublicKey,$false))
    $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509AuthorityKeyIdentifierExtension]::CreateFromCertificate($root,$true,$false))
    $leaf=$req.Create($root,$now.AddDays(-1),$now.AddDays(360),[Security.Cryptography.RandomNumberGenerator]::GetBytes(16))
    $server=[Security.Cryptography.X509Certificates.RSACertificateExtensions]::CopyWithPrivateKey($leaf,$key)
    $pass=[IO.File]::ReadAllText("$path\tls.key").Trim()
    [IO.File]::WriteAllBytes("$path\pixel-ca.cer",$root.RawData)
    [IO.File]::WriteAllBytes("$path\web.pfx",$server.Export('Pfx',$pass))
  } finally {
    if($root){$root.Dispose()}
    if($server){$server.Dispose()}
    $caKey.Dispose()
    $key.Dispose()
  }
}
(Get-FileHash "$path\pixel-ca.cer").Hash
node -e "require('./web/node_modules/qrcode').toFile('deliverables/Pixel-Certificate.png','http://'+process.argv[1]+':48770/pixel-ca.cer',{scale:12,margin:4})" $PixelIp