$ErrorActionPreference = 'Stop'

$root = (Get-Location).Path
$src = Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.43-Import.zip'
$work = Join-Path $root 'artifacts\power-automate\_work\project-planning-v1.0.44'
$out = Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.44-Import.zip'
$oldId = 'd8a4b7c3-9b53-4d89-9fb2-3a9d3a2e5313'
$newId = 'e9b5c8d4-ac64-4e90-a0c4-4b0e4b3f6424'

if (-not (Test-Path $src)) { throw "Source package not found: $src" }
if (Test-Path $out) { throw "Refusing to overwrite existing package: $out" }
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive $src $work -Force

$oldDir = Join-Path $work "Microsoft.Flow\flows\$oldId"
$newDir = Join-Path $work "Microsoft.Flow\flows\$newId"
Rename-Item $oldDir $newId

function Replace-Text([string]$path, [string]$from, [string]$to) {
  $text = [IO.File]::ReadAllText($path)
  if (-not $text.Contains($from)) { throw "Missing replacement text in ${path}: ${from}" }
  [IO.File]::WriteAllText($path, $text.Replace($from, $to), (New-Object Text.UTF8Encoding($false)))
}

$manifestPath = Join-Path $work 'manifest.json'
Replace-Text $manifestPath 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.43' 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.44'
Replace-Text $manifestPath $oldId $newId
$flowManifest = Join-Path $work 'Microsoft.Flow\flows\manifest.json'
Replace-Text $flowManifest $oldId $newId

$definitionPath = Join-Path $newDir 'definition.json'
$definition = Get-Content $definitionPath -Raw | ConvertFrom-Json
$definition.name = $newId
$definition.id = "/providers/Microsoft.Flow/flows/$newId"
$definition.properties.displayName = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.44'
$definition.properties.definition.contentVersion = '1.0.44'
$recurrence = $definition.properties.definition.triggers.Recurrence.recurrence
$recurrence.frequency = 'Minute'
$recurrence.interval = 10
$evaluated = $definition.properties.definition.triggers.Recurrence.evaluatedRecurrence
$evaluated.frequency = 'Minute'
$evaluated.interval = 10

$deployTypeExpression = "@if(startsWith(toLower(trim(string(outputs('Compose_SourceRow')?['ProjectName']))),'script'),'Deploy Scripts Devops','Deploy Code')"
$typeActionExpression = "@if(or(equals(outputs('Compose_SourceRow')?['HasSwapBackReasonLog'],true),contains(toLower(coalesce(string(outputs('Compose_SourceRow')?['Remark']),'')),'swap back'),contains(toLower(coalesce(string(outputs('Compose_SourceRow')?['Description']),'')),'swap back'),contains(toLower(coalesce(string(outputs('Compose_SourceRow')?['AdditionalRequiredJson']),'')),'swap back'),contains(toLower(coalesce(string(outputs('Compose_SourceRow')?['Remark']),'')),'swapback'),contains(toLower(coalesce(string(outputs('Compose_SourceRow')?['Description']),'')),'swapback'),contains(toLower(coalesce(string(outputs('Compose_SourceRow')?['AdditionalRequiredJson']),'')),'swapback')),'Swap back completed','Deploy completed')"
$found = $false

function Update-Actions($actions) {
  foreach ($prop in @($actions.psobject.Properties)) {
    $action = $prop.Value
    if ($prop.Name -eq 'Compose_NotificationCandidate') {
      if (-not $action.inputs) { $action | Add-Member -MemberType NoteProperty -Name inputs -Value ([pscustomobject]@{}) }
      $action.inputs | Add-Member -MemberType NoteProperty -Name deployType -Value $deployTypeExpression -Force
      $action.inputs | Add-Member -MemberType NoteProperty -Name typeAction -Value $typeActionExpression -Force
      $script:found = $true
    }
    if ($action.actions) { Update-Actions $action.actions }
    if ($action.else -and $action.else.actions) { Update-Actions $action.else.actions }
    if ($action.cases) {
      foreach ($caseProp in @($action.cases.psobject.Properties)) {
        if ($caseProp.Value.actions) { Update-Actions $caseProp.Value.actions }
      }
    }
  }
}

Update-Actions $definition.properties.definition.actions
if (-not $found) { throw 'Compose_NotificationCandidate was not found in the flow definition.' }

$json = $definition | ConvertTo-Json -Depth 100 -Compress
[IO.File]::WriteAllText($definitionPath, $json, (New-Object Text.UTF8Encoding($false)))
Compress-Archive (Join-Path $work '*') $out -Force
Remove-Item $work -Recurse -Force
Write-Output $out
