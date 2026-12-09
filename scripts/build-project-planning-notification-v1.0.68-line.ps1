$ErrorActionPreference = 'Stop'

$root = (Get-Location).Path
$sourceBuilder = Join-Path $root 'scripts\build-project-planning-notification-v1.0.66-line.ps1'
$tempDir = Join-Path $root 'artifacts\power-automate\_work\builder-1068'
$tempBuilder = Join-Path $tempDir 'build.ps1'
Remove-Item $tempDir -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

$text = Get-Content $sourceBuilder -Raw
$text = $text.Replace('v1.0.65-Production', 'v1.0.66-LINE')
$text = $text.Replace('v1.0.66-LINE-Import.zip', 'v1.0.68-LINE-Import.zip')
$text = $text.Replace('v1.0.66-line', 'v1.0.68-line')
$text = $text.Replace('v1.0.66-LINE', 'v1.0.68-LINE')
$text = $text.Replace("$oldId = '162f4667-81d8-43fb-bf4c-eb51017c9ef3'", "$oldId = 'b4c8d2e1-6f90-4a73-8c15-2e7b9d104267'")
$text = $text.Replace("$newId = '9e7c1b42-3a8d-4f65-b2c1-7d9e5a104266'", "$newId = 'c5d9e3f2-7a01-4b84-9d26-3f8a104268'")
$text = [regex]::Replace($text, '(?m)^\$src =.*$', '$src = Join-Path $root ''artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.66-LINE-Import.zip''')
$text = [regex]::Replace($text, '(?m)^\$oldId =.*$', '$oldId = ''9e7c1b42-3a8d-4f65-b2c1-7d9e5a104266''')
$text = $text.Replace("Replace-Text `$manifestPath 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.67-LINE' 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.68-LINE'", "Replace-Text `$manifestPath 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.66-LINE' 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.68-LINE'")
$text = [regex]::Replace($text, '(?m)^\$newId =.*$', '$newId = ''c5d9e3f2-7a01-4b84-9d26-3f8a104268''')
$text = $text.Replace("contentVersion = '1.0.66'", "contentVersion = '1.0.68'")
[IO.File]::WriteAllText($tempBuilder, $text, (New-Object Text.UTF8Encoding($false)))
& $tempBuilder
Remove-Item $tempDir -Recurse -Force -ErrorAction SilentlyContinue
