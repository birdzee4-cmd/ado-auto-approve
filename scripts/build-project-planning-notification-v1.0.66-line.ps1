$ErrorActionPreference = 'Stop'

$root = (Get-Location).Path
$src = Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.65-Production-Import.zip'
$work = Join-Path $root 'artifacts\power-automate\_work\project-planning-v1.0.66-line'
$out = Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.66-LINE-Import.zip'
$oldId = '162f4667-81d8-43fb-bf4c-eb51017c9ef3'
$newId = '9e7c1b42-3a8d-4f65-b2c1-7d9e5a104266'

if (-not (Test-Path $src)) { throw "Source package not found: $src" }
if (Test-Path $out) { throw "Refusing to overwrite existing package: $out" }
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive $src $work -Force

$oldDir = Join-Path $work "Microsoft.Flow\flows\$oldId"
$newDir = Join-Path $work "Microsoft.Flow\flows\$newId"
Rename-Item $oldDir $newId

function Replace-Text([string]$path, [string]$from, [string]$to) {
  if ($from -eq $to) { return }
  $text = [IO.File]::ReadAllText($path)
  if (-not $text.Contains($from)) { throw "Missing replacement text in ${path}: ${from}" }
  [IO.File]::WriteAllText($path, $text.Replace($from, $to), (New-Object Text.UTF8Encoding($false)))
}

$manifestPath = Join-Path $work 'manifest.json'
Replace-Text $manifestPath $oldId $newId
Replace-Text $manifestPath 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.65-Production' 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.66-LINE'
$flowManifest = Join-Path $work 'Microsoft.Flow\flows\manifest.json'
Replace-Text $flowManifest $oldId $newId

$definitionPath = Join-Path $newDir 'definition.json'
$definition = Get-Content $definitionPath -Raw | ConvertFrom-Json
$definition.name = $newId
$definition.id = "/providers/Microsoft.Flow/flows/$newId"
$definition.properties.displayName = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.66-LINE'
$definition.properties.definition.contentVersion = '1.0.66'
$parameters = $definition.properties.definition.parameters
$parameters | Add-Member -MemberType NoteProperty -Name lineNotificationEndpoint -Value ([pscustomobject]@{ defaultValue='https://mango-wave-09cff3700.7.azurestaticapps.net/api/project-planning-line-notification'; type='String' }) -Force
$parameters | Add-Member -MemberType NoteProperty -Name lineNotificationFlowToken -Value ([pscustomobject]@{ defaultValue='__SET_TO_PROJECT_PLANNING_NOTIFICATION_FLOW_TOKEN__'; type='SecureString' }) -Force

$notify = $definition.properties.definition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210
$actions = $notify.actions
$teamsName = 'Post_message_in_a_chat_or_channel'
if (-not $actions.psobject.Properties.Name.Contains($teamsName)) { throw "Teams action not found: $teamsName" }

function Action([string]$type, $inputs, $runAfter) {
  return [pscustomobject]@{ runAfter=$runAfter; type=$type; inputs=$inputs }
}
function OpenApiInputs($parameters, $hostConfig) {
  return [pscustomobject]@{ parameters=$parameters; host=$hostConfig; authentication="@parameters('$authentication')" }
}
function Add-Prop($obj, [string]$name, $value) { $obj | Add-Member -MemberType NoteProperty -Name $name -Value $value -Force }

$teamsSentParams = [pscustomobject]@{
  dataset='https://buzzebees.sharepoint.com/sites/ADOAuto-Approve'
  table='98d7804e-468b-482d-9356-ff29d6095dd3'
  id="@first(body('Get_items_for_row')?['value'])?['ID']"
  'item/NotificationKey'="@first(body('Get_items_for_row')?['value'])?['NotificationKey']"
  'item/TeamsStatus'=[pscustomobject]@{ Value='Sent' }
  'item/TeamsSentAt'='@utcNow()'
  'item/LastAttemptAt'='@utcNow()'
}
$spHost = [pscustomobject]@{ apiId='/providers/Microsoft.PowerApps/apis/shared_sharepointonline'; connectionName='shared_sharepointonline'; operationId='PatchItem' }
$actions | Add-Member -MemberType NoteProperty -Name Update_Teams_Sent -Value (Action 'OpenApiConnection' (OpenApiInputs $teamsSentParams $spHost) ([pscustomobject]@{ $teamsName=@('Succeeded') })) -Force

$lineParams = [pscustomobject]@{
  method='POST'
  uri="@parameters('lineNotificationEndpoint')"
  headers=[pscustomobject]@{ Authorization="@concat('Bearer ', parameters('lineNotificationFlowToken'))"; 'Content-Type'='application/json' }
  body=[pscustomobject]@{ projectName="@item()?['ProjectName']"; taskPlanningId="@item()?['ID']"; status=210 }
}
$actions | Add-Member -MemberType NoteProperty -Name HTTP_Send_LINE -Value (Action 'Http' $lineParams ([pscustomobject]@{ Update_Teams_Sent=@('Succeeded') })) -Force

$lineCondition = [pscustomobject]@{
  runAfter=[pscustomobject]@{ HTTP_Send_LINE=@('Succeeded') }
  type='If'
  expression=[pscustomobject]@{ equals=@("@outputs('HTTP_Send_LINE')?['statusCode']", 200) }
  actions=[pscustomobject]@{}
  else=[pscustomobject]@{ actions=[pscustomobject]@{} }
}
$lineCondition.actions | Add-Member -MemberType NoteProperty -Name Update_LINE_Sent -Value (Action 'OpenApiConnection' (OpenApiInputs ([pscustomobject]@{ dataset='https://buzzebees.sharepoint.com/sites/ADOAuto-Approve'; table='98d7804e-468b-482d-9356-ff29d6095dd3'; id="@first(body('Get_items_for_row')?['value'])?['ID']"; 'item/NotificationKey'="@first(body('Get_items_for_row')?['value'])?['NotificationKey']"; 'item/LineStatus'=[pscustomobject]@{ Value='Sent' }; 'item/LineSentAt'='@utcNow()'; 'item/LastAttemptAt'='@utcNow()' }) $spHost) ([pscustomobject]@{})) -Force
$lineCondition.else.actions | Add-Member -MemberType NoteProperty -Name Update_LINE_Failed -Value (Action 'OpenApiConnection' (OpenApiInputs ([pscustomobject]@{ dataset='https://buzzebees.sharepoint.com/sites/ADOAuto-Approve'; table='98d7804e-468b-482d-9356-ff29d6095dd3'; id="@first(body('Get_items_for_row')?['value'])?['ID']"; 'item/NotificationKey'="@first(body('Get_items_for_row')?['value'])?['NotificationKey']"; 'item/LineStatus'=[pscustomobject]@{ Value='Failed' }; 'item/ErrorMessage'="@concat('LINE request failed: HTTP ', string(outputs('HTTP_Send_LINE')?['statusCode']))"; 'item/LastAttemptAt'='@utcNow()' }) $spHost) ([pscustomobject]@{})) -Force
$actions | Add-Member -MemberType NoteProperty -Name Condition_LINE_Succeeded -Value $lineCondition -Force

$json = $definition | ConvertTo-Json -Depth 100 -Compress
[IO.File]::WriteAllText($definitionPath, $json, (New-Object Text.UTF8Encoding($false)))

$verify = Get-Content $definitionPath -Raw | ConvertFrom-Json
$required = @('Post_message_in_a_chat_or_channel','Update_Teams_Sent','HTTP_Send_LINE','Condition_LINE_Succeeded')
foreach ($name in $required) { if (-not $verify.properties.definition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210.actions.psobject.Properties.Name.Contains($name)) { throw "Missing action after build: $name" } }
if ($verify.properties.definition.parameters.lineNotificationFlowToken.type -ne 'SecureString') { throw 'LINE token parameter is not SecureString' }

Compress-Archive (Join-Path $work '*') $out -Force
Remove-Item $work -Recurse -Force
Write-Output $out
