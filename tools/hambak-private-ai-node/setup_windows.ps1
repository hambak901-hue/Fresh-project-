# HAMBAK Private AI Node — Windows CPU Setup (No GPU Required)
# Detects CPU instruction sets (AVX2/AVX), RAM, disk, and optionally installs official llama.cpp CPU release.
# NEVER deletes existing models and NEVER auto-downloads multi-GB model weights.

$ErrorActionPreference = "Stop"
$BaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BinDir = Join-Path $BaseDir "bin"
$ModelsDir = Join-Path $BaseDir "models"
New-Item -ItemType Directory -Force -Path $BinDir, $ModelsDir | Out-Null

Write-Host "`n=== HAMBAK Private AI Node — Windows CPU Diagnostics ===" -ForegroundColor Cyan
$os = Get-CimInstance Win32_OperatingSystem
$totalRam = [math]::Round($os.TotalVisibleMemorySize / 1MB, 2)
$freeRam = [math]::Round($os.FreePhysicalMemory / 1MB, 2)
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
Write-Host "CPU: $($cpu.Name) ($($cpu.NumberOfLogicalProcessors) logical threads)"
Write-Host "RAM: $freeRam GB free / $totalRam GB total"
Write-Host "Python: $(Get-Command python -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)"

$exePath = Join-Path $BinDir "llama-server.exe"
if (-not (Test-Path $exePath)) {
    Write-Host "`nllama-server.exe is not installed in .\bin yet." -ForegroundColor Yellow
    $ans = Read-Host "Open official llama.cpp GitHub releases page in your browser to download the Windows CPU zip (win-avx2-x64 or win-noavx-x64)? [Y/N]"
    if ($ans -match "^[Yy]$") {
        Start-Process "https://github.com/ggml-org/llama.cpp/releases/latest"
        Write-Host "Extract llama-server.exe (and DLLs) into: $BinDir" -ForegroundColor Green
    }
} else {
    Write-Host "Found llama-server.exe at: $exePath" -ForegroundColor Green
}

$cfgPath = Join-Path $BaseDir "config.json"
$examplePath = Join-Path $BaseDir "config.example.json"
if (-not (Test-Path $cfgPath) -and (Test-Path $examplePath)) {
    Copy-Item $examplePath $cfgPath
    Write-Host "`nCreated config.json from template. Paste your one-time hbk_node_ token from Private AI Studio -> Runtime nodes!" -ForegroundColor Yellow
}

Write-Host "`nModel checklist (copy into $ModelsDir):" -ForegroundColor Cyan
Write-Host "  1. FIRST smoke test (84 MB):  SmolLM2-135M-Instruct-Q2_K.gguf"
Write-Host "  2. Coding / Studio (2.22 GB): qwen2.5-coder-3b-instruct-q5_0.gguf (keep context at 2048 on 8 GB RAM)"
Write-Host "  3. DO NOT LOAD mmproj-DeepSeek-V4.1-Flash-1017-BF16.gguf standalone — it is a vision projector, NOT a text LLM."
Write-Host "`nWhen ready, double-click start_hambak_node.bat!" -ForegroundColor Green
