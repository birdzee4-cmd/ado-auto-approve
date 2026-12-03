$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$artifacts = Join-Path $root 'artifacts/power-automate'
$workRoot = Join-Path $artifacts '_work'
$source = Join-Path $artifacts 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.28.zip'
$version = '1.0.35'
$name = "OperationsHub-ProjectPlanningDeploymentNotificationv$version"
$archive = Join-Path $artifacts "$name.zip"
$work = Join-Path $workRoot "project-planning-v$version"
$template = Join-Path $work 'template'
$package = Join-Path $work 'package'

if (Test-Path $archive) { throw "Refusing to overwrite $archive" }
if (Test-Path $work) { Remove-Item -LiteralPath $work -Recurse -Force }
New-Item -ItemType Directory -Force -Path $workRoot | Out-Null
New-Item -ItemType Directory -Path $work | Out-Null

try {
  Expand-Archive -LiteralPath $source -DestinationPath $template
  Copy-Item -LiteralPath $template -Destination $package -Recurse
  $flowRoot = Join-Path $package 'Microsoft.Flow/flows'
  $manifestPath = Join-Path $flowRoot 'manifest.json'
  $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
  $oldId = [string]$manifest.flowAssets.assetPaths[0]
  $newId = [guid]::NewGuid().ToString()
  Rename-Item -LiteralPath (Join-Path $flowRoot $oldId) -NewName $newId
  $manifest.flowAssets.assetPaths = @($newId)
  $manifest | ConvertTo-Json -Depth 50 -Compress | Set-Content -LiteralPath $manifestPath -Encoding UTF8

  $asset = Join-Path $flowRoot $newId
  $definitionPath = Join-Path $asset 'definition.json'
  $definition = Get-Content -LiteralPath $definitionPath -Raw
  $definition = $definition.Replace('OperationsHub-ProjectPlanningDeploymentNotificationv1.0.28', $name)
  $definition = $definition.Replace('"contentVersion":"1.0.28"', '"contentVersion":"1.0.35"')
  $definition = $definition.Replace($oldId, $newId)
  Set-Content -LiteralPath $definitionPath -Value $definition -Encoding UTF8

  # Keep the known-good maps and package metadata shape from v1.0.28.
  $packageManifestPath = Join-Path $package 'manifest.json'
  $packageManifest = Get-Content -LiteralPath $packageManifestPath -Raw | ConvertFrom-Json
  $packageManifest.details.displayName = $name
  $packageManifest.details.createdTime = [DateTime]::UtcNow.ToString('o')
  $packageManifest.details.packageTelemetryId = [guid]::NewGuid().ToString()
  $oldResource = $packageManifest.resources.$oldId
  $packageManifest.resources.PSObject.Properties.Remove($oldId)
  $packageManifest.resources | Add-Member -NotePropertyName $newId -NotePropertyValue ([pscustomobject]@{
    type='Microsoft.Flow/flows'; suggestedCreationType='Update'; creationType='Existing, New, Update';
    details=[pscustomobject]@{ displayName=$name }; configurableBy='User'; hierarchy='Root';
    dependsOn=@($packageManifest.resources.PSObject.Properties | Where-Object { $_.Value.type -eq 'Microsoft.PowerApps/apis' -or $_.Value.type -eq 'Microsoft.PowerApps/apis/connections' } | ForEach-Object Name)
  })
  $packageManifest | ConvertTo-Json -Depth 50 -Compress | Set-Content -LiteralPath $packageManifestPath -Encoding UTF8

  [IO.Compression.ZipFile]::CreateFromDirectory($package, $archive, [IO.Compression.CompressionLevel]::Optimal, $false)
  Write-Output "Created $archive"
} finally {
  if (Test-Path $work) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
}
