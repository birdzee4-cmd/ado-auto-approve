$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$root = Join-Path $repo 'artifacts/power-automate'
$workRoot = Join-Path $root '_work'
$source = Join-Path $root 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.6-Pilot54960-Import.zip'
$version = '1.0.11'
$archive = Join-Path $root "OperationsHub-ProjectPlanningDeploymentNotificationv${version}-TargetDate-Import.zip"
$work = Join-Path $workRoot "ProjectPlanning-v${version}-TargetDate"
$flowName = "Operation - Project Planning Deployment Notification v${version} - TargetDate"
$assetId = [guid]::NewGuid().ToString()
$flowId = [guid]::NewGuid().ToString()
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
function Write-JsonNoBom([object]$Value,[string]$Path,[int]$Depth) {
  [IO.File]::WriteAllText($Path,($Value | ConvertTo-Json -Depth $Depth -Compress),$utf8NoBom)
}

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
  $oldAsset = [string]$fm.flowAssets.assetPaths[0]
  Rename-Item (Join-Path $flowRoot $oldAsset) $assetId
  $fm.flowAssets.assetPaths = @($assetId)
  Write-JsonNoBom $fm $fmPath 50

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
  $actions.Get_rows_V2.inputs.parameters.'$filter' = "TargetDate ge '@{formatDateTime(utcNow(),'yyyy-MM-ddT00:00:00')}' and TargetDate lt '@{formatDateTime(addDays(utcNow(),1),'yyyy-MM-ddT00:00:00')}'"
  $actions.Get_items.runAfter = [ordered]@{ Get_rows_V2 = @('Succeeded') }
  $actions.Get_items.inputs.parameters.'$filter' = ''

  $createFields = [ordered]@{
    'item/Title'="@concat('Task ',items('Apply_to_each_SourceRow')?['ID'],' - ',items('Apply_to_each_SourceRow')?['ProjectName'])"
    'item/NotificationKey'="@concat(items('Apply_to_each_SourceRow')?['ID'],'-current')"
    'item/TaskPlanningID'="@items('Apply_to_each_SourceRow')?['ID']"
    'item/ProjectName'="@items('Apply_to_each_SourceRow')?['ProjectName']"
    'item/Owner'="@items('Apply_to_each_SourceRow')?['Owner']"
    'item/Developer'="@items('Apply_to_each_SourceRow')?['Developer']"
    'item/ProjectManager'="@items('Apply_to_each_SourceRow')?['ProjectManager']"
    'item/TargetYear'="@items('Apply_to_each_SourceRow')?['TargetYear']"
    'item/TargetWeek'="@items('Apply_to_each_SourceRow')?['TargetWeek']"
    'item/TargetDayOfWeek'="@items('Apply_to_each_SourceRow')?['TargetDayOfWeek']"
    'item/TargetDay'="@items('Apply_to_each_SourceRow')?['TargetDay']"
    'item/TargetDate'="@items('Apply_to_each_SourceRow')?['TargetDate']"
    'item/SubmitDate'="@items('Apply_to_each_SourceRow')?['SubmitDate']"
    'item/Status'="@items('Apply_to_each_SourceRow')?['Status']"
    'item/SourceStatus'="@items('Apply_to_each_SourceRow')?['Status']"
    'item/SourceLastModified'="@items('Apply_to_each_SourceRow')?['LastModifiedDate']"
    'item/PreviousSourceStatus'="@outputs('Compose_PreviousStatus')"
    'item/SourceSnapshotJson'="@string(items('Apply_to_each_SourceRow'))"
    'item/LastAttemptAt'='@utcNow()'
    'item/FlowRunId'="@workflow().run.name"
    'item/TeamsStatus'='Baseline'
    'item/LineStatus'='Baseline'
    'item/TransitionKey'="@concat(items('Apply_to_each_SourceRow')?['ID'],'-',outputs('Compose_PreviousStatus'),'-',items('Apply_to_each_SourceRow')?['Status'])"
  }
  $updateFields = [ordered]@{}
  foreach ($k in $createFields.Keys) { $updateFields[$k] = $createFields[$k] }
  $create = [ordered]@{ runAfter=@{}; type='OpenApiConnection'; inputs=[ordered]@{host=[ordered]@{connectionName='shared_sharepointonline';operationId='PostItem';apiId='/providers/Microsoft.PowerApps/apis/shared_sharepointonline'};parameters=[ordered]@{dataset='https://buzzebees.sharepoint.com/sites/ADOAuto-Approve';table='Project Planning Deployment Notifications'}} }
  foreach ($k in $createFields.Keys) { $create.inputs.parameters[$k] = $createFields[$k] }
  $update = [ordered]@{ runAfter=@{}; type='OpenApiConnection'; inputs=[ordered]@{host=[ordered]@{connectionName='shared_sharepointonline';operationId='PatchItem';apiId='/providers/Microsoft.PowerApps/apis/shared_sharepointonline'};parameters=[ordered]@{dataset='https://buzzebees.sharepoint.com/sites/ADOAuto-Approve';table='Project Planning Deployment Notifications';id="@first(body('Filter_array_SourceLog'))?['ID']"}} }
  foreach ($k in $updateFields.Keys) { $update.inputs.parameters[$k] = $updateFields[$k] }

  $actions['Apply_to_each_SourceRow'] = [ordered]@{ runAfter=@{Get_items=@('Succeeded')}; type='Foreach'; foreach="@body('Get_rows_V2')?['value']"; actions=[ordered]@{
    'Filter_array_SourceLog'=[ordered]@{runAfter=@{};type='Query';inputs=[ordered]@{from="@body('Get_items')?['value']";where="@equals(item()?['TaskPlanningID'],items('Apply_to_each_SourceRow')?['ID'])"}}
    'Compose_PreviousStatus'=[ordered]@{runAfter=@{Filter_array_SourceLog=@('Succeeded')};type='Compose';inputs="@if(greater(length(body('Filter_array_SourceLog')),0),first(body('Filter_array_SourceLog'))?['SourceStatus'],null)"}
    'Condition_ExistingLog'=[ordered]@{runAfter=@{Compose_PreviousStatus=@('Succeeded')};type='If';expression=[ordered]@{greater=@("@length(body('Filter_array_SourceLog'))",0)};actions=[ordered]@{
      'Update_item'=$update
      'Condition_ApprovedTransition'=[ordered]@{runAfter=@{Update_item=@('Succeeded')};type='If';expression=[ordered]@{and=@("@equals(outputs('Compose_PreviousStatus'),400)","@equals(items('Apply_to_each_SourceRow')?['Status'],410)")};actions=[ordered]@{
        'Compose_NotificationCandidate'=[ordered]@{runAfter=@{};type='Compose';inputs=[ordered]@{TaskPlanningID="@items('Apply_to_each_SourceRow')?['ID']";ProjectName="@items('Apply_to_each_SourceRow')?['ProjectName']";PreviousStatus="@outputs('Compose_PreviousStatus')";CurrentStatus="@items('Apply_to_each_SourceRow')?['Status']";TeamsAndLine='Pending'}}}
      };else=[ordered]@{actions=[ordered]@{Compose_NoNotification=[ordered]@{runAfter=@{};type='Compose';inputs='No 400 to 410 transition'}}}}
    };else=[ordered]@{actions=[ordered]@{Create_item=$create;Compose_Baseline=[ordered]@{runAfter=@{Create_item=@('Succeeded')};type='Compose';inputs='Baseline stored; notification skipped'}}}
  }}
  $w.actions = $actions
  Write-JsonNoBom $wrapper $defPath 100

  $manifestPath = Join-Path $pkg 'manifest.json'; $m = Get-Content $manifestPath -Raw | ConvertFrom-Json
  $m.details.displayName = "OperationsHub-ProjectPlanningDeploymentNotificationv${version}-TargetDate-Import"
  $m.details.description = 'TargetDate daily scope: store full SQL rows in SharePoint, upsert by TaskPlanningID, evaluate 400-to-410 transition, and prepare Teams/LINE notification candidate. Teams/LINE send actions remain pending connector mapping.'
  $m.details.createdTime = [DateTime]::UtcNow.ToString('o'); $m.details.packageTelemetryId = [guid]::NewGuid().ToString()
  $resource = $m.resources.PSObject.Properties[$oldAsset].Value; $m.resources.PSObject.Properties.Remove($oldAsset)
  $resource.details.displayName = $flowName; $m.resources | Add-Member -NotePropertyName $assetId -NotePropertyValue $resource -Force
  Write-JsonNoBom $m $manifestPath 70
  $tempArchive = "$archive.tmp"
  $outZip = [IO.Compression.ZipFile]::Open($tempArchive,[IO.Compression.ZipArchiveMode]::Create)
  try {
    Get-ChildItem -LiteralPath $pkg -Recurse -File | ForEach-Object {
      $relative = $_.FullName.Substring($pkg.Length + 1).Replace('\','/')
      [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($outZip,$_.FullName,$relative,[IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
  } finally { $outZip.Dispose() }
  Move-Item -LiteralPath $tempArchive -Destination $archive

  $z=[IO.Compression.ZipFile]::OpenRead($archive); try { $entries=@($z.Entries|% FullName); $definitionEntry = "Microsoft.Flow/flows/$assetId/definition.json"; if (!$entries.Contains('manifest.json') -or !$entries.Contains($definitionEntry)) { throw 'ZIP verification failed.' }; $json=@($z.Entries|? {$_.FullName -like '*.json'}|% { $r=[IO.StreamReader]::new($_.Open()); try {$r.ReadToEnd()} finally {$r.Dispose()} }); if (($json -join "`n") -match '(?i)password|pwd=|user id=|username') { throw 'Credential material detected.' } } finally {$z.Dispose()}
  Write-Output $archive
} finally { if (Test-Path $work) { Remove-Item $work -Recurse -Force } }
