$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$src = Join-Path $root 'artifacts/power-automate/_work/teams-v1.0.49'
$work = Join-Path $root 'artifacts/power-automate/_work/teams-v1.0.50'
$out = Join-Path $root 'artifacts/power-automate/OperationsHub-ProjectPlanningDeploymentNotificationv1.0.50-Teams55160-SharePoint-Import.zip'

if (Test-Path $work) { Remove-Item -LiteralPath $work -Recurse -Force }
Copy-Item -LiteralPath $src -Destination $work -Recurse

$flowDir = Join-Path $work 'Microsoft.Flow/flows/9c8db42f-fe77-4c10-a7ef-4fbccf864e9c'
$flowPath = Join-Path $flowDir 'definition.json'
$flow = Get-Content -LiteralPath $flowPath -Raw | ConvertFrom-Json
$flow.properties.displayName = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.50-Teams55160-SharePoint'
$flow.properties.definition.contentVersion = '1.0.50.0'

$shareAction = [ordered]@{
  type = 'OpenApiConnection'
  inputs = [ordered]@{
    parameters = [ordered]@{
      dataset = 'https://buzzebees.sharepoint.com/sites/ADOAuto-Approve'
      table = '98d7804e-468b-482d-9356-ff29d6095dd3'
      '$filter' = 'TaskPlanningID eq 55160'
      '$top' = 1
    }
    host = [ordered]@{
      apiId = '/providers/Microsoft.PowerApps/apis/shared_sharepointonline'
      connectionName = 'shared_sharepointonline'
      operationId = 'GetItems'
    }
    authentication = "@parameters('$authentication')"
  }
  runAfter = [ordered]@{}
}
$actions = [ordered]@{}
foreach ($p in $flow.properties.definition.actions.PSObject.Properties) {
  if ($p.Name -eq 'Post_Teams_Test_55160') { $actions['Get_items_55160'] = $shareAction }
  $actions[$p.Name] = $p.Value
}
$flow.properties.definition.actions = $actions
$teams = $flow.properties.definition.actions.Post_Teams_Test_55160
$teams.runAfter = [ordered]@{ Get_items_55160 = @('Succeeded') }
$teams.inputs.parameters.'body/messageBody' = "<p>&#128226; <b>Notification From Deployment Team</b><br><br>&#128640; <b>Deploy Type :</b> @{if(startsWith(toLower(trim(coalesce(first(body('Get_items_55160')?['value'])?['ProjectName'],''))),'script'),'Deploy Scripts Devops','Deploy Code')}<br>&#128196; <b>Type Action:</b> Deploy completed<br>&#128196; <b>Task ID :</b> @{first(body('Get_items_55160')?['value'])?['TaskPlanningID']}<br>&#128203; <b>Project Name :</b> @{first(body('Get_items_55160')?['value'])?['ProjectName']}<br>&#128100; <b>Submitted by:</b> @{coalesce(first(body('Get_items_55160')?['value'])?['LastModifiedBy'],first(body('Get_items_55160')?['value'])?['CreatedBy'],'it-support@buzzebees.com')}<br>&#9200; <b>Submitted at:</b> @{formatDateTime(convertTimeZone(coalesce(first(body('Get_items_55160')?['value'])?['LastModifiedDate'],first(body('Get_items_55160')?['value'])?['CreatedDate'],utcNow()),'UTC','SE Asia Standard Time'),'dddd, MMMM d, yyyy h:mm:ss tt')}<br><br>&#9888; <b>Please perform testing after deploying to production</b> &#9888;<br>Thanks.<br>CM</p>"
$flow.properties.connectionReferences | Add-Member -NotePropertyName shared_sharepointonline -NotePropertyValue ([pscustomobject]@{ connectionName='51b3690b-32c3-45ee-bfe1-48e48e2d0db7'; source='Embedded'; id='/providers/Microsoft.PowerApps/apis/shared_sharepointonline'; tier='NotSpecified'; apiName='sharepointonline'; isProcessSimpleApiReferenceAlreadyDone=$false })
$flow | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath $flowPath -Encoding UTF8

$manifestPath = Join-Path $work 'manifest.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$manifest.details.displayName = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.50-Teams55160-SharePoint'
$manifest.details.description = 'Teams controlled test for Task 55160. Reads TaskPlanningID and ProjectName from SharePoint before sending the formatted notification. SQL, LINE, and automatic production processing are excluded.'
$manifest.details.createdTime = '2026-12-04T00:00:00.000Z'
$flowResource = $manifest.resources.'9c8db42f-fe77-4c10-a7ef-4fbccf864e9c'
$flowResource.details.displayName = $manifest.details.displayName
$flowResource.dependsOn = @('594d160d-2ee5-4065-9103-ace2b5295371','ca88fa68-e066-4c91-aab6-4c8021ac3295','0d2b35a5-d007-4f43-9675-c117c2b07c88','51b3690b-32c3-45ee-bfe1-48e48e2d0db7')
$manifest.resources | Add-Member -NotePropertyName '0d2b35a5-d007-4f43-9675-c117c2b07c88' -NotePropertyValue ([pscustomobject]@{ id='/providers/Microsoft.PowerApps/apis/shared_sharepointonline'; name='shared_sharepointonline'; type='Microsoft.PowerApps/apis'; suggestedCreationType='Existing'; details=[pscustomobject]@{ displayName='SharePoint'; iconUri='https://static.powerapps.com/resource/ppcr/releases/v1.0.1826/1.0.1826.4868/sharepointonline/icon.png' }; configurableBy='System'; hierarchy='Child'; dependsOn=@() })
$manifest.resources | Add-Member -NotePropertyName '51b3690b-32c3-45ee-bfe1-48e48e2d0db7' -NotePropertyValue ([pscustomobject]@{ type='Microsoft.PowerApps/apis/connections'; suggestedCreationType='Existing'; creationType='Existing'; details=[pscustomobject]@{ displayName='it-support@buzzebees.com'; iconUri='https://static.powerapps.com/resource/ppcr/releases/v1.0.1826/1.0.1826.4868/sharepointonline/icon.png' }; configurableBy='User'; hierarchy='Child'; dependsOn=@('0d2b35a5-d007-4f43-9675-c117c2b07c88') })
$manifest | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath $manifestPath -Encoding UTF8

$apisMapPath = Join-Path $flowDir 'apisMap.json'
$apisMap = Get-Content -LiteralPath $apisMapPath -Raw | ConvertFrom-Json
$apisMap | Add-Member -NotePropertyName 'shared_sharepointonline' -NotePropertyValue '0d2b35a5-d007-4f43-9675-c117c2b07c88'
$apisMap | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $apisMapPath -Encoding UTF8

$connectionsMapPath = Join-Path $flowDir 'connectionsMap.json'
$connectionsMap = Get-Content -LiteralPath $connectionsMapPath -Raw | ConvertFrom-Json
$connectionsMap | Add-Member -NotePropertyName 'shared_sharepointonline' -NotePropertyValue '51b3690b-32c3-45ee-bfe1-48e48e2d0db7'
$connectionsMap | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $connectionsMapPath -Encoding UTF8

if (Test-Path $out) { throw "Output already exists: $out" }
Compress-Archive -Path (Join-Path $work '*') -DestinationPath $out -CompressionLevel Optimal
Write-Output $out
