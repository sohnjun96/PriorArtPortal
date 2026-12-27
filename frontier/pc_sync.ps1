#Requires -Version 5.1
# Windows PowerShell 5.1 reads this file as UTF-8 with BOM. No modules to install.
[CmdletBinding()]
param(
    [switch] $Once,
    [ValidateRange(0,5)] [int] $Limit = 5,
    [ValidateRange(10,86400)] [int] $IntervalSeconds = 60,
    [switch] $NoPdf,
    [switch] $CheckReports
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = [Text.UTF8Encoding]::new($false, $true)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$work = [IO.Path]::Combine($PSScriptRoot, 'work')
$outbox = [IO.Path]::Combine($work, 'outbox')
$queueFile = [IO.Path]::Combine($work, 'queue.json')
$logs = [IO.Path]::Combine($PSScriptRoot, 'logs')
$archive = [IO.Path]::Combine($work, '완료된 건')
$pdfRetry = @{}
$logFailure = $false

function Stop-PortalSync([string]$Message, [int]$Status = 0) {
    $failure = [InvalidOperationException]::new($Message)
    $failure.Data['safe'] = $Message
    $failure.Data['http'] = $Status
    throw $failure
}

function Assert-Portal($Condition, [string]$Message) {
    if (-not $Condition) { Stop-PortalSync $Message }
}

function Get-SafeError($Problem) {
    # Never log an HTTP payload, user data, command line or exception message.
    if ($Problem.Exception.Data['safe']) { return $Problem.Exception.Data['safe'] }
    $category = $Problem.Exception.GetBaseException().GetType().Name
    return "파일 또는 응답을 처리하지 못했습니다. ($category, 줄 $($Problem.InvocationInfo.ScriptLineNumber))"
}

function Assert-LocalPath([string]$Path) {
    # Paths are built from validated single components. Check each existing ancestor too.
    $current = [IO.Path]::GetFullPath($Path)
    $base = [IO.Path]::GetFullPath($PSScriptRoot)
    $prefix = $base.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    Assert-Portal ($current.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) '프로그램 폴더 밖의 경로입니다.'
    while ($current -ne $base) {
        if ([IO.File]::Exists($current) -or [IO.Directory]::Exists($current)) {
            Assert-Portal (-not ([IO.File]::GetAttributes($current) -band [IO.FileAttributes]::ReparsePoint)) '연결된 파일이나 폴더는 사용할 수 없습니다.'
        }
        $current = [IO.Path]::GetDirectoryName($current)
    }
}

function New-SyncDirectory([string]$Path) {
    Assert-LocalPath $Path
    [void][IO.Directory]::CreateDirectory($Path)
}

function Write-SyncLog([string]$Event, [string]$Message, [string]$Level = 'INFO') {
    $now = [DateTimeOffset]::Now
    $line = '{0:yyyy-MM-dd HH:mm:ss zzz} [{1}] [{2}] {3}' -f $now,$Level,$Event,$Message
    $line = $line -replace '[\r\n\t]', ' ' -replace '(?i)(?:root_)?pk_[0-9a-f]{64}', '[키 숨김]'
    [Console]::WriteLine($line)
    try {
        $path = [IO.Path]::Combine($logs, ('sync-{0:yyyy-MM-dd}.log' -f $now))
        New-SyncDirectory $logs
        Assert-LocalPath $path
        [IO.File]::AppendAllText($path, $line + [Environment]::NewLine, [Text.UTF8Encoding]::new($true))
        $script:logFailure = $false
    } catch {
        if (-not $script:logFailure) { [Console]::Error.WriteLine('로그를 저장할 수 없습니다. logs 폴더 권한과 디스크 공간을 확인하세요.') }
        $script:logFailure = $true
    }
}

function Get-CaseTag($Row) {
    # Enough to identify a case locally without recording the complete application number.
    $number = ([string]$Row.applicationNumber).Replace('-', '')
    if ($number -cmatch '^[0-9]{13}$' -and $Row.assignmentId -cmatch '^[a-f0-9]{32}$') {
        return '출원 끝자리 ' + $number.Substring(9) + ' / 배정 ' + $Row.assignmentId.Substring(0,8)
    }
    return '의뢰 정보 확인 필요'
}

function Get-Digest([byte[]]$Bytes) {
    $hasher = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($hasher.ComputeHash($Bytes)).Replace('-', '').ToLowerInvariant() }
    finally { $hasher.Dispose() }
}

function ConvertTo-SyncJson($Value, [int]$Depth = 0) {
    # Match the previous client's compact, ordinal-sorted UTF-8 serialization. Existing
    # PC identifiers and lost-response delivery tokens must survive an upgrade.
    Assert-Portal ($Depth -le 32) 'JSON 중첩이 너무 깊습니다.'
    if ($null -eq $Value) { return 'null' }
    if ($Value -is [string]) {
        $s = $Value.Replace('\','\\').Replace('"','\"').Replace("`n",'\n').Replace("`r",'\r').Replace("`t",'\t').Replace("`b",'\b').Replace("`f",'\f')
        if ($s -match '[\x00-\x1f]') {
            $s = [regex]::Replace($s, '[\x00-\x1f]', {param($m) '\u{0:x4}' -f [int][char]$m.Value})
        }
        return '"' + $s + '"'
    }
    if ($Value -is [bool]) { if ($Value) { return 'true' } else { return 'false' } }
    if ($Value -is [int] -or $Value -is [long]) { return $Value.ToString([Globalization.CultureInfo]::InvariantCulture) }
    $parts = [Collections.Generic.List[string]]::new()
    if ($Value -is [Collections.IDictionary]) {
        [string[]]$names = @($Value.psbase.Keys)
        [Array]::Sort($names, [StringComparer]::Ordinal)
        foreach ($name in $names) {
            $parts.Add((ConvertTo-SyncJson $name) + ':' + (ConvertTo-SyncJson $Value[$name] ($Depth + 1)))
        }
        return '{' + ($parts -join ',') + '}'
    }
    Assert-Portal ($Value -is [Collections.IList]) '지원하지 않는 JSON 값입니다.'
    foreach ($element in $Value) { $parts.Add((ConvertTo-SyncJson $element ($Depth + 1))) }
    return '[' + ($parts -join ',') + ']'
}

function Read-SyncObject([string]$Text) {
    try {
        if ($script:serializer) {
            $obj = $script:serializer.DeserializeObject($Text)
        } else {
            $obj = ConvertFrom-Json -InputObject $Text -AsHashtable -NoEnumerate @jsonOptions
        }
    } catch { Stop-PortalSync 'JSON 문법 또는 파일 인코딩(UTF-8)을 확인하세요.' }
    Assert-Portal ($obj -is [Collections.IDictionary]) 'JSON 객체 하나가 필요합니다.'
    return $obj
}

function Read-SyncJson([string]$Path) {
    Assert-LocalPath $Path
    Assert-Portal ([IO.FileInfo]::new($Path).Length -le 3000000) 'JSON 파일이 너무 큽니다.'
    return Read-SyncObject ([IO.File]::ReadAllText($Path, $utf8))
}

function Write-SyncBytes([string]$Path, [byte[]]$Bytes) {
    Assert-LocalPath $Path
    $temp = [IO.Path]::Combine([IO.Path]::GetDirectoryName($Path), [IO.Path]::GetRandomFileName())
    $stream = [IO.File]::Open($temp, 'CreateNew', 'Write', 'None')
    try {
        try { $stream.Write($Bytes, 0, $Bytes.Length) } finally { $stream.Dispose() }
        if ([IO.File]::Exists($Path)) {
            [IO.File]::Replace($temp, $Path, [Management.Automation.Language.NullString]::Value)
        } else {
            [IO.File]::Move($temp, $Path)
        }
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}

function Write-SyncJson([string]$Path, $Value) {
    Write-SyncBytes $Path ($utf8.GetBytes((ConvertTo-SyncJson $Value)))
}

function Get-HttpHint([int]$Status, [byte[]]$Bytes) {
    switch ($Status) {
        400 { return '요청 또는 결과 형식을 확인하세요.' }
        401 { return 'API 키와 심사국 설정을 확인하세요.' }
        403 {
            $detail = [Text.Encoding]::UTF8.GetString($Bytes,0,[Math]::Min($Bytes.Length,8192))
            if ($detail -match '"code"\s*:\s*"FORBIDDEN"') { return '키를 발급한 심사국과 담당 권한을 확인하세요.' }
            if ($detail -match '1010|cloudflare') { return 'Cloudflare 차단 여부를 포털 관리자에게 확인하세요.' }
            return '네트워크 접근 정책과 포털 권한을 확인하세요.'
        }
        409 { return '배정과 납품 상태를 확인하세요.' }
        413 { return '파일 크기를 확인하세요.' }
        429 { return '요청이 많아 다음에 다시 시도합니다.' }
        default { return '포털 요청에 실패했습니다.' }
    }
}

function Invoke-PortalApi([string]$Path, $Body = $null, [string]$Replay = '', [switch]$Pdf) {
    $uri = $baseUrl + $Path + $scopeQuery
    $maxBytes = if ($Pdf) { 33554432 } elseif ($Path -eq '/assignments/sync') { 16000000 } else { 3000000 }
    $attempts = if ($Replay) { 3 } else { 1 }
    $method = if ($Pdf) { [Net.Http.HttpMethod]::Get } else { [Net.Http.HttpMethod]::Post }
    if (-not $Pdf) { $raw = $utf8.GetBytes((ConvertTo-SyncJson $Body)) }
    for ($i=1; $i -le $attempts; $i++) {
        $request = [Net.Http.HttpRequestMessage]::new($method, $uri)
        $response = $null
        try {
            $accept = if ($Pdf) { 'application/pdf' } else { 'application/json' }
            $request.Headers.Add('Accept', $accept)
            if (-not $Pdf) {
                $token = if ($Replay) { $Replay } else { [Guid]::NewGuid().ToString() }
                $request.Headers.Add('Idempotency-Key', $token)
                $request.Content = [Net.Http.ByteArrayContent]::new($raw)
                $request.Content.Headers.ContentType = [Net.Http.Headers.MediaTypeHeaderValue]::new('application/json')
            }
            $response = $http.SendAsync($request).GetAwaiter().GetResult()
            $bytes = $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
            $code = [int]$response.StatusCode
            if (-not $response.IsSuccessStatusCode) {
                Stop-PortalSync ("HTTP $code " + (Get-HttpHint $code $bytes)) $code
            }
            Assert-Portal ($bytes.Length -le $maxBytes) '응답 크기를 확인하세요.'
            if ($Pdf) {
                $size = $response.Content.Headers.ContentLength
                Assert-Portal (($null -eq $size -or $size -eq $bytes.Length) -and $bytes.Length -ge 5 -and
                    [Text.Encoding]::ASCII.GetString($bytes,0,5) -ceq '%PDF-') '공개공보 PDF를 확인할 수 없습니다.'
                return ,$bytes
            }
            return Read-SyncObject ($utf8.GetString($bytes))
        } catch {
            $code = [int]$_.Exception.Data['http']
            if ($code -and $code -notin 429,500,502,503,504) { throw }
            if ($i -eq $attempts) {
                if ($_.Exception.Data['safe']) { throw }
                Stop-PortalSync '포털 연결 또는 응답을 확인하세요. 접수되지 않은 결과는 다음에 다시 시도합니다.'
            }
            $reason = if ($code) { "HTTP $code" } else { '응답 확인 실패' }
            Write-SyncLog '재시도' "$reason / 같은 전송 번호로 납품을 재시도합니다. ($i/$attempts)" 'WARN'
            Start-Sleep -Seconds $i
        } finally {
            if ($response) { $response.Dispose() }
            $request.Dispose()
        }
    }
}

function Assert-AssignmentId($Id) {
    Assert-Portal ($Id -is [string] -and $Id -cmatch '\A[a-f0-9]{32}\z') '의뢰 배정 ID를 확인하세요.'
}

function Assert-JobId($Id) {
    Assert-Portal ($Id -is [string] -and $Id -cmatch '\A[a-f0-9-]{36}\z') '모델 작업 ID를 확인하세요.'
}

function Get-ResultName($Name) {
    Assert-Portal ($Name -is [string] -and $Name -cmatch '\A[\p{L}\p{N}][\p{L}\p{N}_. -]{0,39}\z') '모델 이름을 확인하세요.'
    $stem = $Name.ToLowerInvariant()
    if ($stem -eq 'input' -or $stem.EndsWith('.receipt') -or $stem -match '^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)') {
        $stem = '_' + $stem
    }
    return $stem + '.json'
}

function Get-CaseDirectory($Row) {
    $aid = $Row.assignmentId
    Assert-AssignmentId $aid
    $number = [string]$Row.applicationNumber
    Assert-Portal ($number -cmatch '\A([0-9]{2})-?([0-9]{4})-?([0-9]{7})\z') '출원번호를 확인하세요.'
    $number = $Matches[1] + '-' + $Matches[2] + '-' + $Matches[3]
    $primary = [IO.Path]::Combine($work, $number)
    $other = [IO.Path]::Combine($work, 'repeat', $aid, $number)
    Assert-LocalPath $primary
    Assert-LocalPath $other
    if ($Row.inputFile) {
        if ($Row.inputFile -ceq "$number/input.json") { return $primary }
        Assert-Portal ($Row.inputFile -ceq "repeat/$aid/$number/input.json") '입력 파일의 상대 경로를 확인하세요.'
        return $other
    }
    if ([IO.Directory]::Exists($other)) { return $other }
    if ([IO.Directory]::Exists($primary)) {
        try {
            $previous = Read-SyncJson ([IO.Path]::Combine($primary, 'input.json'))
            if ($previous.assignmentId -ceq $aid) { return $primary }
        } catch { } # An unknown or incomplete folder must not be reused.
        return $other
    }
    return $primary
}

function Get-ModelPaths($Row, $Model, [string]$Folder) {
    Assert-AssignmentId $Row.assignmentId
    Assert-JobId $Model.jobId
    $filename = Get-ResultName $Model.name
    $ready = [IO.Path]::Combine($Folder,$filename)
    $stem = $Row.assignmentId + '_' + $Model.jobId
    $paths = @{
        ready = $ready
        receipt = [IO.Path]::ChangeExtension($ready,'receipt.json')
        draft = [IO.Path]::ChangeExtension($ready,'tmp')
        pending = [IO.Path]::Combine($outbox,$stem + '.json')
    }
    foreach ($path in $paths.Values) { Assert-LocalPath $path }
    return $paths
}

function Test-ModelComplete($Paths) {
    return [IO.File]::Exists($Paths.ready) -or [IO.File]::Exists($Paths.receipt) -or [IO.File]::Exists($Paths.pending)
}

function Assert-TextField($Value, [int]$Length, [switch]$Required) {
    if ($null -eq $Value -and !$Required) { return }
    Assert-Portal ($Value -is [string] -and $Value.Length -le $Length -and !$Value.Contains([char]0) -and
        (!$Required -or $Value.Trim())) "결과 항목의 형식과 길이(최대 $Length 자)를 확인하세요."
}

function Assert-PublicationDate([string]$Stamp, [bool]$Partial) {
    if (!$Stamp) { return }
    if ($Partial -and $Stamp.Length -eq 4) { $Stamp += '-01' }
    if ($Partial -and $Stamp.Length -eq 7) { $Stamp += '-01' }
    $date = [datetime]::MinValue
    Assert-Portal ([datetime]::TryParseExact($Stamp,'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::None,[ref]$date)) '문헌의 날짜를 확인하세요.'
}

function Assert-ResultBody($Body) {
    Assert-Portal ($Body -is [Collections.IDictionary] -and $Body.documents -is [array]) 'documents 배열이 필요합니다.'
    foreach ($name in $Body.psbase.Keys) {
        Assert-Portal ($name -cin 'documents','overallReportMd') '결과 JSON의 최상위 항목을 확인하세요.'
    }
    $content = ConvertTo-SyncJson $Body
    Assert-Portal ($utf8.GetByteCount($content) -le 1750000) '결과가 1,750,000바이트를 초과합니다.'
    Assert-Portal ($content -notmatch 'pk_[a-f0-9]{64}') '결과 파일에서 API 키를 제거하세요.'
    Assert-TextField $Body.overallReportMd 120000
}

function Assert-ResearchResult($Body, $Source) {
    Assert-ResultBody $Body
    Assert-Portal ($Body.documents.Length -le $Source.maxDocuments) '허용 문헌 수를 초과했습니다.'
    if ($CheckReports) {
        Assert-TextField $Body.overallReportMd 120000 -Required
        Assert-Portal ($Body.documents.Length -le 5) '표준 검색 문헌은 5건 이내입니다.'
    }
    $bib = @('authors','publication','publicationPlace','publisher','volume','issue','pages','acquiredDate','dateNote')
    $fields = @('kind','number','title','publicationDate','url','relatedClaims','reportMarkdown') + $bib
    $seen = @{}
    $claims = @($Source.claims | ForEach-Object { $_.number })
    foreach ($doc in $Body.documents) {
        Assert-Portal ($doc -is [Collections.IDictionary] -and $doc.kind -cin 'patent','non-patent') '문헌 종류를 확인하세요.'
        foreach ($name in $doc.psbase.Keys) {
            Assert-Portal ($name -cin $fields) '알 수 없는 문헌 항목이 있습니다.'
        }
        $patent = $doc.kind -ceq 'patent'
        Assert-TextField $doc.title 600 -Required:(!$patent -or $CheckReports)
        Assert-TextField $doc.reportMarkdown 30000
        Assert-TextField $doc.url 2048 -Required:$CheckReports
        if ($doc.url) {
            $link = $doc.url -as [Uri]
            Assert-Portal ($link -and $link.IsAbsoluteUri -and $link.Scheme -in 'https','http' -and
                !$link.UserInfo -and $doc.url -notmatch '[\s\x00-\x1f\x7f-\x9f]') '문헌 원문 주소를 확인하세요.'
        }
        Assert-TextField $doc.publicationDate 10
        Assert-PublicationDate $doc.publicationDate (!$patent)
        foreach ($key in $bib) {
            Assert-TextField $doc[$key] 2000
            Assert-Portal (!$patent -or !$doc[$key]) '특허에 비특허 서지정보가 있습니다.'
        }
        if ($patent) {
            Assert-TextField $doc.number 60 -Required
            $identity = $doc.number.ToUpperInvariant() -replace '[-\s,./]',''
            Assert-Portal ($identity -cmatch '^[A-Z]{2}(?=.*[0-9])[A-Z0-9]{5,35}$') '특허 문헌번호를 확인하세요.'
        } else {
            Assert-Portal (!$doc.number) '비특허에 특허 문헌번호가 있습니다.'
            Assert-PublicationDate $doc.acquiredDate $true
            $identity = (($doc.title + $doc.publicationDate + ($doc[$bib] -join '')).Normalize([Text.NormalizationForm]::FormKC)) -replace '\s',''
        }
        Assert-Portal (!$seen.ContainsKey($identity)) '중복 문헌이 있습니다.'
        $seen[$identity] = $true
        if ($null -ne $doc.relatedClaims) {
            Assert-Portal ($doc.relatedClaims -is [array]) '관련 청구항은 번호 배열로 작성하세요.'
            $related = @{}
            foreach ($n in $doc.relatedClaims) {
                Assert-Portal (($n -is [int] -or $n -is [long]) -and $n -in $claims -and !$related.ContainsKey($n)) '관련 청구항 번호를 확인하세요.'
                $related[$n] = $true
            }
        }
        if ($CheckReports) {
            Assert-TextField $doc.reportMarkdown 1000 -Required
            Assert-Portal ($doc.relatedClaims.Length -gt 0) '관련 청구항을 기재하세요.'
            $date = $doc.publicationDate
            if ($patent) {
                Assert-Portal ($doc.number -cmatch '^[A-Z]{2}[A-Z0-9]*[0-9][A-Z][0-9]?$') '공보종류 기호를 확인하세요.'
            } elseif (!$date) {
                $date = $doc.acquiredDate
                Assert-TextField $doc.dateNote 2000 -Required
            }
            Assert-Portal ($date -and [string]::CompareOrdinal($date,$Source.searchReferenceDate.Substring(0,$date.Length)) -lt 0) '검색 기준일 이전 공개 근거가 필요합니다.'
        }
    }
}

function Save-PendingResults($Row) {
    $folder = Get-CaseDirectory $Row
    $sourceFile = [IO.Path]::Combine($folder, 'input.json')
    foreach ($model in $Row.models) {
        if (!$model.assigned -or $model.state -cne 'in_progress') { continue }
        $tag = Get-CaseTag $Row
        try {
            $paths = Get-ModelPaths $Row $model $folder
            $tag += " / $($model.name)"
            if (![IO.File]::Exists($paths.ready) -or [IO.File]::Exists($paths.pending) -or [IO.File]::Exists($paths.receipt)) { continue }
            Assert-LocalPath $sourceFile
            $raw = [IO.File]::ReadAllBytes($sourceFile)
            Assert-Portal ((Get-Digest $raw) -ceq $Row.inputDigest) '의뢰 원본이 변경되어 다시 받습니다.'
            $source = Read-SyncObject ($utf8.GetString($raw))
            Assert-Portal ($source.assignmentId -ceq $Row.assignmentId -and $source.requestId -ceq $Row.requestId -and
                $model.resultFile -ceq (Get-ResultName $model.name)) '배정 또는 결과 파일 이름을 확인하세요.'
            $assigned = @($source.models | Where-Object { $_.jobId -ceq $model.jobId -and $_.name -ceq $model.name -and
                $_.assigned -and $_.state -ceq 'in_progress' -and $_.resultFile -ceq $model.resultFile })
            Assert-Portal ($assigned.Length -eq 1) '현재 배정된 작업이 아닙니다.'
            $body = Read-SyncJson $paths.ready
            Assert-ResearchResult $body $source
            # Persist the exact result before the first request. A later edit cannot change a retry.
            Write-SyncJson $paths.pending @{body=$body; applicationNumber=$Row.applicationNumber; inputFile=$Row.inputFile; model=$model.name}
            Write-SyncLog '전송 대기' $tag
        } catch {
            $counts.errors++
            Write-SyncLog '결과 확인' "$tag / $(Get-SafeError $_)" 'ERROR'
        }
    }
}

function Send-PendingResult([string]$Path) {
    $name = [IO.Path]::GetFileName($Path)
    Assert-Portal ($name -cmatch '^([a-f0-9]{32})_([a-f0-9-]{36})\.json$') '전송 대기 파일 이름을 확인하세요.'
    $aid = $Matches[1]
    $job = $Matches[2]
    $pending = Read-SyncJson $Path
    $tag = '배정 ' + $aid.Substring(0,8)
    if ($null -ne $pending.documents) {
        # Early clients kept the unwrapped result under an assignment ID.
        $body = $pending
        $receipt = [IO.Path]::Combine($work,$aid,"$job.receipt.json")
    } else {
        $body = $pending.body
        $pending['assignmentId'] = $aid
        $folder = Get-CaseDirectory $pending
        $filename = Get-ResultName $pending.model
        $receipt = [IO.Path]::ChangeExtension([IO.Path]::Combine($folder,$filename),'receipt.json')
        $tag = "$(Get-CaseTag $pending) / $($pending.model)"
    }
    Assert-LocalPath $receipt
    if ([IO.File]::Exists($receipt)) {
        $saved = Read-SyncJson $receipt
    } else {
        Assert-ResultBody $body
        $token = Get-Digest ($utf8.GetBytes((ConvertTo-SyncJson @($aid,$job,$body))))
        try {
            $saved = Invoke-PortalApi "/assignments/$aid/jobs/$job/deliveries" $body $token
        } catch {
            if ($_.Exception.Data['http'] -in 400,404,409,413,422) {
                # Explicit rejection: keep the editable result in its case folder.
                [IO.File]::Delete($Path)
            }
            throw
        }
        Assert-Portal ($saved.assignmentId -ceq $aid -and $saved.jobId -ceq $job -and $saved.deliveryId) '납품 접수증을 확인하세요.'
        Write-SyncJson $receipt $saved
        $counts.uploaded++
        Write-SyncLog '납품 완료' "$tag / 문헌 $($body.documents.Length)건"
    }
    Assert-Portal ($saved.assignmentId -ceq $aid -and $saved.jobId -ceq $job -and $saved.deliveryId) '기존 접수증이 배정과 일치하지 않습니다.'
    [IO.File]::Delete($Path)
}

function Receive-Publication($Row, [string]$Folder) {
    $aid = $Row.assignmentId
    $path = [IO.Path]::Combine($Folder,'publication.pdf')
    $Row['publicationFile'] = $null
    if (!$Row.publicationUrl) { return }
    $apiPath = "/assignments/$aid/publication"
    # Only use the portal origin from settings. Never send credentials to a supplied PDF URL.
    $Row['publicationUrl'] = $baseUrl + $apiPath + $scopeQuery
    try {
        Assert-LocalPath $path
        if ([IO.File]::Exists($path)) {
            $stream = [IO.File]::OpenRead($path)
            try {
                $header = [byte[]]::new(5)
                if ($stream.Read($header,0,5) -eq 5 -and [Text.Encoding]::ASCII.GetString($header) -ceq '%PDF-') {
                    $Row['publicationFile'] = 'publication.pdf'
                    $pdfRetry.Remove($aid)
                    return
                }
            } finally { $stream.Dispose() }
        }
        $retry = $pdfRetry[$aid]
        if ($NoPdf -or ($retry -and $retry.next -gt [datetime]::UtcNow)) { return }
        $bytes = Invoke-PortalApi $apiPath -Pdf
        Write-SyncBytes $path $bytes
        $Row['publicationFile'] = 'publication.pdf'
        $pdfRetry.Remove($aid)
        $counts.pdfs++
        Write-SyncLog '공개공보 저장' "$(Get-CaseTag $Row) / $($bytes.Length)바이트"
    } catch {
        if ($_.Exception.Data['http'] -in 401,403) { throw }
        $seconds = if ($pdfRetry[$aid]) { [Math]::Min(900, $pdfRetry[$aid].delay * 2) } else { 60 }
        $pdfRetry[$aid] = @{next=[datetime]::UtcNow.AddSeconds($seconds); delay=$seconds}
        $counts.errors++
        Write-SyncLog '공개공보 오류' "$(Get-CaseTag $Row) / $seconds 초 후 재시도 / $(Get-SafeError $_)" 'ERROR'
    }
}

function Add-ResearchTasks($Row, $Folder, $Research) {
    $prefix = $Row.inputFile.Substring(0, $Row.inputFile.LastIndexOf('/') + 1)
    foreach ($model in $Row.models) {
        $key = $model.name.ToLowerInvariant()
        if (!$Research.ContainsKey($key)) { $Research[$key] = @() }
        if (!$model.assigned -or $model.state -cne 'in_progress') { continue }
        try {
            $paths = Get-ModelPaths $Row $model $Folder
            if (Test-ModelComplete $paths) { continue }
            $draft = [IO.FileInfo]::new($paths.draft)
            if ($draft.Exists -and $draft.LastWriteTimeUtc -le [datetime]::UtcNow.AddHours(-3)) {
                $modified = $draft.LastWriteTimeUtc
                $created = $draft.CreationTimeUtc
                $draft.Refresh()
                if ($draft.Exists -and $draft.LastWriteTimeUtc -eq $modified -and $draft.CreationTimeUtc -eq $created -and
                    !($draft.Attributes -band [IO.FileAttributes]::ReparsePoint) -and !(Test-ModelComplete $paths)) {
                    $draft.Delete()
                    Write-SyncLog '임시 파일 정리' "$(Get-CaseTag $Row) / $($model.name) / 3시간 이상 미갱신"
                }
            }
            if ($Row.publicationFile) {
                $Research[$key] += @{
                    inputFile=$Row.inputFile
                    publicationFile=$prefix + 'publication.pdf'
                    resultFile=$prefix + $model.resultFile
                }
            }
        } catch {
            $counts.errors++
            Write-SyncLog '작업 목록 오류' "$(Get-CaseTag $Row) / $(Get-SafeError $_)" 'ERROR'
        }
    }
}

function Save-Assignment($Row, $Previous, $Known, $Research) {
    $aid = $Row.assignmentId
    if ($Previous) {
        Assert-Portal ($Previous.requestId -ceq $Row.requestId -and $Previous.applicationNumber -ceq $Row.applicationNumber) '기존 의뢰와 배정 정보가 다릅니다.'
        $Row['inputFile'] = $Previous.inputFile
    }
    $folder = Get-CaseDirectory $Row
    New-SyncDirectory $folder
    $path = [IO.Path]::Combine($folder, 'input.json')
    Assert-LocalPath $path
    if ([IO.File]::Exists($path)) {
        try { $original = Read-SyncJson $path } catch { $original = $null }
        Assert-Portal (!$original.assignmentId -or $original.assignmentId -ceq $aid) '다른 의뢰의 작업 폴더입니다.'
    }
    $source = @{}
    if ($Row.input) {
        foreach ($field in 'claimSetId','versionLabel','claims','searchReferenceDate','searchNotes','maxDocuments') {
            if ($Row.input.ContainsKey($field)) { $source[$field] = $Row.input[$field] }
        }
        $counts.downloaded++
        Write-SyncLog '의뢰 수신' "$(Get-CaseTag $Row) / 모델 $($Row.models.Length)개"
    } else {
        Assert-Portal ($aid -in $Known -and $original.assignmentId -ceq $aid -and $original.requestId -ceq $Row.requestId) '의뢰 원본이 없습니다.'
        $source = $original
    }
    [void]$Row.Remove('input')
    [void]$Row.Remove('inputFile')
    $names = @{}
    foreach ($model in $Row.models) {
        Assert-JobId $model.jobId
        $filename = Get-ResultName $model.name
        Assert-Portal (!$names.ContainsKey($filename)) '모델별 결과 파일 이름이 겹칩니다.'
        $names[$filename] = $true
        $model['resultFile'] = $filename
    }
    Receive-Publication $Row $folder
    foreach ($key in $Row.psbase.Keys) { $source[$key] = $Row[$key] }
    $bytes = $utf8.GetBytes((ConvertTo-SyncJson $source))
    $digest = Get-Digest $bytes
    if (!$Previous -or $aid -notin $Known -or $Previous.inputDigest -cne $digest) { Write-SyncBytes $path $bytes }
    $Row['inputFile'] = $path.Substring($work.Length + 1).Replace('\','/')
    $Row['inputDigest'] = $digest
    Add-ResearchTasks $Row $folder $Research
}

function Move-DeliveredCase([string]$Folder, $Active) {
    $inputPath = [IO.Path]::Combine($Folder,'input.json')
    Assert-LocalPath $inputPath
    if (![IO.File]::Exists($inputPath) -or ![IO.Directory]::GetFiles($Folder,'*.receipt.json').Length) { return }
    $source = Read-SyncJson $inputPath
    $aid = $source.assignmentId
    Assert-AssignmentId $aid
    if ($Active.ContainsKey($aid) -or [IO.Directory]::GetFiles($outbox,"$($aid)_*.json").Length) { return }
    $source['inputFile'] = $inputPath.Substring($work.Length + 1).Replace('\','/')
    Assert-Portal ((Get-CaseDirectory $source) -eq $Folder) '완료된 의뢰의 경로를 확인하세요.'
    $confirmed = $false
    foreach ($model in $source.models) {
        $paths = Get-ModelPaths $source $model $Folder
        if ([IO.File]::Exists($paths.draft)) { return }
        if (![IO.File]::Exists($paths.receipt)) {
            if ($model.assigned -eq $false -and $model.state -ceq 'delivered') { continue }
            return
        }
        $ack = Read-SyncJson $paths.receipt
        Assert-Portal ($ack.assignmentId -ceq $aid -and $ack.jobId -ceq $model.jobId -and $ack.deliveryId) '접수증 정보가 일치하지 않습니다.'
        $confirmed = $true
    }
    if (!$confirmed) { return }
    $number = [IO.Path]::GetFileName($Folder)
    $target = [IO.Path]::Combine($archive,$number)
    if ([IO.Directory]::Exists($target) -or [IO.File]::Exists($target)) {
        $target = [IO.Path]::Combine($archive,'repeat',$aid,$number)
    }
    Assert-LocalPath $target
    New-SyncDirectory ([IO.Path]::GetDirectoryName($target))
    [IO.Directory]::Move($Folder,$target)
    $counts.archived++
    Write-SyncLog '완료 폴더 이동' "$(Get-CaseTag $source) / 완료된 건"
    if ($source.inputFile.StartsWith('repeat/')) {
        # Only empty containers can be removed.
        try {
            [IO.Directory]::Delete([IO.Path]::GetDirectoryName($Folder),$false)
            [IO.Directory]::Delete([IO.Path]::Combine($work,'repeat'),$false)
        } catch { }
    }
}

function Move-DeliveredCases($Active) {
    $roots = @($work)
    $repeat = [IO.Path]::Combine($work,'repeat')
    Assert-LocalPath $repeat
    if ([IO.Directory]::Exists($repeat)) {
        foreach ($parent in [IO.Directory]::GetDirectories($repeat)) {
            if ([IO.Path]::GetFileName($parent) -cmatch '^[a-f0-9]{32}$') {
                Assert-LocalPath $parent
                $roots += $parent
            }
        }
    }
    foreach ($parent in $roots) {
        foreach ($folder in [IO.Directory]::GetDirectories($parent)) {
            if ([IO.Path]::GetFileName($folder) -cnotmatch '^[0-9]{2}-[0-9]{4}-[0-9]{7}$') { continue }
            try { Move-DeliveredCase $folder $Active } catch {
                $counts.errors++
                $lastFour = $folder.Substring($folder.Length - 4)
                Write-SyncLog '완료 폴더 이동 실패' "출원 끝자리 $lastFour / $(Get-SafeError $_) 다음 동기화 때 다시 시도합니다." 'ERROR'
            }
        }
    }
}

function Invoke-SyncCycle {
    $counts = @{active=0; downloaded=0; pdfs=0; uploaded=0; archived=0; errors=0}
    $previous = @{}
    $known = @()
    if ([IO.File]::Exists($queueFile)) {
        $page = Read-SyncJson $queueFile
        Assert-Portal ($page.items -is [array] -and $page.items.Length -le 5) 'queue.json 진행 목록을 확인하세요.'
        foreach ($row in $page.items) {
            $aid = $row.assignmentId
            Assert-AssignmentId $aid
            if ($row.inputFile -ceq "$aid/input.json") { continue }
            $previous[$aid] = $row
            $path = [IO.Path]::Combine((Get-CaseDirectory $row),'input.json')
            Assert-LocalPath $path
            if ([IO.File]::Exists($path) -and (Get-Digest ([IO.File]::ReadAllBytes($path))) -ceq $row.inputDigest) {
                $known += $aid
            }
            Save-PendingResults $row
        }
    }
    # Process even when the server no longer lists the assignment (lost final receipt).
    foreach ($file in (Get-ChildItem -LiteralPath $outbox -File -Filter '*.json' | Sort-Object LastWriteTimeUtc,Name)) {
        try { Send-PendingResult $file.FullName } catch {
            if ($_.Exception.Data['http'] -in 401,403) { throw }
            $counts.errors++
            $tag = if ($file.Name -cmatch '^([a-f0-9]{8})[a-f0-9]{24}_') { '배정 ' + $Matches[1] } else { '전송 대기' }
            Write-SyncLog '납품 실패' "$tag / $(Get-SafeError $_)" 'ERROR'
        }
    }

    $page = Invoke-PortalApi '/assignments/sync' @{limit=$Limit; knownAssignmentIds=$known}
    Assert-Portal ($page.items -is [array] -and $page.items.Length -le 5) '포털의 의뢰 목록을 확인하세요.'
    $research = @{}
    $active = @{}
    $requests = @{}
    foreach ($row in $page.items) {
        $aid = $row.assignmentId
        Assert-AssignmentId $aid
        Assert-Portal ($row.requestId -and !$requests.ContainsKey($row.requestId) -and !$active.ContainsKey($aid) -and
            $row.models -is [array] -and $row.models.Length) '의뢰 또는 모델 정보가 잘못되었습니다.'
        $active[$aid] = $true
        $requests[$row.requestId] = $true
        Save-Assignment $row $previous[$aid] $known $research
    }
    foreach ($aid in @($pdfRetry.Keys)) { if (!$active.ContainsKey($aid)) { $pdfRetry.Remove($aid) } }
    # The order from the server is the FIFO order used by both research assistants.
    Write-SyncJson $queueFile @{items=$page.items; research=$research}
    Move-DeliveredCases $active
    $counts.active = $page.items.Length
    $level = if ($counts.errors) { 'WARN' } else { 'INFO' }
    Write-SyncLog '동기화' "진행 $($counts.active) / 수신 $($counts.downloaded) / 공보 $($counts.pdfs) / 납품 $($counts.uploaded) / 이동 $($counts.archived) / 오류 $($counts.errors)" $level
    if ($Once) { [Console]::WriteLine((ConvertTo-SyncJson $counts)) }
    return $counts.errors
}

$exitCode = 0
$lock = $null
$http = $null
$serializer = $null
$jsonOptions = @{}
try {
    Add-Type -AssemblyName System.Net.Http
    if ($PSVersionTable.PSEdition -eq 'Desktop') {
        # Windows PowerShell 5.1: preserve ISO dates as text and single-item arrays.
        Add-Type -AssemblyName System.Web.Extensions
        $serializer = [Web.Script.Serialization.JavaScriptSerializer]::new()
        $serializer.MaxJsonLength = 16000000
        $serializer.RecursionLimit = 40
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    } elseif ((Get-Command ConvertFrom-Json).Parameters.ContainsKey('DateKind')) {
        $jsonOptions['DateKind'] = 'String'
    }
    $config = [IO.Path]::Combine($PSScriptRoot,'pc-settings.json')
    Assert-Portal ([IO.File]::Exists($config)) 'pc-settings.json이 없습니다. 포털에서 받은 전체 ZIP과 같은 폴더에 두세요.'
    $settings = Read-SyncJson $config
    $origin = $settings.url -as [Uri]
    Assert-Portal ($origin -and $origin.IsAbsoluteUri -and $origin.Host -and !$origin.UserInfo -and
        $settings.url -cmatch '\Ahttps?://[^/?#\\@\s]+/?\z' -and
        ($origin.Scheme -eq 'https' -or $origin.Host -in 'localhost','127.0.0.1','[::1]')) '포털 기본 주소는 HTTPS여야 합니다.'
    Assert-Portal ($settings.apiKey -is [string] -and $settings.apiKey -cmatch '\A(?:root_)?pk_[a-f0-9]{64}\z' -and
        $settings.bureau -is [string] -and $settings.bureau.Trim()) 'pc-settings.json의 키 또는 심사국 설정을 확인하세요.'
    $baseUrl = $settings.url.TrimEnd('/') + '/api/v2'
    $scopeQuery = '?bureau=' + [Uri]::EscapeDataString($settings.bureau)
    $scope = (Get-Digest ($utf8.GetBytes((ConvertTo-SyncJson @($baseUrl,$settings.bureau,$settings.apiKey))))).Substring(0,12)
    $guide = [IO.Path]::Combine($work,'RESEARCH.md')
    Assert-LocalPath $guide
    Assert-Portal ([IO.File]::Exists($guide)) 'work 폴더와 RESEARCH.md가 필요합니다.'
    $lockPath = [IO.Path]::Combine($work,'.sync.lock')
    Assert-LocalPath $lockPath
    try { $lock = [IO.File]::Open($lockPath,'OpenOrCreate','ReadWrite','None') }
    catch { Stop-PortalSync '동기화가 이미 실행 중이거나 작업 폴더의 쓰기 권한이 없습니다.' }
    $marker = [IO.Path]::Combine($work,'.pc-id')
    Assert-LocalPath $marker
    if (![IO.File]::Exists($marker) -and ![IO.File]::Exists($queueFile) -and ![IO.Directory]::Exists($outbox)) {
        Write-SyncBytes $marker ($utf8.GetBytes($scope))
    }
    Assert-Portal ([IO.File]::Exists($marker) -and [IO.File]::ReadAllText($marker) -ceq $scope) '현재 키와 작업 폴더가 맞지 않습니다. 키별로 새 폴더를 사용하세요.'
    New-SyncDirectory $outbox
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $false
    $handler.UseCookies = $false
    if ($origin.IsLoopback) { $handler.UseProxy = $false }
    $http = [Net.Http.HttpClient]::new($handler)
    $http.Timeout = [TimeSpan]::FromSeconds(45)
    $http.MaxResponseContentBufferSize = 33554432
    $http.DefaultRequestHeaders.UserAgent.ParseAdd('PriorArtPortal-PC/2.0')
    $http.DefaultRequestHeaders.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer',$settings.apiKey)
    [Console]::WriteLine("ChatGPT 또는 Claude에서 열 폴더  $work")
    [Console]::WriteLine("로그 폴더  $logs")
    Write-SyncLog '시작' "PowerShell $($PSVersionTable.PSVersion) / 상한 $Limit 건 / 주기 $IntervalSeconds 초"
    do {
        try {
            $errorsSeen = Invoke-SyncCycle
            if ($Once -and $errorsSeen) { $exitCode = 1 }
        } catch {
            Write-SyncLog '동기화 실패' (Get-SafeError $_) 'ERROR'
            if ($Once -or $_.Exception.Data['http'] -in 401,403) { $exitCode = 1; break }
        }
        if (!$Once) { Start-Sleep -Seconds $IntervalSeconds }
    } while (!$Once)
} catch {
    Write-SyncLog '시작 실패' (Get-SafeError $_) 'ERROR'
    $exitCode = 1
} finally {
    if ($http) { $http.Dispose() }
    if ($lock) { $lock.Dispose() }
    if (!$Once -and $http) { Write-SyncLog '종료' '동기화를 종료합니다.' }
}
exit $exitCode
