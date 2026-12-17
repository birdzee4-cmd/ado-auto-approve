$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$base = Join-Path $root 'artifacts/power-automate'
$src = Join-Path $base 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.83-LINE-Paused-Teams-Time-Import.zip'
$work = Join-Path $base '_work/project-planning-notification-v1.0.84-history-datetime-fix'
$out = Join-Path $base 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.84-LINE-Paused-Teams-Time-Fix-Import.zip'
$oldId = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.83-LINE-Paused-Teams-Time'
$newId = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.84-LINE-Paused-Teams-Time-Fix'

if (-not (Test-Path -LiteralPath $src)) { throw "Missing source package: $src" }
if (Test-Path -LiteralPath $out) { throw "Refusing to overwrite $out" }
$versions = @(Get-ChildItem $base -Recurse -File -Filter '*.zip' |
  Where-Object Name -match '^OperationsHub-ProjectPlanningDeploymentNotificationv(\d+)\.(\d+)\.(\d+)(?:-|_|\.)' |
  ForEach-Object { [version]::new([int]$Matches[1], [int]$Matches[2], [int]$Matches[3]) })
$latest = $versions | Sort-Object -Descending | Select-Object -First 1
if ($latest -ne [version]'1.0.83') { throw "Expected latest component version 1.0.83; found $latest" }
if (Test-Path -LiteralPath $work) { throw "Inspect existing work folder before continuing: $work" }

New-Item -ItemType Directory -Path $work -Force | Out-Null
try {
  Expand-Archive -LiteralPath $src -DestinationPath $work
  $flowRoot = Join-Path $work 'Microsoft.Flow/flows'
  Rename-Item -LiteralPath (Join-Path $flowRoot $oldId) -NewName $newId

  foreach ($path in @((Join-Path $work 'manifest.json'), (Join-Path $flowRoot 'manifest.json'))) {
    $text = [IO.File]::ReadAllText($path).Replace($oldId, $newId)
    [IO.File]::WriteAllText($path, $text, [Text.UTF8Encoding]::new($false))
  }

  $manifestPath = Join-Path $work 'manifest.json'
  $manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json -Depth 100
  $manifest.details.displayName = $newId
  $manifest.resources.PSObject.Properties[$newId].Value.details.displayName = $newId
  $manifest.details.description = 'Normalizes deployment timestamps to ISO UTC for SharePoint, only advances tracked source status after history and notification actions succeed, keeps Teams independent of LINE, and leaves LINE paused.'
  $manifest.details.createdTime = [DateTime]::UtcNow.ToString('o')
  $manifest.details.packageTelemetryId = [guid]::NewGuid().ToString()
  $manifest | ConvertTo-Json -Depth 100 | Set-Content $manifestPath -Encoding utf8NoBOM

  $definitionPath = Join-Path (Join-Path $flowRoot $newId) 'definition.json'
  $package = Get-Content $definitionPath -Raw | ConvertFrom-Json -Depth 100
  $package.name = $newId
  $package.id = "/providers/Microsoft.Flow/flows/$newId"
  $package.properties.displayName = $newId
  $definition = $package.properties.definition
  $definition.contentVersion = '1.0.84'

  $sourceExists = $definition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists
  $actions = $sourceExists.actions
  $history = $actions.Condition_StatusChanged.actions.Create_Status_History
  if (-not $history) { throw 'Create_Status_History action missing from source flow.' }

  # SQL Server returns date-no-tz values with fractional seconds. Normalize to an ISO UTC string accepted by SharePoint.
  $history.inputs.parameters.'item/ChangedAt' = "@formatDateTime(coalesce(item()?['LastModifiedDate'],item()?['CreatedDate'],utcNow()),'yyyy-MM-ddTHH:mm:ssZ')"

  # Keep the previous status available until history creation and any Teams notification complete.
  # A failed SharePoint history write will therefore be retried on the next recurrence.
  $statusRunAfter = [ordered]@{ Get_items_for_row = @('Succeeded') }
  if ($actions.Condition_StatusChanged.PSObject.Properties.Name -contains 'runAfter') {
    $actions.Condition_StatusChanged.runAfter = $statusRunAfter
  } else {
    $actions.Condition_StatusChanged | Add-Member -NotePropertyName runAfter -NotePropertyValue $statusRunAfter
  }
  $updateRunAfter = [ordered]@{ Condition_StatusChanged = @('Succeeded') }
  if ($actions.Update_item.PSObject.Properties.Name -contains 'runAfter') {
    $actions.Update_item.runAfter = $updateRunAfter
  } else {
    $actions.Update_item | Add-Member -NotePropertyName runAfter -NotePropertyValue $updateRunAfter
  }

  # Teams delivery must not depend on LINE state. Skip duplicate Teams sends after a prior successful send.
  $notify = $actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210
  $notify.expression = [ordered]@{
    and = @(
      "@equals(first(body('Get_items_for_row')?['value'])?['SourceStatus'],400)",
      "@equals(item()?['Status'],210)",
      "@empty(first(body('Get_items_for_row')?['value'])?['TeamsSentAt'])"
    )
  }

  $manifest | ConvertTo-Json -Depth 100 | Set-Content $manifestPath -Encoding utf8NoBOM
  $package | ConvertTo-Json -Depth 100 -Compress | Set-Content $definitionPath -Encoding utf8NoBOM

  $verifiedManifest = Get-Content $manifestPath -Raw | ConvertFrom-Json -Depth 100
  $verified = Get-Content $definitionPath -Raw | ConvertFrom-Json -Depth 100
  $verifiedDefinition = $verified.properties.definition
  $verifiedExists = $verifiedDefinition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists
  $verifiedActions = $verifiedExists.actions
  $verifiedHistory = $verifiedActions.Condition_StatusChanged.actions.Create_Status_History
  $verifiedNotify = $verifiedActions.Condition_StatusChanged.actions.Condition_Notify_400_to_210
  if ($verifiedManifest.details.displayName -ne $newId -or $verified.properties.displayName -ne $newId -or $verifiedDefinition.contentVersion -ne '1.0.84') { throw 'Package metadata version mismatch.' }
  if ($verifiedHistory.inputs.parameters.'item/ChangedAt' -ne "@formatDateTime(coalesce(item()?['LastModifiedDate'],item()?['CreatedDate'],utcNow()),'yyyy-MM-ddTHH:mm:ssZ')") { throw 'ChangedAt normalization verification failed.' }
  if ($verifiedActions.Condition_StatusChanged.runAfter.Get_items_for_row -notcontains 'Succeeded' -or $verifiedActions.Update_item.runAfter.Condition_StatusChanged -notcontains 'Succeeded') { throw 'Status update ordering verification failed.' }
  if ($verifiedNotify.expression.and.Count -ne 3 -or $verifiedNotify.expression.and[2] -ne "@empty(first(body('Get_items_for_row')?['value'])?['TeamsSentAt'])") { throw 'Teams delivery dedupe/independence verification failed.' }
  if ($verifiedDefinition.parameters.lineNotificationEnabled.defaultValue -ne $false) { throw 'LINE must remain paused.' }

  [IO.Compression.ZipFile]::CreateFromDirectory($work, $out, [IO.Compression.CompressionLevel]::Optimal, $false)
  $zip = [IO.Compression.ZipFile]::OpenRead($out)
  try {
    $entry = $zip.GetEntry("Microsoft.Flow/flows/$newId/definition.json")
    if (-not $entry) { throw 'Flow definition missing from package.' }
    $reader = [IO.StreamReader]::new($entry.Open())
    try { $archive = $reader.ReadToEnd() | ConvertFrom-Json -Depth 100 } finally { $reader.Dispose() }
    $archiveDefinition = $archive.properties.definition
    $archiveActions = $archiveDefinition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions
    if ($archive.properties.displayName -ne $newId -or $archiveDefinition.contentVersion -ne '1.0.84') { throw 'Archive metadata mismatch.' }
    if ($archiveActions.Condition_StatusChanged.actions.Create_Status_History.inputs.parameters.'item/ChangedAt' -ne "@formatDateTime(coalesce(item()?['LastModifiedDate'],item()?['CreatedDate'],utcNow()),'yyyy-MM-ddTHH:mm:ssZ')") { throw 'Archive ChangedAt normalization mismatch.' }
    if ($archiveActions.Update_item.runAfter.Condition_StatusChanged -notcontains 'Succeeded' -or $archiveActions.Condition_StatusChanged.runAfter.Get_items_for_row -notcontains 'Succeeded') { throw 'Archive status update ordering mismatch.' }
  } finally { $zip.Dispose() }

  Write-Output $out
} finally {
  if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
}
