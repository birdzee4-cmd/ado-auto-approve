$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$src = Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.71-LINE-Dedupe-Fix-Import.zip'
$work = Join-Path $root 'artifacts\power-automate\_work\project-planning-v1.0.73-line-fix'
$out = Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.73-LINE-Fix-Import.zip'
$newId = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.73-LINE-Fix'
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
Replace-Text (Join-Path $work 'manifest.json') 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.71-LINE-Dedupe-Fix' $newId
Replace-Text (Join-Path $work 'Microsoft.Flow\flows\manifest.json') $oldId $newId
$definitionPath = Join-Path $newDir 'definition.json'
$definition = Get-Content $definitionPath -Raw | ConvertFrom-Json
$definition.name = $newId
$definition.id = "/providers/Microsoft.Flow/flows/$newId"
$definition.properties.displayName = $newId
$definition.properties.definition.contentVersion = '1.0.73'
$def = $definition.properties.definition
$loop = $def.actions.Apply_to_each_SourceRow.actions
$source = $loop.Condition_SourceItemExists
$statusChanged = $source.actions.Condition_StatusChanged
$notify = $statusChanged.actions.Condition_Notify_400_to_210
# Let the notify branch evaluate even when status-history is intentionally skipped.
$notify.runAfter.Create_Status_History = @('Succeeded','Skipped')
# Normalize SharePoint connector authentication so imported actions use the flow connection.
function Normalize-Auth($node) {
  if ($null -eq $node) { return }
  if ($node.type -eq 'OpenApiConnection' -and $null -ne $node.inputs) {
    $node.inputs.authentication = "@parameters('$authentication')"
  }
  foreach ($prop in $node.psobject.Properties) {
    if ($prop.Name -in @('actions','else','cases')) {
      $value = $prop.Value
      if ($value -is [System.Management.Automation.PSCustomObject]) {
        foreach ($child in $value.psobject.Properties) { Normalize-Auth $child.Value }
      }
    }
  }
}
Normalize-Auth $def.actions
$json = $definition | ConvertTo-Json -Depth 100 -Compress
[IO.File]::WriteAllText($definitionPath,$json,(New-Object Text.UTF8Encoding($false)))
$verify = Get-Content $definitionPath -Raw | ConvertFrom-Json
$vnotify = $verify.properties.definition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210
if (@($vnotify.runAfter.Create_Status_History) -notcontains 'Skipped') { throw 'Notify condition was not made tolerant of skipped history' }
Compress-Archive (Join-Path $work '*') $out -Force
Remove-Item $work -Recurse -Force
Write-Output $out
