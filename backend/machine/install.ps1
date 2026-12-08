[CmdletBinding()]
param([switch]$Offline)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:OS -ne 'Windows_NT') { throw 'Run this installer in Windows PowerShell.' }

function Get-UsablePython([string]$Executable, [string[]]$Prefix = @()) {
    if (!(Test-Path -LiteralPath $Executable -PathType Leaf)) { return }
    $probe = 'import sys, ssl, sqlite3, ctypes, http.server; print(sys.executable) if sys.version_info >= (3, 10) else sys.exit(1)'
    $arguments = @($Prefix) + @('-I', '-c', $probe)
    try {
        $result = @(& $Executable @arguments 2>$null)
        if ($LASTEXITCODE -eq 0 -and $result.Count -eq 1 -and (Test-Path -LiteralPath $result[0] -PathType Leaf)) { return [string]$result[0] }
    } catch { return }
}

function Find-DeskPython([string]$Directory) {
    $runtimeVersion = '3.14.10'
    foreach ($folder in @(Get-ChildItem -LiteralPath $Directory -Directory -Filter "runtime-$runtimeVersion-*")) {
        $installed = Get-UsablePython (Join-Path $folder.FullName 'python.exe')
        if ($installed) { return $installed }
    }
    foreach ($name in @('py','python','python3')) {
        $candidate = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (!$candidate) { continue }
        if ($name -ne 'py' -and $candidate.Source -match '\\Microsoft\\WindowsApps\\python[0-9.]*\.exe$') { continue }
        $prefix = @()
        if ($name -eq 'py') { $prefix = @('-3') }
        $installed = Get-UsablePython $candidate.Source -Prefix $prefix
        if ($installed) { return $installed }
    }
    $architecture = $env:PROCESSOR_ARCHITECTURE
    if ($env:PROCESSOR_ARCHITEW6432) { $architecture = $env:PROCESSOR_ARCHITEW6432 }
    switch ($architecture) {
        'AMD64' { $arch = 'amd64' }
        'ARM64' { $arch = 'arm64' }
        'x86'   { $arch = 'win32' }
        default { throw 'Install Python 3.10 or newer for this version of Windows, then run APG Setup again.' }
    }
    # SHA-256 checksums from https://www.python.org/downloads/release/python-31410/
    $hashes = @{
        amd64 = '90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159'
        arm64 = 'bbe116bb1248820359cbf25127ac5c7794ea161869d83686cfbc9a45203ff836'
        win32 = '11a28e8c00a6d8f56b0a6164d52546133a9ed015a5b33e04536917e4fd6e306c'
    }
    $name = "python-$runtimeVersion-embed-$arch.zip"
    $bundled = Join-Path $PSScriptRoot $name
    $stage = Join-Path $Directory ('setup-' + [guid]::NewGuid().ToString('N'))
    $null = New-Item -ItemType Directory -Path $stage
    try {
        $archive = Join-Path $stage $name
        if (Test-Path -LiteralPath $bundled -PathType Leaf) {
            Copy-Item -LiteralPath $bundled -Destination $archive
        } elseif ($Offline) {
            throw "Offline setup needs Python 3.10+ or the official $name beside install.ps1."
        } else {
            Write-Host "Downloading the private APG Python runtime from python.org ($arch)..."
            [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
            Invoke-WebRequest -UseBasicParsing -Uri "https://www.python.org/ftp/python/$runtimeVersion/$name" -OutFile $archive -MaximumRedirection 0 -TimeoutSec 120
        }
        if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $hashes[$arch]) { throw 'The Python runtime failed verification. Run APG Setup again.' }
        $expanded = Join-Path $stage 'python'
        Expand-Archive -LiteralPath $archive -DestinationPath $expanded
        if (!(Get-UsablePython (Join-Path $expanded 'python.exe'))) { throw 'The private Python runtime could not start on this PC.' }
        $target = Join-Path $Directory "runtime-$runtimeVersion-$arch"
        if (Test-Path -LiteralPath $target) { $target += '-' + [guid]::NewGuid().ToString('N') }
        [IO.Directory]::Move($expanded, $target)
        return (Join-Path $target 'python.exe')
    } finally {
        if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
    }
}

function Set-DeskAcl([string]$Path) {
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $system = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
    $acl = [System.Security.AccessControl.DirectorySecurity]::new()
    $acl.SetOwner($sid)
    $acl.SetAccessRuleProtection($true,$false)
    $inherit = [System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
    foreach ($identity in @($sid,$system)) {
        $rule = [System.Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl',$inherit,'None','Allow')
        $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $Path -AclObject $acl
}

function Set-DeskShortcut([string]$Path,[string]$Executable,[string]$Arguments,[string]$Directory) {
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($Path)
    $shortcut.TargetPath = $Executable
    $shortcut.Arguments = $Arguments
    $shortcut.WorkingDirectory = $Directory
    $shortcut.Save()
}

$deskDirectory = Join-Path $env:LOCALAPPDATA 'Echeneis\APGFrontDeskDev'
$null = New-Item -ItemType Directory -Force -Path $deskDirectory
if (((Get-Item -LiteralPath $deskDirectory).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Choose a regular local profile directory for APG Front Desk.' }
Set-DeskAcl $deskDirectory
$python = Find-DeskPython $deskDirectory
$pythonw = Join-Path (Split-Path -Parent $python) 'pythonw.exe'
if (!(Test-Path -LiteralPath $pythonw -PathType Leaf)) { $pythonw = $python }
$program = Join-Path $deskDirectory 'apg_local.py'
$download = Join-Path $deskDirectory ('companion-' + [guid]::NewGuid().ToString('N') + '.tmp')
$expectedSha = 'FAA47D569D5D0AC4CBFD2C5B35ADCA64B0ECC6F0641C011AA0D09E1C6B3988D8'
try {
    $source = if ($PSScriptRoot) { Join-Path $PSScriptRoot 'apg_local.py' } else { $null }
    if ($source -and (Test-Path -LiteralPath $source -PathType Leaf)) {
        Copy-Item -LiteralPath $source -Destination $download
    } elseif ($Offline) {
        throw 'Extract the entire APG setup ZIP so the installer can find apg_local.py.'
    } else {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        if (!$env:APG_CLOUD_ORIGIN) { throw 'Extract the complete setup ZIP or set APG_CLOUD_ORIGIN to your isolated APG test origin.' }
        $uri = [Uri]($env:APG_CLOUD_ORIGIN.TrimEnd('/') + '/machine/apg_local.py')
        if ($uri.Scheme -ne 'https' -and !($uri.Scheme -eq 'http' -and $uri.IsLoopback)) {
            throw 'The APG test origin must use HTTPS or local loopback HTTP.'
        }
        Invoke-WebRequest -UseBasicParsing -Uri $uri -MaximumRedirection 0 -OutFile $download
    }
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $download).Hash -ne $expectedSha) {
        throw 'The companion did not match this release. Download a fresh APG installer and retry.'
    }
    if (Test-Path -LiteralPath $program) {
        [IO.File]::Replace($download,$program,$null)
    } else {
        [IO.File]::Move($download,$program)
    }
} finally {
    if (Test-Path -LiteralPath $download) { Remove-Item -Force -LiteralPath $download }
}

$startup = [Environment]::GetFolderPath([Environment+SpecialFolder]::Startup)
$menu = [Environment]::GetFolderPath([Environment+SpecialFolder]::Programs)
$quotedProgram = '-I "' + $program + '"'
Set-DeskShortcut (Join-Path $startup 'APG Front Desk Service (Development).lnk') $pythonw ($quotedProgram + ' serve') $deskDirectory
Set-DeskShortcut (Join-Path $menu 'APG Front Desk (Development).lnk') $python ($quotedProgram + ' open --wait') $deskDirectory
Set-DeskShortcut (Join-Path $menu 'APG Connection Status (Development).lnk') $python ($quotedProgram + ' status --check --wait') $deskDirectory
Set-DeskShortcut (Join-Path $menu 'Pair APG Front Desk (Development).lnk') $python ($quotedProgram + ' pair --wait') $deskDirectory
$desktop = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
if ($desktop -and (Test-Path -LiteralPath $desktop -PathType Container)) {
    Set-DeskShortcut (Join-Path $desktop 'APG Front Desk (Development).lnk') $python ($quotedProgram + ' open --wait') $deskDirectory
}

if (!$Offline -and $env:APG_CLOUD_ORIGIN) {
    & $python -I $program pair --if-needed
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Pairing is incomplete. Open Pair APG Front Desk from Start when a new code or a connection is available.' }
}
Write-Host 'Setup is complete. APG Front Desk opens the local desk. APG Connection Status checks the service, pairing and pending intakes.'
& $python -I $program open --wait
if ($LASTEXITCODE -ne 0) { throw 'Open APG Connection Status from Start, then rerun Setup to repair the local desk.' }
