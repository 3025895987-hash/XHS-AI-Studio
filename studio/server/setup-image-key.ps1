param([switch]$MiniMax, [switch]$Seedream)
$ErrorActionPreference = 'Stop'
if ($MiniMax -and $Seedream) { Write-Host '每次只能配置一个平台。'; exit 1 }
$file = if ($Seedream) { '.env.seedream' } elseif ($MiniMax) { '.env.minimax' } else { '.env' }
$variable = if ($Seedream) { 'ARK_API_KEY' } elseif ($MiniMax) { 'MINIMAX_API_KEY' } else { 'OPENAI_API_KEY' }
$target = Join-Path (Split-Path -Parent $PSScriptRoot) $file
if ((Test-Path -LiteralPath $target) -or [Environment]::GetEnvironmentVariable($variable)) {
    Write-Host "已有 $file 文件或环境密钥，已保留原配置。"
    exit 2
}

Write-Host 'UNION Studio · 生图服务'
if ($Seedream) {
    Write-Host '请使用火山方舟 API Key，确认项目可调用 Doubao-Seedream-5.5。'
} elseif ($MiniMax) {
    Write-Host '请使用 MiniMax 国内版的按量付费 API Key。'
} else {
    Write-Host '品牌分析与配文需要支持图文输入的 OpenAI 模型。生成完整初稿还需要生图权限。'
}
Write-Host "密钥将以明文保存在本机 studio\$file，仅为当前 Windows 用户授予访问权限。"
$secret = Read-Host '粘贴密钥，按回车保存，直接回车取消' -AsSecureString
if (!$secret -or !$secret.Length) { Write-Host '已取消。'; exit 1 }
try {
    $key = [Net.NetworkCredential]::new('', $secret).Password.Trim()
    $oldArkKey = $key -match '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    if ($Seedream -and !$oldArkKey -and $key -notmatch '^ark-[a-zA-Z0-9._~+/=-]{16,}$') {
        Write-Host '请粘贴完整的火山方舟 API Key，支持 ark- 开头和旧版 UUID 密钥。没有保存任何内容。'
        exit 1
    }
    if ($MiniMax -and ($key -notmatch '^[a-zA-Z0-9._~+/=-]{20,}$' -or $key -like 'sk-proj-*' -or $key -like 'ark-*' -or $oldArkKey)) {
        Write-Host '请粘贴完整的 MiniMax 按量付费密钥。没有保存任何内容。'
        exit 1
    }
    if (!$Seedream -and !$MiniMax -and $key -cnotmatch '^sk-proj-[a-zA-Z0-9_-]{20,}$') {
        Write-Host '请使用以 sk-proj- 开头的项目密钥。没有保存任何内容。'
        exit 1
    }
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $security = [Security.AccessControl.FileSecurity]::new()
    $security.SetAccessRuleProtection($true, $false)
    $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'Allow'))
    $stream = [IO.FileStream]::new($target, [IO.FileMode]::CreateNew,
        [Security.AccessControl.FileSystemRights]::Write, [IO.FileShare]::None,
        4096, [IO.FileOptions]::None, $security)
    try {
        $bytes = [Text.Encoding]::ASCII.GetBytes("$variable=$key`r`n")
        $stream.Write($bytes, 0, $bytes.Length)
    } finally { $stream.Dispose() }
    Write-Host '已保存。请回到工作台点击「重新检测」，或重新打开相应窗口。'
    Write-Host '尚未联网验证密钥。调用 API 时，所选平台可能按量计费。'
} catch {
    Write-Host '未能写入本机配置，请检查文件权限和现有配置。'
    exit 1
} finally {
    if ($bytes) { [Array]::Clear($bytes, 0, $bytes.Length) }
    $key = $null
    $secret.Dispose()
}
