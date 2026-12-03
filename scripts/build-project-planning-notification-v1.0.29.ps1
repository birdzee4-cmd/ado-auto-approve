$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$artifacts = Join-Path $root 'artifacts/power-automate'
$workRoot = Join-Path $artifacts '_work'
$source = Join-Path $artifacts 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.28.zip'
$version = '1.0.34'
$name = "OperationsHub-ProjectPlanningDeploymentNotificationv$version"
$archive = Join-Path $artifacts "$name.zip"
$work = Join-Path $workRoot "project-planning-v$version"
$template = Join-Path $work 'template'
$package = Join-Path $work 'package'

if (Test-Path $archive) { throw "Refusing to overwrite $archive" }
New-Item -ItemType Directory -Force -Path $workRoot | Out-Null
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
New-Item -ItemType Directory -Path $work | Out-Null

$sqlFields = @(
  'ProjectName','Owner','SubmitDate','TargetDate','TargetYear','TargetWeek','TargetDayOfWeek','TargetDay','IsPrepared','Remark','AdditionalRequiredJson','Priority','Status','CompletedDate','CreatedBy','CreatedDate','LastModifiedBy','LastModifiedDate','DeployType','Developer','ProjectManager','SourceControlNumber','BackupPath','GetType','Description','ReleaseRequestID','VersionNumber','SVNProjectName','Server','BackupCode','ProductionLabel','CheckSize','DeployDocumentLink','StageOneDate','StageTwoDate','StageThreeDate','StageFourDate','ProductionStagingLink','DocumentSourceCode','DocumentCheckAzureProduction','DocumentGetMerge','DocumentCheckInstance','DocumentModule','DocumentPlugin','DocumentCheckTypeMobile','DocumentOther','DocumentTableVersion','BackupFile','Tester','StoreFeature','UserStoryIds','UserStoryHashtag','DocumentReleaseRequestOnlineID','HasDeployLateReasonLog','HasSwapBackReasonLog','EpicWorkItemId'
)
$dateFields = @('SubmitDate','TargetDate','CompletedDate','CreatedDate','LastModifiedDate','StageOneDate','StageTwoDate','StageThreeDate','StageFourDate')
$numberFields = @('TaskPlanningID','TargetYear','TargetWeek','TargetDay','Priority','Status','DeployType','GetType','HasDeployLateReasonLog','HasSwapBackReasonLog')
$boolFields = @('IsPrepared')

try {
  Expand-Archive $source $template
  Copy-Item $template $package -Recurse
  $flowRoot = Join-Path $package 'Microsoft.Flow/flows'
  $fmPath = Join-Path $flowRoot 'manifest.json'
  $fm = Get-Content $fmPath -Raw | ConvertFrom-Json
  $oldId = [string]$fm.flowAssets.assetPaths[0]
  $newId = [guid]::NewGuid().ToString()
  Rename-Item (Join-Path $flowRoot $oldId) $newId
  $fm.flowAssets.assetPaths = @($newId)
  $fm | ConvertTo-Json -Depth 50 -Compress | Set-Content $fmPath -Encoding UTF8

  $asset = Join-Path $flowRoot $newId
  $templateAsset = Join-Path (Join-Path $template 'Microsoft.Flow/flows') $oldId
  $defPath = Join-Path $asset 'definition.json'
  $wrapper = Get-Content $defPath -Raw | ConvertFrom-Json
  $wrapper.name = $newId
  $wrapper.id = "/providers/Microsoft.Flow/flows/$newId"
  $wrapper.properties.displayName = "OperationsHub-ProjectPlanningDeploymentNotificationv$version"
  $d = $wrapper.properties.definition
  $d.contentVersion = $version
  $d.metadata.clientLastModifiedTime = [DateTime]::UtcNow.ToString('o')
  $d.triggers = [ordered]@{ Recurrence = [ordered]@{ recurrence = [ordered]@{ frequency='Day'; interval=1; timeZone='SE Asia Standard Time' }; evaluatedRecurrence = [ordered]@{ frequency='Day'; interval=1; timeZone='SE Asia Standard Time' }; metadata=[ordered]@{ operationMetadataId=([guid]::NewGuid().ToString()) }; type='Recurrence'; runtimeConfiguration=[ordered]@{ concurrency=[ordered]@{ runs=1 } } } }

  function Expr([string]$s) { return "@$s" }
  function MapFields([bool]$includeTitle, [bool]$update) {
    $p = [ordered]@{}
    if ($includeTitle) { $p['item/Title'] = (Expr "concat('Task - ', string(item()?['ID']))") }
    $p['item/NotificationKey'] = (Expr "concat(string(item()?['ID']), '-daily-', formatDateTime(utcNow(),'yyyyMMdd'))")
    $p['item/TaskPlanningID'] = (Expr "item()?['ID']")
    foreach ($f in $sqlFields) {
      if ($f -eq 'ProjectName' -or $f -eq 'Owner' -or $f -eq 'SubmitDate' -or $f -eq 'TargetDate' -or $f -eq 'TargetYear' -or $f -eq 'TargetWeek' -or $f -eq 'TargetDayOfWeek' -or $f -eq 'TargetDay' -or $f -eq 'IsPrepared' -or $f -eq 'Remark' -or $f -eq 'AdditionalRequiredJson' -or $f -eq 'Priority' -or $f -eq 'Status' -or $f -eq 'CompletedDate' -or $f -eq 'CreatedBy' -or $f -eq 'CreatedDate' -or $f -eq 'LastModifiedBy' -or $f -eq 'LastModifiedDate' -or $f -eq 'DeployType' -or $f -eq 'Developer' -or $f -eq 'ProjectManager' -or $f -eq 'SourceControlNumber' -or $f -eq 'BackupPath' -or $f -eq 'GetType' -or $f -eq 'Description' -or $f -eq 'ReleaseRequestID' -or $f -eq 'VersionNumber' -or $f -eq 'SVNProjectName' -or $f -eq 'Server' -or $f -eq 'BackupCode' -or $f -eq 'ProductionLabel' -or $f -eq 'CheckSize' -or $f -eq 'DeployDocumentLink' -or $f -eq 'StageOneDate' -or $f -eq 'StageTwoDate' -or $f -eq 'StageThreeDate' -or $f -eq 'StageFourDate' -or $f -eq 'ProductionStagingLink' -or $f -eq 'DocumentSourceCode' -or $f -eq 'DocumentCheckAzureProduction' -or $f -eq 'DocumentGetMerge' -or $f -eq 'DocumentCheckInstance' -or $f -eq 'DocumentModule' -or $f -eq 'DocumentPlugin' -or $f -eq 'DocumentCheckTypeMobile' -or $f -eq 'DocumentOther' -or $f -eq 'DocumentTableVersion' -or $f -eq 'BackupFile' -or $f -eq 'Tester' -or $f -eq 'StoreFeature' -or $f -eq 'UserStoryIds' -or $f -eq 'UserStoryHashtag' -or $f -eq 'DocumentReleaseRequestOnlineID' -or $f -eq 'HasDeployLateReasonLog' -or $f -eq 'HasSwapBackReasonLog' -or $f -eq 'EpicWorkItemId') {
        if ($dateFields -contains $f) { $p["item/$f"] = (Expr "if(empty(item()?['$f']), null, formatDateTime(item()?['$f'],'yyyy-MM-ddTHH:mm:ssZ'))") }
        else { $p["item/$f"] = (Expr "item()?['$f']") }
      }
    }
    if ($update) {
      $p['item/PreviousSourceStatus'] = (Expr "first(body('Get_items_for_row')?['value'])?['SourceStatus']")
      $p['item/SourceStatus'] = (Expr "item()?['Status']")
      $p['item/SourceLastModified'] = (Expr "if(empty(item()?['LastModifiedDate']), null, formatDateTime(item()?['LastModifiedDate'],'yyyy-MM-ddTHH:mm:ssZ'))")
    } else {
      $p['item/SourceStatus'] = (Expr "item()?['Status']")
      $p['item/TeamsStatus'] = 'Skipped'; $p['item/LineStatus'] = 'Skipped'
      $p['item/SourceLastModified'] = (Expr "if(empty(item()?['LastModifiedDate']), null, formatDateTime(item()?['LastModifiedDate'],'yyyy-MM-ddTHH:mm:ssZ'))")
    }
    return $p
  }
  function Conn([string]$api,[string]$op,[string]$name) { return [ordered]@{ host=[ordered]@{ apiId="/providers/Microsoft.PowerApps/apis/$api"; connectionName=$name; operationId=$op }; parameters=[ordered]@{}; authentication="@parameters('$authentication')" } }
  $site='https://buzzebees.sharepoint.com/sites/ADOAuto-Approve'; $list='98d7804e-468b-482d-9356-ff29d6095dd3'
  $getRows = Conn 'shared_sql' 'GetItems_V2' 'shared_sql'; $getRows.parameters = [ordered]@{ server='mvu0lmvlr5.database.secure.windows.net'; database='stg-sql-buzzebees'; table='dbo.Internal_ProjectPlanning'; '$filter'="TargetDate ge '@{formatDateTime(utcNow(),'yyyy-MM-ddT00:00:00')}' and TargetDate lt '@{formatDateTime(addDays(utcNow(),1),'yyyy-MM-ddT00:00:00')}'" }
  $getRow = Conn 'shared_sharepointonline' 'GetItems' 'shared_sharepointonline'; $getRow.parameters=[ordered]@{ dataset=$site; table=$list; '$filter'="TaskPlanningID eq @{item()?['ID']}" }
  $base = [ordered]@{ runAfter=[ordered]@{}; type='OpenApiConnection'; inputs=$getRow }
  $update = Conn 'shared_sharepointonline' 'PatchItem' 'shared_sharepointonline'; $update.parameters=[ordered]@{ dataset=$site; table=$list; id="@first(body('Get_items_for_row')?['value'])?['ID']" }; (MapFields $false $true).GetEnumerator() | % { $update.parameters[$_.Key]=$_.Value }
  $create = Conn 'shared_sharepointonline' 'PostItem' 'shared_sharepointonline'; $create.parameters=[ordered]@{ dataset=$site; table=$list }; (MapFields $true $false).GetEnumerator() | % { $create.parameters[$_.Key]=$_.Value }
  $loop = [ordered]@{ runAfter=[ordered]@{ Get_rows_V2=@('Succeeded') }; type='Foreach'; foreach="@body('Get_rows_V2')?['value']"; actions=[ordered]@{ Get_items_for_row=$base; Condition_SourceItemExists=[ordered]@{ runAfter=[ordered]@{ Get_items_for_row=@('Succeeded') }; type='If'; expression=[ordered]@{ greater=@("@length(body('Get_items_for_row')?['value'])",0) }; actions=[ordered]@{ Update_item=[ordered]@{ runAfter=[ordered]@{}; type='OpenApiConnection'; inputs=$update } }; else=[ordered]@{ actions=[ordered]@{ Create_item=[ordered]@{ runAfter=[ordered]@{}; type='OpenApiConnection'; inputs=$create } } } } } }
  $d.actions=[ordered]@{ Get_rows_V2=[ordered]@{ runAfter=[ordered]@{}; type='OpenApiConnection'; inputs=$getRows }; Apply_to_each_SourceRow=$loop }
  $wrapper.properties.connectionReferences=[ordered]@{ shared_sql=[ordered]@{ connectionName='shared-sql-19f595b4-0b42-4a66-9529-3634e1a32a47'; source='Embedded'; id='/providers/Microsoft.PowerApps/apis/shared_sql'; tier='NotSpecified'; apiName='sql'; isProcessSimpleApiReferenceConversionAlreadyDone=$false }; shared_sharepointonline=[ordered]@{ connectionName='shared-sharepointonl-3fc17d9c-fa5e-4725-833e-ee4100d49fd6'; source='Embedded'; id='/providers/Microsoft.PowerApps/apis/shared_sharepointonline'; tier='NotSpecified'; apiName='sharepointonline'; isProcessSimpleApiReferenceConversionAlreadyDone=$false } }
  $wrapper | ConvertTo-Json -Depth 100 -Compress | Set-Content $defPath -Encoding UTF8
  # Preserve the source package's API/connection maps. Empty maps make the
  # classic Power Automate package importer reject the flow as malformed.
  Copy-Item -LiteralPath (Join-Path $templateAsset 'apisMap.json') -Destination (Join-Path $asset 'apisMap.json') -Force
  Copy-Item -LiteralPath (Join-Path $templateAsset 'connectionsMap.json') -Destination (Join-Path $asset 'connectionsMap.json') -Force

  $pmPath=Join-Path $package 'manifest.json'; $pm=Get-Content $pmPath -Raw|ConvertFrom-Json; $pm.details.displayName=$name; $pm.details.description='Daily TargetDate full-row SQL snapshot to SharePoint with TaskPlanningID upsert and 400-to-410 evaluation scaffold. Teams and LINE actions remain disabled until connector mapping.'; $pm.details.createdTime=[DateTime]::UtcNow.ToString('o'); $pm.details.packageTelemetryId=[guid]::NewGuid().ToString()
  $oldResource=$pm.resources.$oldId; $pm.resources.PSObject.Properties.Remove($oldId)
  $deps=@($pm.resources.PSObject.Properties | ?{$_.Value.type -eq 'Microsoft.PowerApps/apis' -or $_.Value.type -eq 'Microsoft.PowerApps/apis/connections'} | %{$_.Name})
  $pm.resources | Add-Member -NotePropertyName $newId -NotePropertyValue ([pscustomobject]@{ type='Microsoft.Flow/flows'; suggestedCreationType='Update'; creationType='Existing, New, Update'; details=[pscustomobject]@{ displayName=$wrapper.properties.displayName }; configurableBy='User'; hierarchy='Root'; dependsOn=$deps })
  $pm|ConvertTo-Json -Depth 50 -Compress|Set-Content $pmPath -Encoding UTF8
  [IO.Compression.ZipFile]::CreateFromDirectory($package,$archive,[IO.Compression.CompressionLevel]::Optimal,$false)
  Write-Output "Created $archive"
} finally { if(Test-Path $work){Remove-Item $work -Recurse -Force} }
