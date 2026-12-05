# qqflow-server MCP launcher
#
# Keeps the MCP stdio stream clean: only `qqflow-server mcp` writes to stdout.
# Starts the local HTTP service hidden when it is not already listening, then
# hands stdio to the MCP subcommand.
#
# Workspace layout expected:
#   <workspace>/bundles/qqflow-mcp/launcher.ps1
#   <workspace>/vendor/qqflow-server-0.11.1/target/release/qqflow-server.exe
param(
    [ValidateSet('desktop', 'phone')]
    [string]$Source = 'desktop'
)

$ErrorActionPreference = 'Stop'

$workspace = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$exe = if ($env:QQFLOW_SERVER_EXE) { $env:QQFLOW_SERVER_EXE } else {
    Join-Path $workspace 'vendor/qqflow-server-0.11.1/target/release/qqflow-server.exe'
}
if (-not (Test-Path $exe)) {
    throw "qqflow-server.exe not found: $exe (build it first, or set QQFLOW_SERVER_EXE)"
}

$hostName = '127.0.0.1'
$profiles = @{
    desktop = @{ Port = 5032; DataDir = Join-Path $env:LOCALAPPDATA 'qqflow-server'; Marking = 'qqflow' }
    phone   = @{ Port = 5033; DataDir = Join-Path $env:APPDATA 'qqflow-server-phone'; Marking = 'qqflow-phone' }
}
$profile = $profiles[$Source]
$port = $profile.Port
$baseUrl = "http://${hostName}:${port}"
New-Item -ItemType Directory -Force -Path $profile.DataDir | Out-Null

function Test-QqflowPort {
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $client.Connect($hostName, $port)
        $client.Close()
        return $true
    } catch {
        return $false
    }
}

if (-not (Test-QqflowPort)) {
    $outLog = Join-Path $profile.DataDir 'launcher-server.out.log'
    $errLog = Join-Path $profile.DataDir 'launcher-server.err.log'
    $serverArgs = @('serve', '--host', $hostName, '--port', "$port")
    if ($Source -eq 'phone') {
        $serverArgs += @('--media-export-dir', (Join-Path $profile.DataDir 'api-media'))
    }
    Start-Process -FilePath $exe -ArgumentList $serverArgs -WindowStyle Hidden `
        -RedirectStandardOutput $outLog -RedirectStandardError $errLog | Out-Null
    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline -and -not (Test-QqflowPort)) {
        Start-Sleep -Milliseconds 250
    }
}

$env:QQFLOW_BASE_URL = $baseUrl
$env:QQFLOW_TOKEN_SERVICE = $profile.Marking
$env:QQFLOW_MARKING = $profile.Marking
& $exe mcp
exit $LASTEXITCODE
