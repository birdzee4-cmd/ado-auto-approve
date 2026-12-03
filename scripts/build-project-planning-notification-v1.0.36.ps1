$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$artifacts = Join-Path $root 'artifacts/power-automate'
$workRoot = Join-Path $artifacts '_work'
$source = Join-Path $artifacts 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.35.zip'
$version = '1.0.36'
$name = "OperationsHub-ProjectPlanningDeploymentNotificationv$version"
$archive = Join-Path $artifacts "$name.zip"
$work = Join-Path $workRoot "project-planning-v$version"

if (Test-Path $archive) { throw "Refusing to overwrite $archive" }
New-Item -ItemType Directory -Force -Path $workRoot | Out-Null
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
New-Item -ItemType Directory -Force -Path $work | Out-Null
$template = Join-Path $work 'template'; $package = Join-Path $work 'package'
Expand-Archive -LiteralPath $source -DestinationPath $template
Copy-Item -LiteralPath $template -Destination $package -Recurse

$flowRoot = Join-Path $package 'Microsoft.Flow/flows'
$manifestPath = Join-Path $flowRoot 'manifest.json'
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
$oldId = [string]$manifest.flowAssets.assetPaths[0]; $newId = [guid]::NewGuid().ToString()
Rename-Item (Join-Path $flowRoot $oldId) $newId
$manifest.flowAssets.assetPaths = @($newId)
$manifest | ConvertTo-Json -Depth 50 -Compress | Set-Content $manifestPath -Encoding UTF8
$asset = Join-Path $flowRoot $newId
$oldAsset = Join-Path (Join-Path $template 'Microsoft.Flow/flows') $oldId

function E([string]$s) { "@$s" }
$sqlFields = @('ProjectName','Owner','SubmitDate','TargetDate','TargetYear','TargetWeek','TargetDayOfWeek','TargetDay','IsPrepared','Remark','AdditionalRequiredJson','Priority','Status','CompletedDate','CreatedBy','CreatedDate','LastModifiedBy','LastModifiedDate','DeployType','Developer','ProjectManager','SourceControlNumber','BackupPath','GetType','Description','ReleaseRequestID','VersionNumber','SVNProjectName','Server','BackupCode','ProductionLabel','CheckSize','DeployDocumentLink','StageOneDate','StageTwoDate','StageThreeDate','StageFourDate','ProductionStagingLink','DocumentSourceCode','DocumentCheckAzureProduction','DocumentGetMerge','DocumentCheckInstance','DocumentModule','DocumentPlugin','DocumentCheckTypeMobile','DocumentOther','DocumentTableVersion','BackupFile','Tester','StoreFeature','UserStoryIds','UserStoryHashtag','DocumentReleaseRequestOnlineID','HasDeployLateReasonLog','HasSwapBackReasonLog','EpicWorkItemId')
$dateFields = @('SubmitDate','TargetDate','CompletedDate','CreatedDate','LastModifiedDate','StageOneDate','StageTwoDate','StageThreeDate','StageFourDate')
function Conn([string]$api,[string]$op,[string]$name) { [ordered]@{ host=[ordered]@{apiId="/providers/Microsoft.PowerApps/apis/$api";connectionName=$name;operationId=$op}; parameters=[ordered]@{}; authentication="@parameters('$authentication')" } }
function FieldValue([string]$f) { if ($dateFields -contains $f) { E "if(empty(item()?['$f']), null, formatDateTime(item()?['$f'],'yyyy-MM-ddTHH:mm:ssZ'))" } else { E "item()?['$f']" } }
function MapFields([bool]$title,[bool]$update) {
  $m=[ordered]@{}
  if($title){$m['item/Title']=E "concat('Task - ', string(item()?['ID']))"}
  $m['item/NotificationKey']=E "concat(string(item()?['ID']), '-daily-', formatDateTime(utcNow(),'yyyyMMdd'))"
  $m['item/TaskPlanningID']=E "item()?['ID']"
  foreach($f in $sqlFields){$m["item/$f"]=FieldValue $f}
  if($update){$m['item/PreviousSourceStatus']=E "first(body('Get_items_for_row')?['value'])?['SourceStatus']"}
  $m['item/SourceStatus']=E "item()?['Status']"
  $m['item/SourceLastModified']=E "if(empty(item()?['LastModifiedDate']), null, formatDateTime(item()?['LastModifiedDate'],'yyyy-MM-ddTHH:mm:ssZ'))"
  if(!$update){$m['item/TeamsStatus']='Skipped';$m['item/LineStatus']='Skipped'}
  $m
}

$defPath=Join-Path $asset 'definition.json'; $wrapper=Get-Content $defPath -Raw|ConvertFrom-Json
$wrapper.name=$newId; $wrapper.id="/providers/Microsoft.Flow/flows/$newId"; $wrapper.properties.displayName=$name
$d=$wrapper.properties.definition; $d.contentVersion=$version; $d.metadata.clientLastModifiedTime=[DateTime]::UtcNow.ToString('o')
$d.triggers=[ordered]@{Recurrence=[ordered]@{recurrence=[ordered]@{frequency='Day';interval=1;timeZone='SE Asia Standard Time'};evaluatedRecurrence=[ordered]@{frequency='Day';interval=1;timeZone='SE Asia Standard Time'};metadata=[ordered]@{operationMetadataId=([guid]::NewGuid().ToString())};type='Recurrence';runtimeConfiguration=[ordered]@{concurrency=[ordered]@{runs=1}}}}
$site='https://buzzebees.sharepoint.com/sites/ADOAuto-Approve';$list='98d7804e-468b-482d-9356-ff29d6095dd3'
$rows=Conn 'shared_sql' 'GetItems_V2' 'shared_sql';$rows.parameters=[ordered]@{server='mvu0lmvlr5.database.secure.windows.net';database='stg-sql-buzzebees';table='dbo.Internal_ProjectPlanning';'$filter'="TargetDate ge '@{formatDateTime(utcNow(),'yyyy-MM-ddT00:00:00')}' and TargetDate lt '@{formatDateTime(addDays(utcNow(),1),'yyyy-MM-ddT00:00:00')}'"}
$lookup=Conn 'shared_sharepointonline' 'GetItems' 'shared_sharepointonline';$lookup.parameters=[ordered]@{dataset=$site;table=$list;'$filter'="TaskPlanningID eq @{item()?['ID']}"}
$get=[ordered]@{runAfter=[ordered]@{};type='OpenApiConnection';inputs=$lookup}
$upd=Conn 'shared_sharepointonline' 'PatchItem' 'shared_sharepointonline';$upd.parameters=[ordered]@{dataset=$site;table=$list;id="@first(body('Get_items_for_row')?['value'])?['ID']"};(MapFields $false $true).GetEnumerator()|%{$upd.parameters[$_.Key]=$_.Value}
$crt=Conn 'shared_sharepointonline' 'PostItem' 'shared_sharepointonline';$crt.parameters=[ordered]@{dataset=$site;table=$list};(MapFields $true $false).GetEnumerator()|%{$crt.parameters[$_.Key]=$_.Value}
$exists=[ordered]@{runAfter=[ordered]@{Get_items_for_row=@('Succeeded')};type='If';expression=[ordered]@{greater=@("@length(body('Get_items_for_row')?['value'])",0)};actions=[ordered]@{Update_item=[ordered]@{runAfter=[ordered]@{};type='OpenApiConnection';inputs=$upd}};else=[ordered]@{actions=[ordered]@{Create_item=[ordered]@{runAfter=[ordered]@{};type='OpenApiConnection';inputs=$crt}}}}
$loop=[ordered]@{runAfter=[ordered]@{Get_rows_V2=@('Succeeded')};type='Foreach';foreach="@body('Get_rows_V2')?['value']";actions=[ordered]@{Get_items_for_row=$get;Condition_SourceItemExists=$exists}}
$d.actions=[ordered]@{Get_rows_V2=[ordered]@{runAfter=[ordered]@{};type='OpenApiConnection';inputs=$rows};Apply_to_each_SourceRow=$loop}
$wrapper.properties.connectionReferences=[ordered]@{shared_sql=[ordered]@{connectionName='shared-sql-19f595b4-0b42-4a66-9529-3634e1a32a47';source='Embedded';id='/providers/Microsoft.PowerApps/apis/shared_sql';tier='NotSpecified';apiName='sql';isProcessSimpleApiReferenceConversionAlreadyDone=$false};shared_sharepointonline=[ordered]@{connectionName='shared-sharepointonl-3fc17d9c-fa5e-4725-833e-ee4100d49fd6';source='Embedded';id='/providers/Microsoft.PowerApps/apis/shared_sharepointonline';tier='NotSpecified';apiName='sharepointonline';isProcessSimpleApiReferenceConversionAlreadyDone=$false}}
$wrapper|ConvertTo-Json -Depth 100 -Compress|Set-Content $defPath -Encoding UTF8
Copy-Item (Join-Path $oldAsset 'apisMap.json') (Join-Path $asset 'apisMap.json') -Force;Copy-Item (Join-Path $oldAsset 'connectionsMap.json') (Join-Path $asset 'connectionsMap.json') -Force
$pmPath=Join-Path $package 'manifest.json';$pm=Get-Content $pmPath -Raw|ConvertFrom-Json;$pm.details.displayName=$name;$pm.details.description='Daily TargetDate full SQL row to SharePoint, TaskPlanningID upsert, no SourceSnapshotJson mapping. Notification transition scaffold retained for next connector phase.';$pm.details.createdTime=[DateTime]::UtcNow.ToString('o');$pm.details.packageTelemetryId=[guid]::NewGuid().ToString();$pm.resources.PSObject.Properties.Remove($oldId);$deps=@($pm.resources.PSObject.Properties|?{$_.Value.type -like 'Microsoft.PowerApps/apis*'}|%{$_.Name});$pm.resources|Add-Member -NotePropertyName $newId -NotePropertyValue ([pscustomobject]@{type='Microsoft.Flow/flows';suggestedCreationType='Update';creationType='Existing, New, Update';details=[pscustomobject]@{displayName=$name};configurableBy='User';hierarchy='Root';dependsOn=$deps});$pm|ConvertTo-Json -Depth 50 -Compress|Set-Content $pmPath -Encoding UTF8
[IO.Compression.ZipFile]::CreateFromDirectory($package,$archive,[IO.Compression.CompressionLevel]::Optimal,$false);Write-Output "Created $archive"
Remove-Item $work -Recurse -Force
