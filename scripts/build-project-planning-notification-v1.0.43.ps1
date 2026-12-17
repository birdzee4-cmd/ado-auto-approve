$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$src=Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.42-Import.zip'
$work=Join-Path $root 'artifacts\power-automate\_work\project-planning-v1.0.43'
$out=Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.43-Import.zip'
$oldId='c7f3a6b2-8a42-4c78-9ea1-2f8c2f1f4202'
$newId='d8a4b7c3-9b53-4d89-9fb2-3a9d3a2e5313'

Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
if(Test-Path $out){ throw "Refusing to overwrite existing package: $out" }
Expand-Archive $src $work -Force
$oldDir=Join-Path $work "Microsoft.Flow\flows\$oldId"
$newDir=Join-Path $work "Microsoft.Flow\flows\$newId"
Rename-Item $oldDir $newId

function Replace-Text([string]$path,[string]$from,[string]$to) {
  $text=[IO.File]::ReadAllText($path)
  if(!$text.Contains($from)){ throw "Missing replacement text in ${path}: ${from}" }
  [IO.File]::WriteAllText($path,$text.Replace($from,$to),(New-Object Text.UTF8Encoding($false)))
}

$manifestPath=Join-Path $work 'manifest.json'
Replace-Text $manifestPath 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.42' 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.43'
Replace-Text $manifestPath $oldId $newId
$flowManifest=Join-Path $work 'Microsoft.Flow\flows\manifest.json'
Replace-Text $flowManifest $oldId $newId

$definitionPath=Join-Path $newDir 'definition.json'
$definition=Get-Content $definitionPath -Raw | ConvertFrom-Json
$definition.name=$newId
$definition.id="/providers/Microsoft.Flow/flows/$newId"
$definition.properties.displayName='OperationsHub-ProjectPlanningDeploymentNotificationv1.0.43'
$definition.properties.definition.contentVersion='1.0.43'
$definition.properties.definition.triggers.Recurrence.recurrence.frequency='Minute'
$definition.properties.definition.triggers.Recurrence.recurrence.interval=10
$definition.properties.definition.triggers.Recurrence.evaluatedRecurrence.frequency='Minute'
$definition.properties.definition.triggers.Recurrence.evaluatedRecurrence.interval=10

$json=$definition | ConvertTo-Json -Depth 100 -Compress
[IO.File]::WriteAllText($definitionPath,$json,(New-Object Text.UTF8Encoding($false)))

Compress-Archive (Join-Path $work '*') $out -Force
Remove-Item $work -Recurse -Force
Write-Output $out
