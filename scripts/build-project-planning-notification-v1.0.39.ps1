$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$srcZip = Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.35.zip'
$work = Join-Path $root 'artifacts\power-automate\_work\project-planning-v1.0.39'
$outZip = Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.39.zip'
$newId = '6f9d4d64-0f31-4b55-9ec7-7e31c9a3c139'
$oldId = '2fb9bed9-a87c-47db-866b-25147829f6e5'

Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $outZip -Force -ErrorAction SilentlyContinue
Expand-Archive -LiteralPath $srcZip -DestinationPath $work -Force

$rootPath = Join-Path $work 'manifest.json'
$flowManifestPath = Join-Path $work 'Microsoft.Flow\flows\manifest.json'
$oldDir = Join-Path $work ("Microsoft.Flow\flows\{0}" -f $oldId)
$newDir = Join-Path $work ("Microsoft.Flow\flows\{0}" -f $newId)
Rename-Item -LiteralPath $oldDir -NewName $newId

$rootManifest = Get-Content -Raw $rootPath | ConvertFrom-Json
$rootManifest.details.displayName = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.39'
$resource = $rootManifest.resources.PSObject.Properties[$oldId].Value
$rootManifest.resources.PSObject.Properties.Remove($oldId)
$resource.details.displayName = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.39'
$rootManifest.resources | Add-Member -NotePropertyName $newId -NotePropertyValue $resource
$rootManifest | ConvertTo-Json -Depth 30 -Compress | Set-Content -LiteralPath $rootPath -Encoding UTF8

$flowManifest = Get-Content -Raw $flowManifestPath | ConvertFrom-Json
$flowManifest.flowAssets.assetPaths[0] = $newId
$flowManifest | ConvertTo-Json -Depth 10 -Compress | Set-Content -LiteralPath $flowManifestPath -Encoding UTF8

$definitionPath = Join-Path $newDir 'definition.json'
$definition = Get-Content -Raw $definitionPath | ConvertFrom-Json
$definition.name = $newId
$definition.id = "/providers/Microsoft.Flow/flows/$newId"
$definition.properties.displayName = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.39'
$definition.properties.definition.contentVersion = '1.0.39'
$update = $definition.properties.definition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Update_item
$p = $update.inputs.parameters
$p | Add-Member -NotePropertyName 'item/PreviousSourceStatus' -NotePropertyValue "@first(body('Get_items_for_row')?['value'])?['SourceStatus']" -Force
$p | Add-Member -NotePropertyName 'item/TransitionKey' -NotePropertyValue "@if(and(equals(first(body('Get_items_for_row')?['value'])?['SourceStatus'],400),equals(item()?['Status'],410)),concat(string(item()?['ID']),'-400-410-',formatDateTime(utcNow(),'yyyyMMddHHmmss')),first(body('Get_items_for_row')?['value'])?['TransitionKey'])" -Force
$definition | ConvertTo-Json -Depth 80 -Compress | Set-Content -LiteralPath $definitionPath -Encoding UTF8

Compress-Archive -Path (Join-Path $work '*') -DestinationPath $outZip -Force
Write-Output $outZip
