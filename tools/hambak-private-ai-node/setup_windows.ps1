# HAMBAK Private AI Node - Windows CPU Setup (No GPU Required)
# Compatible with Windows PowerShell 5.1 and PowerShell 7+.
# Pure 7-bit ASCII encoding ensures Windows PowerShell 5.1 never misreads punctuation without a BOM.
# Uses official github.com non-API release feeds (releases.atom / releases HTML / expanded_assets)
# to avoid unauthenticated api.github.com HTTP 403 rate limits and empty meta-tags like v1.2.0.
# Detects CPU capabilities (SSE3/SSE4.1/SSE4.2/AVX/AVX2) without assuming AVX2 support.
# Verifies bin\llama-server.exe, required DLLs, and --version execution BEFORE asking for node_token.
# NEVER deletes existing models, NEVER overwrites existing config.json, and NEVER auto-downloads GGUF weights.

$ErrorActionPreference = "Stop"

# Verified official fallback release (dynamic CPU backends including ggml-cpu-sandybridge.dll & ggml-cpu-x64.dll)
$PinnedFallbackTag = "b13816"
$PinnedFallbackFile = "llama-b13816-bin-win-cpu-x64.zip"
$PinnedFallbackUrl = "https://github.com/ggml-org/llama.cpp/releases/download/b13816/llama-b13816-bin-win-cpu-x64.zip"
$PinnedFallbackSha256 = "1f49881d952e0450dd2718ac75ee618b0c7a2ce2e835a5c4ed27e36d2c9df727"
$OfficialReleasesUrl = "https://github.com/ggml-org/llama.cpp/releases"
$UserAgentHeader = @{ "User-Agent" = "HAMBAK-Private-AI-Node-Setup/2.0" }

function Write-Utf8NoBom {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content
    )
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function Enable-Tls12 {
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    } catch {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    }
}

function Find-RealPython {
    $commands = @(Get-Command python -All -ErrorAction SilentlyContinue)
    foreach ($cmd in $commands) {
        $src = [string]$cmd.Source
        if ([string]::IsNullOrWhiteSpace($src)) {
            continue
        }
        # Skip the Microsoft Store redirect stub in WindowsApps
        if ($src -match '\\Microsoft\\WindowsApps\\python(\d+(\.\d+)?)?\.exe$') {
            continue
        }
        return [pscustomobject]@{
            Exe     = $src
            Args    = @()
            Display = $src
        }
    }

    $pyLauncher = Get-Command py -ErrorAction SilentlyContinue
    if ($pyLauncher -and -not [string]::IsNullOrWhiteSpace([string]$pyLauncher.Source)) {
        return [pscustomobject]@{
            Exe     = [string]$pyLauncher.Source
            Args    = @("-3")
            Display = "$([string]$pyLauncher.Source) -3"
        }
    }

    return $null
}

function Invoke-NativeQuiet {
    param(
        [Parameter(Mandatory = $true)][string]$Exe,
        [string[]]$ArgList = @()
    )
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $out = & $Exe @ArgList 2>&1 | Out-String
        return [pscustomobject]@{
            ExitCode = $LASTEXITCODE
            Output   = $out.Trim()
        }
    } catch {
        return [pscustomobject]@{
            ExitCode = 1
            Output   = $_.Exception.Message
        }
    } finally {
        $ErrorActionPreference = $prevEap
    }
}

function Get-CpuInstructionFeatures {
    param(
        $PythonInfo
    )
    if ($null -eq $PythonInfo) {
        return @()
    }
    $pyArgs = @()
    $pyArgs += $PythonInfo.Args
    $pyArgs += "-c"
    # Windows PF_* constants: SSE3=13, SSE4_1=37, SSE4_2=38, AVX=39, AVX2=40, AVX512F=41
    $pyArgs += "import ctypes; k=ctypes.windll.kernel32; print(','.join([n for n,i in (('SSE3',13),('SSE4.1',37),('SSE4.2',38),('AVX',39),('AVX2',40),('AVX512F',41)) if k.IsProcessorFeaturePresent(i)]))"
    $res = Invoke-NativeQuiet -Exe $PythonInfo.Exe -ArgList $pyArgs
    if ($res.ExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($res.Output)) {
        return @($res.Output.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    }
    return @()
}

function Get-RecentBuildTags {
    $tags = New-Object System.Collections.Generic.List[string]
    $seen = @{}

    # Helper to append unique b<digits> tags in order
    function Add-UniqueTag {
        param([string]$Tag)
        if (-not [string]::IsNullOrWhiteSpace($Tag) -and ($Tag -match '^b\d+$') -and (-not $seen.ContainsKey($Tag))) {
            $seen[$Tag] = $true
            [void]$tags.Add($Tag)
        }
    }

    # Source 1: Official GitHub Releases Atom feed (NO api.github.com 60/hr rate limit)
    try {
        $atomResp = Invoke-WebRequest -Uri "https://github.com/ggml-org/llama.cpp/releases.atom" -Headers $UserAgentHeader -UseBasicParsing -TimeoutSec 25
        $atomContent = [string]$atomResp.Content
        $rxMatches = [regex]::Matches($atomContent, 'releases/tag/(b\d+)')
        foreach ($m in $rxMatches) {
            Add-UniqueTag -Tag $m.Groups[1].Value
            if ($tags.Count -ge 8) { break }
        }
        if ($tags.Count -gt 0) {
            Write-Host "Discovered $($tags.Count) recent llama.cpp build tag(s) via GitHub Atom feed (no API rate limit)." -ForegroundColor Cyan
        }
    } catch {
        Write-Host "[WARN] GitHub Atom feed unavailable: $($_.Exception.Message)" -ForegroundColor Yellow
    }

    # Source 2: Official GitHub Releases HTML page (NO api.github.com rate limit)
    if ($tags.Count -lt 3) {
        try {
            $htmlResp = Invoke-WebRequest -Uri "https://github.com/ggml-org/llama.cpp/releases" -Headers $UserAgentHeader -UseBasicParsing -TimeoutSec 25
            $htmlContent = [string]$htmlResp.Content
            $rxMatches = [regex]::Matches($htmlContent, '/ggml-org/llama\.cpp/releases/tag/(b\d+)')
            foreach ($m in $rxMatches) {
                Add-UniqueTag -Tag $m.Groups[1].Value
                if ($tags.Count -ge 8) { break }
            }
            if ($tags.Count -gt 0) {
                Write-Host "Discovered llama.cpp build tag(s) via GitHub releases page." -ForegroundColor Cyan
            }
        } catch {
            Write-Host "[WARN] GitHub releases HTML page unavailable: $($_.Exception.Message)" -ForegroundColor Yellow
        }
    }

    # Source 3: GitHub REST API list (only if non-API sources yielded nothing)
    if ($tags.Count -eq 0) {
        try {
            $apiHeaders = @{
                "User-Agent" = $UserAgentHeader["User-Agent"]
                "Accept"     = "application/vnd.github+json"
                "X-GitHub-Api-Version" = "2022-11-28"
            }
            $releases = Invoke-RestMethod -Uri "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=15" -Headers $apiHeaders -TimeoutSec 25
            foreach ($rel in @($releases)) {
                Add-UniqueTag -Tag ([string]$rel.tag_name)
                if ($tags.Count -ge 8) { break }
            }
        } catch {
            Write-Host "[WARN] GitHub API fallback returned error: $($_.Exception.Message)" -ForegroundColor Yellow
        }
    }

    # Always include the verified official pinned fallback build last
    Add-UniqueTag -Tag $PinnedFallbackTag
    return @($tags.ToArray())
}

function Get-AssetCandidatesForTag {
    param(
        [Parameter(Mandatory = $true)][string]$Tag,
        [string[]]$CpuFeatures = @()
    )
    $hasAvx2 = ($CpuFeatures -contains "AVX2")
    $hasAvx = ($CpuFeatures -contains "AVX")

    $urls = New-Object System.Collections.Generic.List[string]
    try {
        $expUrl = "https://github.com/ggml-org/llama.cpp/releases/expanded_assets/$Tag"
        $resp = Invoke-WebRequest -Uri $expUrl -Headers $UserAgentHeader -UseBasicParsing -TimeoutSec 25
        $html = [string]$resp.Content
        $rxMatches = [regex]::Matches($html, '/ggml-org/llama\.cpp/releases/download/[^"''\s<>]+\.zip')
        foreach ($m in $rxMatches) {
            $relPath = $m.Value
            $fname = [System.IO.Path]::GetFileName($relPath)
            # Only Windows x64 CPU zip archives; exclude GPU/NPU/ARM builds
            if (($fname -match 'win') -and ($fname -match 'x64') -and ($fname -notmatch '(cuda|cudart|vulkan|sycl|opencl|rocm|hip|arm64|metal|kompute|openvino)')) {
                # Never select an AVX2-only zip when AVX2 is absent
                if ((-not $hasAvx2) -and ($fname -match 'win-avx2-x64')) {
                    continue
                }
                [void]$urls.Add("https://github.com$relPath")
            }
        }
    } catch {
        # Ignore and fall through to deterministic direct filename pattern
    }

    # Order compatible assets carefully (win-cpu-x64 contains dynamic CPU backends including sandybridge & x64)
    $preferredPatterns = @()
    if ($hasAvx2) {
        $preferredPatterns = @('win-cpu-x64', 'win-avx2-x64', 'win-avx-x64', 'win-noavx-x64', 'openblas')
    } elseif ($hasAvx) {
        $preferredPatterns = @('win-cpu-x64', 'win-avx-x64', 'win-noavx-x64', 'openblas')
    } else {
        $preferredPatterns = @('win-cpu-x64', 'win-noavx-x64', 'openblas')
    }

    $ordered = New-Object System.Collections.Generic.List[object]
    $seenUrls = @{}
    foreach ($pat in $preferredPatterns) {
        foreach ($u in $urls) {
            if ((-not $seenUrls.ContainsKey($u)) -and ($u -match [regex]::Escape($pat))) {
                $seenUrls[$u] = $true
                [void]$ordered.Add([pscustomobject]@{
                    Tag  = $Tag
                    Name = [System.IO.Path]::GetFileName($u)
                    Url  = $u
                    ExpectedSha256 = $null
                })
            }
        }
    }

    # Direct official URL fallback if expanded_assets HTML format changed
    $directUrl = "https://github.com/ggml-org/llama.cpp/releases/download/$Tag/llama-$Tag-bin-win-cpu-x64.zip"
    if (-not $seenUrls.ContainsKey($directUrl)) {
        $expectedSha = $null
        if ($Tag -eq $PinnedFallbackTag) {
            $expectedSha = $PinnedFallbackSha256
        }
        [void]$ordered.Add([pscustomobject]@{
            Tag  = $Tag
            Name = "llama-$Tag-bin-win-cpu-x64.zip"
            Url  = $directUrl
            ExpectedSha256 = $expectedSha
        })
    }

    return @($ordered.ToArray())
}

function Test-ZipHeader {
    param([Parameter(Mandatory = $true)][string]$FilePath)
    if (-not (Test-Path -LiteralPath $FilePath)) {
        return $false
    }
    $fi = Get-Item -LiteralPath $FilePath
    # Official llama.cpp CPU zip is ~20-35 MB; reject tiny error pages/stubs under 1 MB
    if ($fi.Length -lt 1048576) {
        return $false
    }
    $fs = [System.IO.File]::OpenRead($FilePath)
    try {
        $buf = New-Object byte[] 4
        $read = $fs.Read($buf, 0, 4)
        return ($read -eq 4 -and $buf[0] -eq 0x50 -and $buf[1] -eq 0x4B -and $buf[2] -eq 0x03 -and $buf[3] -eq 0x04)
    } finally {
        $fs.Dispose()
    }
}

function Test-LlamaRuntime {
    param(
        [Parameter(Mandatory = $true)][string]$BinDir,
        [string[]]$CpuFeatures = @()
    )
    $exePath = Join-Path $BinDir "llama-server.exe"
    $result = [pscustomobject]@{
        Ok             = $false
        ExePath        = $exePath
        VersionText    = ""
        BackendSummary = ""
        Error          = ""
        ExitCode       = $null
        MissingDlls    = @()
        Hint           = ""
    }

    if (-not (Test-Path -LiteralPath $exePath)) {
        $result.Error = "bin\llama-server.exe does not exist."
        return $result
    }
    $exeItem = Get-Item -LiteralPath $exePath
    if ($exeItem.Length -le 0) {
        $result.Error = "bin\llama-server.exe is empty (0 bytes)."
        return $result
    }

    $dllFiles = @(Get-ChildItem -LiteralPath $BinDir -Filter "*.dll" -File -ErrorAction SilentlyContinue)
    if ($dllFiles.Count -eq 0) {
        $result.Error = "bin\ contains llama-server.exe but NO runtime DLL files."
        $result.Hint = "Extract ALL .exe and .dll files from the official llama.cpp Windows CPU zip into .\bin (do not copy only llama-server.exe)."
        return $result
    }

    # Verify core DLLs when dynamic llama.cpp layout is present
    $dllNames = @($dllFiles | ForEach-Object { $_.Name.ToLowerInvariant() })
    $missing = @()
    if ($dllNames -contains "llama-server-impl.dll") {
        foreach ($req in @("llama-server-impl.dll", "llama.dll", "ggml.dll", "ggml-base.dll")) {
            if ($dllNames -notcontains $req) {
                $missing += $req
            }
        }
    }
    $hasAvx2 = ($CpuFeatures -contains "AVX2")
    $splitCpuDlls = @($dllNames | Where-Object { $_ -like "ggml-cpu-*.dll" })
    if ($splitCpuDlls.Count -gt 0) {
        if (-not $hasAvx2) {
            $nonAvx2Ok = @($splitCpuDlls | Where-Object {
                $_ -in @("ggml-cpu-sandybridge.dll", "ggml-cpu-ivybridge.dll", "ggml-cpu-sse42.dll", "ggml-cpu-x64.dll")
            })
            if ($nonAvx2Ok.Count -eq 0) {
                $result.Error = "No non-AVX2 CPU backend DLL found in .\bin for this processor."
                $result.Hint = "Install llama-b13816-bin-win-cpu-x64.zip (includes ggml-cpu-sandybridge.dll and ggml-cpu-x64.dll)."
                return $result
            }
            $result.BackendSummary = "Compatible non-AVX2 backends: $($nonAvx2Ok -join ', ')"
        } else {
            $result.BackendSummary = "Detected $($splitCpuDlls.Count) dynamic CPU backend DLL(s)"
        }
    } else {
        $result.BackendSummary = "Legacy single-DLL CPU layout ($($dllFiles.Count) DLLs)"
    }
    if ($missing.Count -gt 0) {
        $result.MissingDlls = $missing
        $result.Error = "Missing required DLL(s) in .\bin: $($missing -join ', ')"
        return $result
    }

    # Actually start llama-server.exe --version with redirected streams and timeout
    $tmpOut = [System.IO.Path]::GetTempFileName()
    $tmpErr = [System.IO.Path]::GetTempFileName()
    $proc = $null
    try {
        $proc = Start-Process -FilePath $exePath -ArgumentList "--version" -WorkingDirectory $BinDir -NoNewWindow -PassThru -RedirectStandardOutput $tmpOut -RedirectStandardError $tmpErr
        $exited = $proc.WaitForExit(15000)
        if (-not $exited) {
            try { $proc.Kill() } catch {}
            $result.Error = "llama-server.exe --version timed out after 15 seconds."
            return $result
        }
        $proc.WaitForExit()
        $exitCode = [int]$proc.ExitCode
        $stdoutText = ([System.IO.File]::ReadAllText($tmpOut)).Trim()
        $stderrText = ([System.IO.File]::ReadAllText($tmpErr)).Trim()
        $combined = ($stdoutText + "`n" + $stderrText).Trim()
        $result.ExitCode = $exitCode
        $result.VersionText = $combined

        if ($exitCode -ne 0) {
            $hexCode = ("0x{0:X8}" -f ($exitCode -band 0xFFFFFFFF))
            $result.Error = "llama-server.exe --version failed with exit code $exitCode ($hexCode)."
            if ($exitCode -eq -1073741515) {
                $result.Hint = "Missing Windows C++ runtime DLL (e.g. vcruntime140.dll / msvcp140.dll). Install Microsoft Visual C++ 2015-2022 Redistributable (x64): https://aka.ms/vs/17/release/vc_redist.x64.exe"
            } elseif ($exitCode -eq -1073741795) {
                $result.Hint = "Illegal CPU instruction (0xC000001D). Your CPU does not support an instruction required by this binary. Use the official win-cpu-x64 release (b13816) with ggml-cpu-sandybridge.dll / ggml-cpu-x64.dll."
            }
            return $result
        }

        $result.Ok = $true
        return $result
    } catch {
        $result.Error = "Failed to launch bin\llama-server.exe: $($_.Exception.Message)"
        return $result
    } finally {
        if ($null -ne $proc) { $proc.Dispose() }
        if (Test-Path -LiteralPath $tmpOut) { try { Remove-Item -LiteralPath $tmpOut -Force -ErrorAction SilentlyContinue } catch {} }
        if (Test-Path -LiteralPath $tmpErr) { try { Remove-Item -LiteralPath $tmpErr -Force -ErrorAction SilentlyContinue } catch {} }
    }
}

function Install-LlamaCppOfficial {
    param(
        [Parameter(Mandatory = $true)][string]$BinDir,
        [string[]]$CpuFeatures = @()
    )
    Enable-Tls12
    $tags = Get-RecentBuildTags
    Write-Host "Candidate official build tags to try: $($tags -join ', ')" -ForegroundColor Cyan

    $triedCount = 0
    foreach ($tag in $tags) {
        if ($triedCount -ge 6) { break }
        $assets = Get-AssetCandidatesForTag -Tag $tag -CpuFeatures $CpuFeatures
        foreach ($asset in $assets) {
            if ($asset.Url -notmatch '^https://github\.com/ggml-org/llama\.cpp/releases/download/') {
                Write-Host "[WARN] Skipping unexpected download URL: $($asset.Url)" -ForegroundColor Yellow
                continue
            }
            $triedCount++
            $stamp = [Guid]::NewGuid().ToString("N")
            $tmpZip = Join-Path ([System.IO.Path]::GetTempPath()) "hambak-llamacpp-$stamp.zip"
            $tmpExtract = Join-Path ([System.IO.Path]::GetTempPath()) "hambak-llamacpp-$stamp"
            try {
                Write-Host "Trying official release $($asset.Tag): $($asset.Name)..." -ForegroundColor Cyan
                $prevProg = $ProgressPreference
                $ProgressPreference = "SilentlyContinue"
                try {
                    Invoke-WebRequest -Uri $asset.Url -OutFile $tmpZip -Headers $UserAgentHeader -UseBasicParsing -TimeoutSec 240 -MaximumRedirection 10
                } finally {
                    $ProgressPreference = $prevProg
                }

                if (-not (Test-ZipHeader -FilePath $tmpZip)) {
                    Write-Host "[WARN] Downloaded file for $($asset.Name) was not a valid ZIP archive. Trying next candidate..." -ForegroundColor Yellow
                    continue
                }

                if (-not [string]::IsNullOrWhiteSpace([string]$asset.ExpectedSha256)) {
                    $actualSha = (Get-FileHash -LiteralPath $tmpZip -Algorithm SHA256).Hash.ToLowerInvariant()
                    if ($actualSha -ne $asset.ExpectedSha256.ToLowerInvariant()) {
                        Write-Host "[WARN] SHA-256 mismatch for $($asset.Name) (got $actualSha). Rejecting archive." -ForegroundColor Yellow
                        continue
                    }
                    Write-Host "Verified SHA-256 for $($asset.Name): $actualSha" -ForegroundColor Green
                }

                Write-Host "Extracting $($asset.Name)..." -ForegroundColor Cyan
                New-Item -ItemType Directory -Force -Path $tmpExtract | Out-Null
                Expand-Archive -LiteralPath $tmpZip -DestinationPath $tmpExtract -Force

                $serverFile = Get-ChildItem -LiteralPath $tmpExtract -Recurse -Filter "llama-server.exe" -File | Select-Object -First 1
                if ($null -eq $serverFile) {
                    Write-Host "[WARN] Archive $($asset.Name) did not contain llama-server.exe. Trying next candidate..." -ForegroundColor Yellow
                    continue
                }

                $sourceDir = $serverFile.Directory.FullName
                $filesToCopy = @(Get-ChildItem -LiteralPath $sourceDir -File | Where-Object {
                    $_.Extension -in @(".exe", ".dll")
                })
                if ($filesToCopy.Count -eq 0) {
                    Write-Host "[WARN] No .exe/.dll files found alongside llama-server.exe." -ForegroundColor Yellow
                    continue
                }

                foreach ($f in $filesToCopy) {
                    Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $BinDir $f.Name) -Force
                }
                Write-Host "Extracted $($filesToCopy.Count) runtime file(s) from $($asset.Name) into: $BinDir" -ForegroundColor Green
                return $true
            } catch {
                Write-Host "[WARN] Download/extract failed for $($asset.Name): $($_.Exception.Message)" -ForegroundColor Yellow
            } finally {
                if (Test-Path -LiteralPath $tmpZip) {
                    try { Remove-Item -LiteralPath $tmpZip -Force -ErrorAction SilentlyContinue } catch {}
                }
                if (Test-Path -LiteralPath $tmpExtract) {
                    try { Remove-Item -LiteralPath $tmpExtract -Recurse -Force -ErrorAction SilentlyContinue } catch {}
                }
            }
        }
    }

    return $false
}

function Show-IncompleteSummary {
    param(
        [Parameter(Mandatory = $true)][string]$BinDir,
        [Parameter(Mandatory = $true)][string]$Reason,
        [string]$Hint = ""
    )
    Write-Host ""
    Write-Host "=== INSTALLATION INCOMPLETE ===" -ForegroundColor Red
    Write-Host "Reason: $Reason" -ForegroundColor Red
    if (-not [string]::IsNullOrWhiteSpace($Hint)) {
        Write-Host "Fix:    $Hint" -ForegroundColor Yellow
    }
    Write-Host ""
    Write-Host "Node token configuration was SKIPPED until llama-server.exe passes verification." -ForegroundColor Yellow
    Write-Host "Manual install option (compatible with non-AVX2 CPUs such as Intel Core i3-2348M):" -ForegroundColor Cyan
    Write-Host "  1. Download: $PinnedFallbackUrl"
    Write-Host "  2. Verify SHA-256: $PinnedFallbackSha256"
    Write-Host "  3. Extract ALL .exe and .dll files from the ZIP into: $BinDir"
    Write-Host "  4. Re-run start_hambak_node.bat (or setup_windows.ps1) to verify and configure your token."
}

try {
    # Resolve script folder safely (handles spaces such as C:\Users\HAMBAK TECH\Desktop\...)
    $BaseDir = $PSScriptRoot
    if ([string]::IsNullOrWhiteSpace($BaseDir)) {
        if ($MyInvocation.MyCommand -and $MyInvocation.MyCommand.Path) {
            $BaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
        } else {
            $BaseDir = (Get-Location).Path
        }
    }
    $BaseDir = $BaseDir.TrimEnd('\', '/')
    $BinDir = Join-Path $BaseDir "bin"
    $ModelsDir = Join-Path $BaseDir "models"

    New-Item -ItemType Directory -Force -Path $BinDir, $ModelsDir | Out-Null

    Write-Host ""
    Write-Host "=== HAMBAK Private AI Node - Windows CPU Diagnostics ===" -ForegroundColor Cyan
    Write-Host "Install Folder: $BaseDir"

    # OS and RAM diagnostics (Win32_OperatingSystem memory values are reported in KB)
    $totalRamGb = $null
    $freeRamGb = $null
    $totalRamMb = $null
    $freeRamMb = $null
    try {
        $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop
        if ($null -ne $os -and $os.TotalVisibleMemorySize) {
            $totalRamMb = [math]::Round([double]$os.TotalVisibleMemorySize / 1KB, 0)
            $freeRamMb = [math]::Round([double]$os.FreePhysicalMemory / 1KB, 0)
            $totalRamGb = [math]::Round([double]$os.TotalVisibleMemorySize / 1MB, 2)
            $freeRamGb = [math]::Round([double]$os.FreePhysicalMemory / 1MB, 2)
        }
    } catch {
        Write-Host "[WARN] Could not query OS memory via CIM: $($_.Exception.Message)" -ForegroundColor Yellow
    }

    # CPU diagnostics
    $cpuName = "Unknown CPU"
    $cpuThreads = [Environment]::ProcessorCount
    try {
        $cpu = Get-CimInstance -ClassName Win32_Processor -ErrorAction Stop | Select-Object -First 1
        if ($null -ne $cpu) {
            if (-not [string]::IsNullOrWhiteSpace([string]$cpu.Name)) {
                $cpuName = ([string]$cpu.Name).Trim()
            }
            if ($cpu.NumberOfLogicalProcessors) {
                $cpuThreads = [int]$cpu.NumberOfLogicalProcessors
            }
        }
    } catch {
        Write-Host "[WARN] Could not query CPU details via CIM: $($_.Exception.Message)" -ForegroundColor Yellow
    }

    Write-Host "CPU: $cpuName ($cpuThreads logical threads)"
    if ($null -ne $totalRamGb) {
        Write-Host "RAM: $freeRamGb GB free ($freeRamMb MB) / $totalRamGb GB total ($totalRamMb MB)"
    } else {
        Write-Host "RAM: Unable to detect"
    }

    # Disk free space on the drive hosting $BaseDir
    try {
        $rootPath = [System.IO.Path]::GetPathRoot($BaseDir)
        if (-not [string]::IsNullOrWhiteSpace($rootPath) -and $rootPath -match '^[A-Za-z]:\\') {
            $driveLetter = $rootPath.Substring(0, 1)
            $drive = Get-PSDrive -Name $driveLetter -ErrorAction Stop
            $freeDiskGb = [math]::Round([double]$drive.Free / 1GB, 2)
            Write-Host "Disk Free ($($driveLetter):): $freeDiskGb GB"
        }
    } catch {
        Write-Host "[WARN] Could not detect free disk space: $($_.Exception.Message)" -ForegroundColor Yellow
    }

    # Python detection (skips Microsoft Store stub)
    $pythonInfo = Find-RealPython
    $cpuFeatures = @()
    if ($null -ne $pythonInfo) {
        $pyArgs = @()
        $pyArgs += $pythonInfo.Args
        $pyArgs += "--version"
        $pyVer = Invoke-NativeQuiet -Exe $pythonInfo.Exe -ArgList $pyArgs
        Write-Host "Python: $($pythonInfo.Display) ($($pyVer.Output))"
        $cpuFeatures = @(Get-CpuInstructionFeatures -PythonInfo $pythonInfo)
    } else {
        Write-Host "Python: NOT FOUND (install Python 3.9+ from https://www.python.org/downloads/ and check 'Add python.exe to PATH')" -ForegroundColor Yellow
    }

    if ($cpuFeatures.Count -gt 0) {
        Write-Host "CPU Features: $($cpuFeatures -join ', ')"
        if ($cpuFeatures -contains "AVX2") {
            Write-Host "Build Target: Windows x64 CPU (AVX2 supported; dynamic backends)" -ForegroundColor Green
        } elseif ($cpuFeatures -contains "AVX") {
            Write-Host "AVX2: NOT supported - selecting AVX/Sandy Bridge compatible Windows CPU build (win-cpu-x64 with ggml-cpu-sandybridge.dll & ggml-cpu-x64.dll)." -ForegroundColor Yellow
        } else {
            Write-Host "AVX/AVX2: NOT supported - selecting baseline SSE4.2/x64 compatible Windows CPU build." -ForegroundColor Yellow
        }
    } else {
        Write-Host "CPU Features: Unknown (Python not available for detection) - selecting safe multi-backend win-cpu-x64 build (supports non-AVX2 CPUs)." -ForegroundColor Yellow
    }

    # Check VC++ x64 runtime presence hint
    $sys32 = [Environment]::GetFolderPath("System")
    $hasVcRuntime = (Test-Path -LiteralPath (Join-Path $sys32 "vcruntime140.dll"))
    if (-not $hasVcRuntime) {
        Write-Host "[WARN] vcruntime140.dll not found in System32. llama-server.exe may require VC++ 2015-2022 Redistributable (x64): https://aka.ms/vs/17/release/vc_redist.x64.exe" -ForegroundColor Yellow
    }

    # Step 1: Ensure llama-server.exe and compatible DLLs are installed and verified BEFORE token entry
    Write-Host ""
    Write-Host "=== Step 1: Verify llama.cpp Windows CPU Runtime ===" -ForegroundColor Cyan
    $runtimeCheck = Test-LlamaRuntime -BinDir $BinDir -CpuFeatures $cpuFeatures
    if (-not $runtimeCheck.Ok) {
        Write-Host "Runtime not ready: $($runtimeCheck.Error)" -ForegroundColor Yellow
        if (-not [string]::IsNullOrWhiteSpace($runtimeCheck.Hint)) {
            Write-Host "Note: $($runtimeCheck.Hint)" -ForegroundColor Yellow
        }
        Write-Host ""
        Write-Host "Choose how to install the official llama.cpp Windows CPU build:"
        Write-Host "  [D] Download & extract compatible official win-cpu-x64 build into .\bin (uses non-API GitHub feed + verified fallback)"
        Write-Host "  [O] Open official llama.cpp releases page in your browser"
        Write-Host "  [S] Cancel setup (do not configure token yet)"
        $choice = Read-Host "Enter D, O, or S"
        if ($choice -match '^[Dd]$') {
            $installed = Install-LlamaCppOfficial -BinDir $BinDir -CpuFeatures $cpuFeatures
            if (-not $installed) {
                $openAns = Read-Host "Open official llama.cpp releases page in your browser to download manually? [Y/N]"
                if ($openAns -match '^[Yy]$') {
                    Start-Process $OfficialReleasesUrl
                }
                Show-IncompleteSummary -BinDir $BinDir -Reason "Could not automatically download and extract a compatible llama.cpp Windows CPU build." -Hint "Use the manual direct download link below."
                exit 1
            }
            $runtimeCheck = Test-LlamaRuntime -BinDir $BinDir -CpuFeatures $cpuFeatures
            if (-not $runtimeCheck.Ok) {
                Show-IncompleteSummary -BinDir $BinDir -Reason $runtimeCheck.Error -Hint $runtimeCheck.Hint
                exit 1
            }
        } elseif ($choice -match '^[Oo]$') {
            Start-Process $OfficialReleasesUrl
            Show-IncompleteSummary -BinDir $BinDir -Reason "Manual download selected; .\bin has not been verified yet." -Hint "Extract ALL .exe and .dll files from the ZIP into .\bin, then re-run setup."
            exit 1
        } else {
            Show-IncompleteSummary -BinDir $BinDir -Reason "Runtime installation skipped; .\bin\llama-server.exe is not ready."
            exit 1
        }
    }

    Write-Host "[OK] Runtime verified: $($runtimeCheck.ExePath)" -ForegroundColor Green
    if (-not [string]::IsNullOrWhiteSpace($runtimeCheck.BackendSummary)) {
        Write-Host "[OK] $($runtimeCheck.BackendSummary)" -ForegroundColor Green
    }
    if (-not [string]::IsNullOrWhiteSpace($runtimeCheck.VersionText)) {
        $firstLines = ($runtimeCheck.VersionText -split "`r?`n" | Select-Object -First 3) -join " | "
        Write-Host "[OK] llama-server --version: $firstLines" -ForegroundColor Green
    }

    # Step 2: Create/preserve config.json and securely configure node_token (ONLY after runtime passed!)
    Write-Host ""
    Write-Host "=== Step 2: Configure HAMBAK Node ===" -ForegroundColor Cyan
    $cfgPath = Join-Path $BaseDir "config.json"
    $examplePath = Join-Path $BaseDir "config.example.json"
    if (-not (Test-Path -LiteralPath $cfgPath)) {
        if (Test-Path -LiteralPath $examplePath) {
            Copy-Item -LiteralPath $examplePath -Destination $cfgPath -Force
            Write-Host "Created config.json from config.example.json." -ForegroundColor Green
        } else {
            Write-Host "[WARN] config.example.json was not found in $BaseDir." -ForegroundColor Yellow
        }
    } else {
        Write-Host "Existing config.json found (preserved)." -ForegroundColor Green
    }

    if (Test-Path -LiteralPath $cfgPath) {
        $cfgRaw = [System.IO.File]::ReadAllText($cfgPath, [System.Text.Encoding]::UTF8)
        $cfgObj = $cfgRaw | ConvertFrom-Json
        $existingToken = [string]$cfgObj.node_token
        if ([string]::IsNullOrWhiteSpace($existingToken)) {
            Write-Host ""
            Write-Host "Your node_token in config.json is currently empty." -ForegroundColor Yellow
            Write-Host "Paste your one-time hbk_node_ token from Private AI Studio -> Runtime nodes."
            $secureTok = Read-Host "Node token (input is hidden; press Enter to configure later)" -AsSecureString
            if ($null -ne $secureTok -and $secureTok.Length -gt 0) {
                $bstr = [IntPtr]::Zero
                $plainTok = $null
                try {
                    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureTok)
                    $plainTok = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
                    if ($plainTok) {
                        $plainTok = $plainTok.Trim()
                    }
                    if ([string]::IsNullOrWhiteSpace($plainTok)) {
                        Write-Host "No token entered. You can add node_token to config.json later." -ForegroundColor Yellow
                    } elseif ($plainTok -notmatch '^hbk_node_[A-Za-z0-9_-]+$') {
                        Write-Host "[WARN] Token does not match the expected hbk_node_ format." -ForegroundColor Yellow
                        $saveAnyway = Read-Host "Save it to config.json anyway? [Y/N]"
                        if ($saveAnyway -match '^[Yy]$') {
                            $cfgObj | Add-Member -NotePropertyName "node_token" -NotePropertyValue $plainTok -Force
                            $jsonOut = ($cfgObj | ConvertTo-Json -Depth 5) + "`r`n"
                            Write-Utf8NoBom -Path $cfgPath -Content $jsonOut
                            Write-Host "Saved node_token to config.json (value hidden)." -ForegroundColor Green
                        } else {
                            Write-Host "Token was not saved. Edit config.json or re-run setup_windows.ps1 later." -ForegroundColor Yellow
                        }
                    } else {
                        $cfgObj | Add-Member -NotePropertyName "node_token" -NotePropertyValue $plainTok -Force
                        $jsonOut = ($cfgObj | ConvertTo-Json -Depth 5) + "`r`n"
                        Write-Utf8NoBom -Path $cfgPath -Content $jsonOut
                        Write-Host "Saved node_token to config.json (value hidden)." -ForegroundColor Green
                    }
                } finally {
                    $plainTok = $null
                    if ($bstr -ne [IntPtr]::Zero) {
                        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
                    }
                    $secureTok.Dispose()
                }
            } else {
                Write-Host "Skipped token entry. Paste your hbk_node_ token into config.json before starting the node." -ForegroundColor Yellow
            }
        } else {
            Write-Host "node_token is already configured in config.json (value hidden)." -ForegroundColor Green
        }
    }

    # Step 3: Report models currently present without modifying them
    $ggufFiles = @(Get-ChildItem -LiteralPath $ModelsDir -Filter "*.gguf" -File -ErrorAction SilentlyContinue)
    Write-Host ""
    Write-Host "Model checklist (copy GGUF files into $ModelsDir):" -ForegroundColor Cyan
    Write-Host "  1. FIRST smoke test (84 MB):  SmolLM2-135M-Instruct-Q2_K.gguf"
    Write-Host "  2. Coding / Studio (2.22 GB): qwen2.5-coder-3b-instruct-q5_0.gguf (keep context_size at 2048 on 8 GB RAM)"
    Write-Host "  3. DO NOT LOAD mmproj-DeepSeek-V4.1-Flash-1017-BF16.gguf standalone - it is a vision projector, NOT a text LLM."
    if ($ggufFiles.Count -gt 0) {
        Write-Host ""
        Write-Host "Found $($ggufFiles.Count) .gguf file(s) already in .\models:" -ForegroundColor Green
        foreach ($m in $ggufFiles) {
            $sizeMb = [math]::Round([double]$m.Length / 1MB, 1)
            Write-Host "  - $($m.Name) ($sizeMb MB)"
        }
    } else {
        Write-Host ""
        Write-Host "No .gguf files found in .\models yet." -ForegroundColor Yellow
    }

    Write-Host ""
    Write-Host "Setup complete and llama-server.exe passed verification. Double-click start_hambak_node.bat to run!" -ForegroundColor Green
    exit 0
} catch {
    Write-Host ""
    Write-Host "[ERROR] Setup failed: $($_.Exception.Message)" -ForegroundColor Red
    if ($_.InvocationInfo -and $_.InvocationInfo.ScriptLineNumber) {
        Write-Host "At line $($_.InvocationInfo.ScriptLineNumber): $($_.InvocationInfo.Line.Trim())" -ForegroundColor Red
    }
    exit 1
}
