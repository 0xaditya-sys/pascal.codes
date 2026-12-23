# Copyright (c) Microsoft Corporation. Licensed under the MIT License.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$File, [switch]$Smoke)
$ErrorActionPreference = 'Stop'
$target = (Resolve-Path -LiteralPath $File).Path
$bin = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Windows Kits\10\bin'
$tool = Get-ChildItem "$bin\*\x64\signtool.exe" | Sort-Object FullName -Descending | Select-Object -First 1
if (!$tool) { throw 'SignTool missing from the Windows SDK' }
$cert = $null
$pfx = Join-Path $env:RUNNER_TEMP ([guid]::NewGuid().ToString() + '.pfx')
try {
    if ($Smoke) {
        # Never trust or distribute the disposable test identity or its output.
        $copy = Join-Path $env:RUNNER_TEMP ([guid]::NewGuid().ToString() + '.exe')
        Copy-Item -LiteralPath $target -Destination $copy
        $target = $copy
        $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=Disposable CI Fixture' -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddDays(1)
    } else {
        if (!$env:SIGN_PFX -or !$env:SIGN_PASSWORD) { throw 'Signing credentials missing' }
        [IO.File]::WriteAllBytes($pfx, [Convert]::FromBase64String($env:SIGN_PFX))
        $password = ConvertTo-SecureString $env:SIGN_PASSWORD -AsPlainText -Force
        $env:SIGN_PFX = $env:SIGN_PASSWORD = $null
        $leaf = @(Import-PfxCertificate -FilePath $pfx -CertStoreLocation Cert:\CurrentUser\My -Password $password | Where-Object HasPrivateKey)
        if ($leaf.Count -ne 1) { throw 'Expected one signing key' }
        $cert = $leaf[0]
        if (!$cert.Verify()) { throw 'Signing certificate not trusted' }
    }
    $options = @('sign','/fd','SHA256','/sha1',$cert.Thumbprint)
    if (!$Smoke) { $options += @('/tr','http://timestamp.digicert.com','/td','SHA256') }
    & $tool.FullName @options $target
    if ($LASTEXITCODE) { throw 'Authenticode signing failed' }
    $signature = Get-AuthenticodeSignature -LiteralPath $target
    if ($signature.SignerCertificate.Thumbprint -ne $cert.Thumbprint) { throw 'Unexpected signer' }
    if ($Smoke) {
        Write-Host 'PASS - disposable Authenticode signing test'
    } else {
        & $tool.FullName verify /pa /all /tw $target
        if ($LASTEXITCODE -or $signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate) { throw 'Invalid or untimestamped Windows signature' }
        Write-Host 'PASS - timestamped Windows signature verified'
    }
} finally {
    if ($cert) { Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)" -DeleteKey -Force }
    if (Test-Path $pfx) { Remove-Item $pfx -Force }
    if ($Smoke -and $copy -and (Test-Path $copy)) { Remove-Item $copy -Force }
}
