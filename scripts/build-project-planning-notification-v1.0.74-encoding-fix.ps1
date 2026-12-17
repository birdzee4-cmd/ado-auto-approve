$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$src = Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.73-LINE-Fix-Import.zip'
$work = Join-Path $root 'artifacts\power-automate\_work\project-planning-v1.0.74-encoding-fix'
$out = Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.74-LINE-Encoding-Fix-Import.zip'
$newId = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.74-LINE-Encoding-Fix'
if (-not (Test-Path $src)) { throw "Source package not found: $src" }
if (Test-Path $out) { throw "Refusing to overwrite existing package: $out" }
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive $src $work -Force
$flowDir = Get-ChildItem (Join-Path $work 'Microsoft.Flow\flows') -Directory | Select-Object -First 1
if (-not $flowDir) { throw 'Flow directory not found' }
$oldId = $flowDir.Name
$newDir = Join-Path $flowDir.Parent.FullName $newId
Rename-Item $flowDir.FullName $newDir
function Replace-Text([string]$path,[string]$from,[string]$to) {
  $text = [IO.File]::ReadAllText($path)
  if (-not $text.Contains($from)) { throw "Missing text in $path : $from" }
  [IO.File]::WriteAllText($path,$text.Replace($from,$to),(New-Object Text.UTF8Encoding($false)))
}
Replace-Text (Join-Path $work 'manifest.json') $oldId $newId
$manifestPath = Join-Path $work 'manifest.json'
$manifestText = [IO.File]::ReadAllText($manifestPath)
if ($manifestText.Contains('OperationsHub-ProjectPlanningDeploymentNotificationv1.0.73-LINE-Fix')) {
  [IO.File]::WriteAllText($manifestPath,$manifestText.Replace('OperationsHub-ProjectPlanningDeploymentNotificationv1.0.73-LINE-Fix',$newId),(New-Object Text.UTF8Encoding($false)))
}
Replace-Text (Join-Path $work 'Microsoft.Flow\flows\manifest.json') $oldId $newId
$definitionPath = Join-Path $newDir 'definition.json'
$definition = Get-Content $definitionPath -Raw | ConvertFrom-Json
$definition.name = $newId
$definition.id = "/providers/Microsoft.Flow/flows/$newId"
$definition.properties.displayName = $newId
$definition.properties.definition.contentVersion = '1.0.74'
$def = $definition.properties.definition
$notify = $def.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210
$compose = $notify.actions.Compose_Notify_400_to_210
$compose.inputs = '<p><span style="color:#1F4E79"><b>&#128226; Notification From Deployment Team</b></span><br><br><b>&#128640; Deploy Type :</b> @{if(startsWith(toLower(trim(coalesce(item()?[''ProjectName''],''''))),''script'',''Deploy Scripts Devops'',''Deploy Code'')}<br><b>&#128196; Type Action:</b> Deploy completed<br><b>&#128196; Task ID :</b> @{item()?[''ID'']}<br><b>&#128203; Project Name :</b> @{item()?[''ProjectName'']}<br><b>&#128100; Submitted by:</b> @{coalesce(item()?[''LastModifiedBy''],item()?[''CreatedBy''],''project_support'')}<br><b>&#9200; Submitted at:</b> @{formatDateTime(convertTimeZone(coalesce(item()?[''LastModifiedDate''],item()?[''CreatedDate''],utcNow()),''UTC'',''SE Asia Standard Time''),''dddd, MMMM d, yyyy h:mm:ss tt'')}<br><br><span style="color:#FF6B4A"><b>&#9888; Please perform testing after deploying to production &#9888;</b></span><br>Thanks.<br>CM</p>'
function Normalize-Auth($node) {
  if ($null -eq $node) { return }
  if ($node.type -eq 'OpenApiConnection' -and $null -ne $node.inputs) { $node.inputs.authentication = "@parameters('$authentication')" }
  foreach ($prop in $node.psobject.Properties) {
    if ($prop.Name -in @('actions','else','cases')) {
      if ($prop.Value -is [System.Management.Automation.PSCustomObject]) {
        foreach ($child in $prop.Value.psobject.Properties) { Normalize-Auth $child.Value }
      }
    }
  }
}
Normalize-Auth $def.actions
$json = $definition | ConvertTo-Json -Depth 100 -Compress
[IO.File]::WriteAllText($definitionPath,$json,(New-Object Text.UTF8Encoding($false)))
$verify = Get-Content $definitionPath -Raw | ConvertFrom-Json
$vcompose = $verify.properties.definition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210.actions.Compose_Notify_400_to_210.inputs
if ($vcompose -notmatch '&#128226;' -or $vcompose -match 'ðŸ|âš') { throw 'Encoding fix verification failed' }
Compress-Archive (Join-Path $work '*') $out -Force
Remove-Item $work -Recurse -Force
Write-Output $out
