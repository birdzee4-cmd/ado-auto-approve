$ErrorActionPreference = 'Stop'

$root = (Get-Location).Path
$base = Join-Path $root 'artifacts\power-automate'
$src = Join-Path $base 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.78-LINE-Messaging-Auth-Fix-Import.zip'
$work = Join-Path $base '_work\project-planning-v1.0.79-line-custom-auth'
$out = Join-Path $base 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.79-LINE-Custom-Auth-Import.zip'
$newId = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.79-LINE-Custom-Auth'
$tokenPlaceholder = '__SET_PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN__'

if (-not (Test-Path -LiteralPath $src)) { throw "Source package not found: $src" }
if (Test-Path -LiteralPath $out) { throw "Refusing to overwrite existing package: $out" }

$versions = Get-ChildItem -LiteralPath $base -File -Filter '*.zip' | ForEach-Object {
  if ($_.Name -match '^OperationsHub-ProjectPlanningDeploymentNotificationv(\d+)\.(\d+)\.(\d+)(?:-|_)') {
    [version]::new([int]$Matches[1], [int]$Matches[2], [int]$Matches[3])
  }
}
$highest = $versions | Sort-Object -Descending | Select-Object -First 1
if (-not $highest -or $highest -ne [version]::new(1,0,78)) {
  throw "Expected component baseline 1.0.78, found $highest. Recalculate the next patch before building."
}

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

$manifestPath = Join-Path $work 'manifest.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json -Depth 100
$manifest.details.displayName = $newId
$resource = $manifest.resources.PSObject.Properties[$newId].Value
if (-not $resource) { throw 'Flow resource missing from package manifest.' }
$resource.details.displayName = $newId
$manifest | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath $manifestPath -Encoding utf8

$definitionPath = Join-Path $newDir 'definition.json'
$definition = Get-Content -LiteralPath $definitionPath -Raw | ConvertFrom-Json -Depth 100
$flow = $definition.properties.definition
$definition.name = $newId
$definition.id = "/providers/Microsoft.Flow/flows/$newId"
$definition.properties.displayName = $newId
$flow.contentVersion = '1.0.79'
$flow.parameters.PSObject.Properties.Remove('lineNotificationFlowToken')

$notify = $flow.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210
$http = $notify.actions.HTTP_Send_LINE
$http.inputs.headers.PSObject.Properties.Remove('Authorization')
$http.inputs.headers | Add-Member -MemberType NoteProperty -Name 'X-Project-Planning-Token' -Value $tokenPlaceholder -Force
$condition = $notify.actions.Condition_LINE_Succeeded
$condition.runAfter.HTTP_Send_LINE = @('Succeeded','Failed','TimedOut')

$json = $definition | ConvertTo-Json -Depth 100 -Compress
[IO.File]::WriteAllText($definitionPath, $json, [Text.UTF8Encoding]::new($false))

$verify = Get-Content -LiteralPath $definitionPath -Raw | ConvertFrom-Json -Depth 100
$verifyFlow = $verify.properties.definition
$verifyHttp = $verifyFlow.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210.actions.HTTP_Send_LINE
$verifyCondition = $verifyFlow.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210.actions.Condition_LINE_Succeeded
$verifyManifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json -Depth 100
$verifyHeader = $verifyHttp.inputs.headers.'X-Project-Planning-Token'
if ($verifyFlow.contentVersion -ne '1.0.79' -or $verify.properties.displayName -ne $newId -or $verifyManifest.details.displayName -ne $newId -or $verifyManifest.resources.PSObject.Properties[$newId].Value.details.displayName -ne $newId) { throw 'Version/display name verification failed.' }
if ($verifyHeader -ne $tokenPlaceholder) { throw 'Custom token header placeholder verification failed.' }
if ($verifyHttp.inputs.headers.PSObject.Properties.Name -contains 'Authorization') { throw 'Legacy Authorization header is still present.' }
if ($verifyFlow.parameters.PSObject.Properties.Name -contains 'lineNotificationFlowToken') { throw 'Custom workflow parameter should not be present.' }
if ($verifyCondition.runAfter.HTTP_Send_LINE.Count -ne 3) { throw 'LINE failure run-after verification failed.' }

Compress-Archive -Path (Join-Path $work '*') -DestinationPath $out -CompressionLevel Optimal
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($out)
try {
  $entries = @($archive.Entries | ForEach-Object FullName)
  if ($entries -notcontains 'manifest.json' -or -not ($entries | Where-Object { $_ -match '^Microsoft\.Flow/flows/.+/definition\.json$' })) { throw 'ZIP structure verification failed.' }
} finally { $archive.Dispose() }

Remove-Item -LiteralPath $work -Recurse -Force
Write-Output $out
