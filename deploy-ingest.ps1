# Otto — ingest 배포 (Supabase Edge Function)
#
# 고친 supabase\functions\ingest\index.ts 를 올립니다. 눌러 쓰는 길은 deploy-ingest.bat.
#
# 스스로 로그를 남깁니다 — 부모의 출력 리디렉션에 기대지 않습니다. 실패하면 빈 파일만
# 남아 원인을 못 찾습니다. 경로는 이 스크립트 자리에서 계산하고 첫 줄에 찍습니다.
#
# --no-verify-jwt 를 붙이지 않습니다. 이 함수는 x-otto-secret 헤더로 가리고, 부르는 쪽은
# Authorization 을 안 보냅니다. 그대로 배포해도 그 상태가 유지되는 것을 2026-09-02 에
# 확인했습니다.

$ErrorActionPreference = "Continue"

$root       = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRef = "eszatvknlmwedndzkrjs"
$log        = Join-Path $root "deploy-ingest.log"

function Say($text) {
    $line = "{0}  {1}" -f (Get-Date -Format "HH:mm:ss"), $text
    Write-Host $line
    Add-Content -Path $log -Value $line -Encoding UTF8
}

Set-Content -Path $log -Value ("=== ingest 배포 · {0} ===" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss")) -Encoding UTF8
Say ("저장소: " + $root)
Say ("프로젝트: " + $projectRef)

$fn = Join-Path $root "supabase\functions\ingest\index.ts"
if (-not (Test-Path $fn)) {
    Say "멈춤 — 올릴 파일이 없습니다: $fn"
    Say "이 스크립트가 저장소 뿌리에 있는지 확인해 주세요."
    exit 1
}
Say ("올릴 파일: {0} ({1:N0} 바이트)" -f $fn, (Get-Item $fn).Length)

$cli = Get-Command supabase -ErrorAction SilentlyContinue
if ($null -eq $cli) {
    Say "멈춤 — supabase CLI 를 찾지 못했습니다."
    Say "Scoop 으로 깔려 있습니다. 새 PowerShell 창에서 'supabase --version' 이 되는지 보세요."
    exit 1
}
Say ("CLI: " + $cli.Source)

Say "배포를 시작합니다 (supabase functions deploy ingest)"
$out = & supabase functions deploy ingest --project-ref $projectRef 2>&1
$code = $LASTEXITCODE
foreach ($line in $out) { Say ("  | " + $line) }

if ($code -eq 0) {
    Say "끝 — 배포 성공."
} else {
    Say "끝 — 배포 실패 (종료코드 $code). 위의 | 줄이 이유입니다."
    Say "로그인이 풀렸으면 'supabase login' 을 한 번 하고 다시 눌러 주세요."
}

Say "이 로그: $log"
exit $code
