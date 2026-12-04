param(
  [string]$BaseUrl = 'http://localhost:3000'
)

$ErrorActionPreference = 'Stop'

function Assert-HttpStatus {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][int]$ExpectedStatus,
    [ValidateSet('Get', 'Post')][string]$Method = 'Get',
    [string]$Body
  )

  $request = @{
    Uri = "$BaseUrl$Path"
    Method = $Method
    UseBasicParsing = $true
  }
  if (-not [string]::IsNullOrEmpty($Body)) {
    $request.ContentType = 'application/json'
    $request.Body = $Body
  }

  try {
    $response = Invoke-WebRequest @request
    $status = [int]$response.StatusCode
  } catch {
    if ($null -eq $_.Exception.Response) { throw }
    $status = [int]$_.Exception.Response.StatusCode.value__
  }

  if ($status -ne $ExpectedStatus) {
    throw "Smoke test falhou em $Method ${Path}: esperado $ExpectedStatus, recebido $status."
  }

  Write-Output "OK $Method $Path -> $status"
}

Assert-HttpStatus -Path '/health' -ExpectedStatus 200
Assert-HttpStatus -Path '/api/database/health' -ExpectedStatus 200
Assert-HttpStatus -Path '/api/v1/machines' -ExpectedStatus 200
Assert-HttpStatus -Path '/api/v1/admin/orders' -ExpectedStatus 401
Assert-HttpStatus -Path '/api/v1/orders' -ExpectedStatus 422 -Method Post -Body '{"customer":{"name":"Smoke","phone":"11999999999"},"items":[{"machineId":1,"quantity":0}],"period":{"startDate":"2026-12-10","endDate":"2026-12-12"}}'

try {
  Invoke-WebRequest -Uri "$BaseUrl/api/v1/orders" -Method Post -ContentType 'application/json' -Body '{' -UseBasicParsing | Out-Null
  throw 'Smoke test de JSON invalido deveria retornar 400.'
} catch {
  if ($null -eq $_.Exception.Response -or [int]$_.Exception.Response.StatusCode.value__ -ne 400) { throw }
}
Write-Output 'OK POST /api/v1/orders (JSON invalido) -> 400'

Write-Output 'Smoke tests concluídos.'
