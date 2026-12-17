$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$src=Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.41-Import.zip'
$work=Join-Path $root 'artifacts\power-automate\_work\project-planning-v1.0.42'
$out=Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.42-Import.zip'
$oldId='b6e2f5a1-7f31-4b67-9d90-1e7b1f0e4101'
$newId='c7f3a6b2-8a42-4c78-9ea1-2f8c2f1f4202'

Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $out -Force -ErrorAction SilentlyContinue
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
Replace-Text $manifestPath 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.41' 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.42'
Replace-Text $manifestPath '400-to-410' '400-to-210'
Replace-Text $manifestPath $oldId $newId
$flowManifest=Join-Path $work 'Microsoft.Flow\flows\manifest.json'
Replace-Text $flowManifest $oldId $newId
$definitionPath=Join-Path $newDir 'definition.json'
$definition=Get-Content $definitionPath -Raw | ConvertFrom-Json
$definition.name=$newId
$definition.id="/providers/Microsoft.Flow/flows/$newId"
$definition.properties.displayName='OperationsHub-ProjectPlanningDeploymentNotificationv1.0.42'
$definition.properties.definition.contentVersion='1.0.42'

# Change only the notification transition. Status 410 remains the terminal Deploy Done state.
$json=$definition | ConvertTo-Json -Depth 100 -Compress
$json=$json.Replace('400-to-410','400-to-210')
$json=$json.Replace('-400-410-','-400-210-')
$json=$json.Replace('400 -> 410','400 -> 210')
$json=$json.Replace('equals(outputs(''Compose_CurrentStatus''), 410)', 'equals(outputs(''Compose_CurrentStatus''), 210)')
$json=$json.Replace('equals(item()?[''Status''],410)', 'equals(item()?[''Status''],210)')
$json=$json.Replace('equals(item()?[''Status''], 410)', 'equals(item()?[''Status''], 210)')
$json=$json.Replace('status ', 'status ')
[IO.File]::WriteAllText($definitionPath,$json,(New-Object Text.UTF8Encoding($false)))

Compress-Archive (Join-Path $work '*') $out -Force
Write-Output $out
