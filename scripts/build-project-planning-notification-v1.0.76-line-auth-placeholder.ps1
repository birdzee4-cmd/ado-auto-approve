$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$base = Join-Path $root 'artifacts\power-automate'
$src = Join-Path $base 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.75-LINE-Encoding-Fix-Import.zip'
$work = Join-Path $base '_work\project-planning-v1.0.76-line-auth-placeholder'
$out = Join-Path $base 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.76-LINE-Auth-Setup-Import.zip'
$newId = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.76-LINE-Auth-Setup'
$placeholder = 'Bearer __SET_PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN__'

if (-not (Test-Path -LiteralPath $src)) { throw "Source package not found: $src" }
if (Test-Path -LiteralPath $out) { throw "Refusing to overwrite existing package: $out" }
if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
New-Item -ItemType Directory -Path $work -Force | Out-Null
Expand-Archive -LiteralPath $src -DestinationPath $work

$flowRoot = Join-Path $work 'Microsoft.Flow\flows'
$flowDir = Get-ChildItem -LiteralPath $flowRoot -Directory | Select-Object -First 1
if (-not $flowDir) { throw 'Flow folder not found in source package.' }
$oldId = $flowDir.Name
$newDir = Join-Path $flowRoot $newId
Rename-Item -LiteralPath $flowDir.FullName -NewName $newId

function Replace-Text([string]$Path, [string]$From, [string]$To) {
  $content = [IO.File]::ReadAllText($Path)
  if (-not $content.Contains($From)) { throw "Expected text missing from $Path" }
  [IO.File]::WriteAllText($Path, $content.Replace($From, $To), [Text.UTF8Encoding]::new($false))
}

Replace-Text (Join-Path $work 'manifest.json') $oldId $newId
Replace-Text (Join-Path $work 'Microsoft.Flow\flows\manifest.json') $oldId $newId
$definitionPath = Join-Path $newDir 'definition.json'
$definition = Get-Content -LiteralPath $definitionPath -Raw | ConvertFrom-Json
$flow = $definition.properties.definition
$flow.parameters.PSObject.Properties.Remove('lineNotificationFlowToken')
$flow.contentVersion = '1.0.76'
$definition.name = $newId
$definition.id = "/providers/Microsoft.Flow/flows/$newId"
$definition.properties.displayName = $newId

$http = $flow.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210.actions.HTTP_Send_LINE
$http.inputs.headers.Authorization = $placeholder

$json = $definition | ConvertTo-Json -Depth 100 -Compress
[IO.File]::WriteAllText($definitionPath, $json, [Text.UTF8Encoding]::new($false))

$verify = Get-Content -LiteralPath $definitionPath -Raw | ConvertFrom-Json
$verifyFlow = $verify.properties.definition
$verifyHttp = $verifyFlow.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210.actions.HTTP_Send_LINE
if ($verify.name -ne $newId -or $verify.properties.displayName -ne $newId -or $verifyFlow.contentVersion -ne '1.0.76') { throw 'Version metadata verification failed.' }
if ($verifyFlow.parameters.PSObject.Properties.Name -contains 'lineNotificationFlowToken') { throw 'Legacy inaccessible flow parameter still exists.' }
if ($verifyHttp.inputs.headers.Authorization -ne $placeholder) { throw 'Authorization placeholder verification failed.' }
if ($verifyHttp.inputs.headers.'Content-Type' -ne 'application/json') { throw 'Content-Type header changed unexpectedly.' }

Compress-Archive -Path (Join-Path $work '*') -DestinationPath $out -CompressionLevel Optimal
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($out)
try {
  $entries = @($archive.Entries | ForEach-Object FullName)
  if ($entries -notcontains 'manifest.json' -or -not ($entries | Where-Object { $_ -match '^Microsoft\.Flow/flows/.+/definition\.json$' })) { throw 'ZIP structure verification failed.' }
} finally { $archive.Dispose() }

Remove-Item -LiteralPath $work -Recurse -Force
Get-Item -LiteralPath $out | Select-Object FullName, Length
