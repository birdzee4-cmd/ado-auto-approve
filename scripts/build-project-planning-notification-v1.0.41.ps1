$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$src=Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.40.zip'
$work=Join-Path $root 'artifacts\power-automate\_work\project-planning-v1.0.41'
$out=Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.41-Import.zip'
$oldId='9d4a2c41-2f0b-4d1d-9d4e-5c9b7f612a40'
$newId='b6e2f5a1-7f31-4b67-9d90-1e7b1f0e4101'
$historyList='520ebba2-0d9c-412c-a742-9b0c0359f4fd'

Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $out -Force -ErrorAction SilentlyContinue
Expand-Archive $src $work -Force
$oldDir=Join-Path $work "Microsoft.Flow\flows\$oldId"
$newDir=Join-Path $work "Microsoft.Flow\flows\$newId"
Rename-Item $oldDir $newId

function Save-Utf8NoBom([string]$path,[object]$value) {
  [IO.File]::WriteAllText($path,($value | ConvertTo-Json -Depth 100 -Compress),(New-Object Text.UTF8Encoding($false)))
}
function Replace-Text([string]$path,[string]$from,[string]$to) {
  $text=[IO.File]::ReadAllText($path)
  if(!$text.Contains($from)){ throw "Missing replacement text in $path" }
  [IO.File]::WriteAllText($path,$text.Replace($from,$to),(New-Object Text.UTF8Encoding($false)))
}

$manifestPath=Join-Path $work 'manifest.json'
Replace-Text $manifestPath 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.40' 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.41'
Replace-Text $manifestPath $oldId $newId
$flowManifest=Join-Path $work 'Microsoft.Flow\flows\manifest.json'
Replace-Text $flowManifest $oldId $newId
$definitionPath=Join-Path $newDir 'definition.json'
$definition=Get-Content $definitionPath -Raw | ConvertFrom-Json
$definition.name=$newId
$definition.id="/providers/Microsoft.Flow/flows/$newId"
$definition.properties.displayName='OperationsHub-ProjectPlanningDeploymentNotificationv1.0.41'
$definition.properties.definition.contentVersion='1.0.41'

$actions=$definition.properties.definition.actions
$sourceItem=$actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists
$historyAction=@'
{
  "runAfter": {},
  "type": "OpenApiConnection",
  "inputs": {
    "host": { "apiId": "/providers/Microsoft.PowerApps/apis/shared_sharepointonline", "connectionName": "shared_sharepointonline", "operationId": "PostItem" },
    "parameters": {
      "dataset": "https://buzzebees.sharepoint.com/sites/ADOAuto-Approve",
      "table": "520ebba2-0d9c-412c-a742-9b0c0359f4fd",
      "item/Title": "@concat('Task - ', string(item()?['ID']), ' status ', string(first(body('Get_items_for_row')?['value'])?['SourceStatus']), ' to ', string(item()?['Status']))",
      "item/TaskPlanningID": "@item()?['ID']",
      "item/PreviousStatus": "@first(body('Get_items_for_row')?['value'])?['SourceStatus']",
      "item/CurrentStatus": "@item()?['Status']",
      "item/ChangedAt": "@formatDateTime(utcNow(),'yyyy-MM-ddTHH:mm:ssZ')",
      "item/TransitionKey": "@concat(string(item()?['ID']), '-', string(first(body('Get_items_for_row')?['value'])?['SourceStatus']), '-', string(item()?['Status']), '-', formatDateTime(utcNow(),'yyyyMMddHHmmss'))",
      "item/FlowRunId": "@workflow()?['run']?['name']",
      "item/ProjectName": "@item()?['ProjectName']"
    },
    "authentication": "@parameters('')"
  }
}
'@ | ConvertFrom-Json
$changed=[PSCustomObject]@{
  runAfter=@{}
  type='If'
  expression=@{ not=@( "@equals(first(body('Get_items_for_row')?['value'])?['SourceStatus'], item()?['Status'])" ) }
  actions=@{ Create_Status_History=$historyAction }
  else=@{ actions=@{} }
}
$sourceItem.actions | Add-Member -NotePropertyName Condition_StatusChanged -NotePropertyValue $changed
Save-Utf8NoBom $definitionPath $definition

Compress-Archive (Join-Path $work '*') $out -Force
Write-Output $out
