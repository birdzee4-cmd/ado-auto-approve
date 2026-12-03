$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$root = Join-Path $repo 'artifacts/power-automate'
$workRoot = Join-Path $root '_work'
$source = 'C:\Users\KiattisakYooyong(Bir\Downloads\Operation-ProjectPlanningDeploymentNotificationv1.0.4_20261201093640.zip'
$version = '1.0.6'
$prefix = 'OperationsHub-ProjectPlanningDeploymentNotification'
$archive = Join-Path $root "${prefix}v${version}-Pilot54960-Import.zip"
$work = Join-Path $workRoot "ProjectPlanning-v${version}-Pilot54960"
$flowName = "Operation - Project Planning Deployment Notification v${version} - Pilot 54960"
$assetId = [guid]::NewGuid().ToString()
$flowId = [guid]::NewGuid().ToString()

if (!(Test-Path -LiteralPath $source)) { throw "Missing source package: $source" }
if (Test-Path -LiteralPath $archive) { throw "Refusing to overwrite: $archive" }
New-Item -ItemType Directory -Force -Path $work | Out-Null
try {
  $expanded = Join-Path $work 'expanded'; $pkg = Join-Path $work 'package'
  Expand-Archive -LiteralPath $source -DestinationPath $expanded
  Copy-Item -LiteralPath $expanded -Destination $pkg -Recurse
  $flowRoot = Join-Path $pkg 'Microsoft.Flow/flows'
  $fmPath = Join-Path $flowRoot 'manifest.json'
  $fm = Get-Content $fmPath -Raw | ConvertFrom-Json
  $old = [string]$fm.flowAssets.assetPaths[0]
  Rename-Item (Join-Path $flowRoot $old) $assetId
  $fm.flowAssets.assetPaths = @($assetId)
  $fm | ConvertTo-Json -Depth 40 -Compress | Set-Content $fmPath -Encoding utf8NoBOM

  $asset = Join-Path $flowRoot $assetId
  $defPath = Join-Path $asset 'definition.json'
  $wrapper = Get-Content $defPath -Raw | ConvertFrom-Json
  $wrapper.name = $flowId
  $wrapper.id = "/providers/Microsoft.Flow/flows/$flowId"
  $wrapper.properties.displayName = $flowName
  $w = $wrapper.properties.definition
  $w.contentVersion = $version
  $w.metadata.clientLastModifiedTime = [DateTime]::UtcNow.ToString('o')
  $actions = [ordered]@{}
  foreach ($p in $w.actions.PSObject.Properties) { $actions[$p.Name] = $p.Value }
  $actions.Get_items | Add-Member -NotePropertyName runAfter -NotePropertyValue ([ordered]@{ Get_rows_V2 = @('Succeeded') }) -Force
  $actions['Compose_SourceRow'] = [ordered]@{
    runAfter = @{ Get_items = @('Succeeded') }; type = 'Compose'
    inputs = "@first(body('Get_rows_V2')?['value'])"
  }
  $actions['Condition_SourceRowExists'] = [ordered]@{
    runAfter = @{ Compose_SourceRow = @('Succeeded') }; type = 'If'
    expression = [ordered]@{ greater = @("@length(body('Get_rows_V2')?['value'])", 0) }
    actions = [ordered]@{
      Condition_ExistingLog = [ordered]@{
        runAfter = @{}; type = 'If'
        expression = [ordered]@{ greater = @("@length(body('Get_items')?['value'])", 0) }
        actions = [ordered]@{
          Compose_PreviousStatus = [ordered]@{ runAfter=@{}; type='Compose'; inputs="@first(body('Get_items')?['value'])?['SourceStatus']" }
          Compose_CurrentStatus = [ordered]@{ runAfter=@{Compose_PreviousStatus=@('Succeeded')}; type='Compose'; inputs="@outputs('Compose_SourceRow')?['Status']" }
          Condition_ApprovedTransition = [ordered]@{
            runAfter=@{Compose_CurrentStatus=@('Succeeded')}; type='If'
            expression=[ordered]@{ and=@("@equals(outputs('Compose_PreviousStatus'), 400)", "@equals(outputs('Compose_CurrentStatus'), 410)") }
            actions=[ordered]@{ Compose_NotificationCandidate=[ordered]@{runAfter=@{};type='Compose';inputs=[ordered]@{taskPlanningId="@outputs('Compose_SourceRow')?['ID']";projectName="@outputs('Compose_SourceRow')?['ProjectName']";previousStatus="@outputs('Compose_PreviousStatus')";currentStatus="@outputs('Compose_CurrentStatus')";dryRun=$true}}}
            else=[ordered]@{actions=[ordered]@{Compose_NoNotification=[ordered]@{runAfter=@{};type='Compose';inputs='Status transition is outside pilot rule 400 -> 410'}}}
          }
        }
        else=[ordered]@{actions=[ordered]@{Compose_Baseline=[ordered]@{runAfter=@{};type='Compose';inputs=[ordered]@{taskPlanningId="@outputs('Compose_SourceRow')?['ID']";sourceStatus="@outputs('Compose_SourceRow')?['Status']";baseline=$true;teamsStatus='Skipped';lineStatus='Skipped'}}}}
      }
    }
    else=[ordered]@{actions=[ordered]@{Compose_NoSourceRow=[ordered]@{runAfter=@{};type='Compose';inputs='No SQL row returned for pilot Task ID'}}}
  }
  $w.actions = $actions
  $wrapper | ConvertTo-Json -Depth 100 -Compress | Set-Content $defPath -Encoding utf8NoBOM

  $manifestPath = Join-Path $pkg 'manifest.json'; $m = Get-Content $manifestPath -Raw | ConvertFrom-Json
  $m.details.displayName = "${prefix}v${version}-Pilot54960-Import"
  $m.details.description = 'Phase 1 pilot: SQL source snapshot, SharePoint lookup, baseline, 400-to-410 transition evaluation, and dry-run candidate composition. Teams and LINE sending are intentionally disabled.'
  $m.details.createdTime = [DateTime]::UtcNow.ToString('o'); $m.details.packageTelemetryId = [guid]::NewGuid().ToString()
  $flowResource = $m.resources.PSObject.Properties[$old].Value
  $m.resources.PSObject.Properties.Remove($old)
  $flowResource.details.displayName = $flowName
  $m.resources | Add-Member -NotePropertyName $assetId -NotePropertyValue $flowResource -Force
  $m | ConvertTo-Json -Depth 70 -Compress | Set-Content $manifestPath -Encoding utf8NoBOM
  [IO.Compression.ZipFile]::CreateFromDirectory($pkg,$archive,[IO.Compression.CompressionLevel]::Optimal,$false)

  $z=[IO.Compression.ZipFile]::OpenRead($archive); try {
    $entries=@($z.Entries|% FullName)
    if (!$entries.Contains('manifest.json') -or !$entries.Contains("Microsoft.Flow/flows/$assetId/definition.json")) { throw 'ZIP verification failed.' }
    $texts=@($z.Entries|? {$_.FullName -like '*.json'}|% { $r=[IO.StreamReader]::new($_.Open()); try {$r.ReadToEnd()} finally {$r.Dispose()} })
    if (($texts -join "`n") -match '(?i)password|pwd=|user id=|username') { throw 'Credential material detected.' }
  } finally {$z.Dispose()}
  Write-Output $archive
} finally { if (Test-Path $work) { Remove-Item $work -Recurse -Force } }
