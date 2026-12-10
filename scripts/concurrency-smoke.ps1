param(
  [string]$BaseUrl = 'http://localhost:3000',
  [Parameter(Mandatory = $true)][string]$JwtSecret,
  [int]$MachineId = 1
)

$ErrorActionPreference = 'Stop'

function ConvertTo-Base64Url {
  param([Parameter(Mandatory = $true)][string]$Value)
  $bytes = [Text.Encoding]::UTF8.GetBytes($Value)
  return ([Convert]::ToBase64String($bytes).TrimEnd('=') -replace '\+', '-' -replace '/', '_')
}

function New-SmokeAdminToken {
  param([Parameter(Mandatory = $true)][string]$Secret)
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $header = ConvertTo-Base64Url '{"alg":"HS256","typ":"JWT"}'
  $payload = ConvertTo-Base64Url "{`"sub`":`"smoke`",`"email`":`"smoke@alloc.local`",`"role`":`"ADMIN`",`"jti`":`"$([guid]::NewGuid())`",`"iat`":$now,`"exp`":$($now + 3600)}"
  $hmac = [Security.Cryptography.HMACSHA256]::new([Text.Encoding]::UTF8.GetBytes($Secret))
  try {
    $signature = ([Convert]::ToBase64String($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes("$header.$payload"))).TrimEnd('=') -replace '\+', '-' -replace '/', '_')
  } finally {
    $hmac.Dispose()
  }
  return "$header.$payload.$signature"
}

$token = New-SmokeAdminToken -Secret $JwtSecret
$orderBody = @{
  customer = @{ name = 'Concorrencia CI'; phone = '5511999999999' }
  items = @(@{ machineId = $MachineId; quantity = 1 })
  period = @{ startDate = '2026-12-10'; endDate = '2026-12-12' }
} | ConvertTo-Json -Depth 6

$orderIds = @()
for ($attempt = 1; $attempt -le 2; $attempt++) {
  $created = Invoke-RestMethod -Uri "$BaseUrl/api/v1/orders" -Method Post -ContentType 'application/json' -Body $orderBody
  $orderIds += [string]$created.data.orderId
}

$jobs = @()
foreach ($orderId in $orderIds) {
  $jobs += Start-Job -ArgumentList @($BaseUrl, $token, $orderId) -ScriptBlock {
    param($Url, $Bearer, $Id)
    try {
      $response = Invoke-WebRequest -Uri "$Url/api/v1/admin/orders/$Id/approve" -Method Patch -Headers @{ Authorization = "Bearer $Bearer" } -UseBasicParsing
      [pscustomobject]@{ OrderId = $Id; Status = [int]$response.StatusCode }
    } catch {
      if ($null -eq $_.Exception.Response) { throw }
      [pscustomobject]@{ OrderId = $Id; Status = [int]$_.Exception.Response.StatusCode.value__ }
    }
  }
}

$results = @($jobs | Wait-Job | Receive-Job)
$jobs | Remove-Job -Force
$statuses = @($results | ForEach-Object { [int]$_.Status } | Sort-Object)

if ($statuses.Count -ne 2 -or $statuses[0] -ne 200 -or $statuses[1] -ne 409) {
  $actual = $statuses -join ','
  throw "Cenário de concorrencia falhou: esperado 200,409; recebido $actual."
}

Write-Output "OK aprovação concorrente: pedidos $($orderIds -join ',') -> 200,409"
