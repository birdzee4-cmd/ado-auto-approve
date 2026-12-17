$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$base = Join-Path $root 'artifacts/power-automate'
$src = Join-Path $base 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.82-LINE-Paused-Import.zip'
$work = Join-Path $base '_work/project-planning-notification-v1.0.83-teams-time'
$out = Join-Path $base 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.83-LINE-Paused-Teams-Time-Import.zip'
$oldId = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.82-LINE-Paused'
$newId = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.83-LINE-Paused-Teams-Time'
if (-not (Test-Path -LiteralPath $src)) { throw "Missing source package: $src" }
if (Test-Path -LiteralPath $out) { throw "Refusing to overwrite $out" }
$versions = @(Get-ChildItem $base -Recurse -File -Filter '*.zip' | Where-Object Name -match '^OperationsHub-ProjectPlanningDeploymentNotificationv(\d+)\.(\d+)\.(\d+)(?:-|_)' | ForEach-Object { [version]::new([int]$Matches[1],[int]$Matches[2],[int]$Matches[3]) })
$latest = $versions | Sort-Object -Descending | Select-Object -First 1
if ($latest -ne [version]'1.0.82') { throw "Expected latest component version 1.0.82; found $latest" }
if (Test-Path $work) { throw "Inspect existing work folder before continuing: $work" }
New-Item -ItemType Directory -Path $work -Force | Out-Null
try {
  Expand-Archive -LiteralPath $src -DestinationPath $work
  $flowRoot = Join-Path $work 'Microsoft.Flow/flows'
  Rename-Item -LiteralPath (Join-Path $flowRoot $oldId) -NewName $newId
  foreach ($path in @((Join-Path $work 'manifest.json'),(Join-Path $flowRoot 'manifest.json'))) {
    $text = [IO.File]::ReadAllText($path).Replace($oldId,$newId)
    [IO.File]::WriteAllText($path,$text,[Text.UTF8Encoding]::new($false))
  }
  $manifestPath = Join-Path $work 'manifest.json'
  $manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json -Depth 100
  $manifest.details.displayName = $newId
  $manifest.resources.PSObject.Properties[$newId].Value.details.displayName = $newId
  $manifest.details.description = 'Keeps Teams notification and LINE paused. Captures the same source timestamp used in the Teams Submitted at card in deployment history ChangedAt for the daily LINE summary.'
  $manifest.details.createdTime = [DateTime]::UtcNow.ToString('o')
  $manifest.details.packageTelemetryId = [guid]::NewGuid().ToString()
  $manifest | ConvertTo-Json -Depth 100 | Set-Content $manifestPath -Encoding utf8NoBOM

  $definitionPath = Join-Path (Join-Path $flowRoot $newId) 'definition.json'
  $package = Get-Content $definitionPath -Raw | ConvertFrom-Json -Depth 100
  $package.name = $newId
  $package.id = "/providers/Microsoft.Flow/flows/$newId"
  $package.properties.displayName = $newId
  $definition = $package.properties.definition
  $definition.contentVersion = '1.0.83'
  $history = $definition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Create_Status_History
  if (-not $history) { throw 'Create_Status_History action missing from source flow.' }
  $history.inputs.parameters.'item/ChangedAt' = "@coalesce(item()?['LastModifiedDate'],item()?['CreatedDate'],utcNow())"
  $definitionPathJson = $package | ConvertTo-Json -Depth 100 -Compress
  [IO.File]::WriteAllText($definitionPath,$definitionPathJson,[Text.UTF8Encoding]::new($false))

  $verified = Get-Content $definitionPath -Raw | ConvertFrom-Json -Depth 100
  $verifiedDefinition = $verified.properties.definition
  $verifiedHistory = $verifiedDefinition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Create_Status_History
  $lineGate = $verifiedDefinition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210.actions.Condition_LINE_Enabled
  if ($verified.properties.displayName -ne $newId -or $verifiedDefinition.contentVersion -ne '1.0.83') { throw 'Flow metadata version mismatch.' }
  if ($verifiedHistory.inputs.parameters.'item/ChangedAt' -ne "@coalesce(item()?['LastModifiedDate'],item()?['CreatedDate'],utcNow())") { throw 'History ChangedAt is not aligned with the Teams Submitted at source timestamp.' }
  if (-not $lineGate -or $lineGate.expression.equals[0] -ne "@parameters('lineNotificationEnabled')" -or $verifiedDefinition.parameters.lineNotificationEnabled.defaultValue -ne $false) { throw 'LINE pause gate verification failed.' }

  [IO.Compression.ZipFile]::CreateFromDirectory($work,$out,[IO.Compression.CompressionLevel]::Optimal,$false)
  $zip = [IO.Compression.ZipFile]::OpenRead($out)
  try {
    $entry = $zip.GetEntry("Microsoft.Flow/flows/$newId/definition.json")
    if (-not $entry) { throw 'Flow definition missing from package.' }
    $reader = [IO.StreamReader]::new($entry.Open())
    try { $archive = $reader.ReadToEnd() | ConvertFrom-Json -Depth 100 } finally { $reader.Dispose() }
    if ($archive.properties.displayName -ne $newId -or $archive.properties.definition.contentVersion -ne '1.0.83') { throw 'Archive metadata mismatch.' }
    $historyArchive = $archive.properties.definition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Create_Status_History
    if ($historyArchive.inputs.parameters.'item/ChangedAt' -ne "@coalesce(item()?['LastModifiedDate'],item()?['CreatedDate'],utcNow())") { throw 'Archive ChangedAt timestamp verification failed.' }
  } finally { $zip.Dispose() }
  Write-Output $out
} finally {
  if (Test-Path $work) { Remove-Item $work -Recurse -Force }
}
