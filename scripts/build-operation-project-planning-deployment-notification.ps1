param(
  [string]$SourcePackage = 'artifacts/power-automate/OperationsHub-AutoRestartSchedulerv1.0.7-Import.zip'
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$artifactsRoot = Join-Path $repoRoot 'artifacts/power-automate'
$workRoot = Join-Path $artifactsRoot '_work'
$component = 'ProjectPlanningDeploymentNotification'
$namePrefix = "OperationsHub-$component"
$sourcePath = Join-Path $repoRoot $SourcePackage
if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
  throw "Source package not found: $sourcePath"
}

# Scan every ZIP for this component before choosing the next patch version.
$versionPattern = '^' + [regex]::Escape($namePrefix) + 'v(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)(?:-[^-]+)?\.zip$'
$existingVersions = @(
  Get-ChildItem -LiteralPath $artifactsRoot -Recurse -File -Filter '*.zip' |
    ForEach-Object {
      if ($_.Name -match $versionPattern) {
        [version]::new([int]$Matches.major, [int]$Matches.minor, [int]$Matches.patch)
      }
    }
)
if ($existingVersions.Count) {
  $latest = $existingVersions | Sort-Object -Descending | Select-Object -First 1
  $version = [version]::new($latest.Major, $latest.Minor, $latest.Build + 1)
} else {
  $version = [version]::new(1, 0, 0)
}

$versionText = '{0}.{1}.{2}' -f $version.Major, $version.Minor, $version.Build
$packageBase = "${namePrefix}v$versionText-Import"
$archivePath = Join-Path $artifactsRoot "$packageBase.zip"
$packageDisplayName = $packageBase
$flowDisplayName = "Operation - Project Planning Deployment Notification v$versionText"
$workPath = Join-Path $workRoot "$namePrefix-v$versionText"
$templatePath = Join-Path $workPath 'template'
$packagePath = Join-Path $workPath 'package'

if (Test-Path -LiteralPath $archivePath) { throw "Refusing to overwrite existing package: $archivePath" }
if (-not (Test-Path -LiteralPath $workRoot)) { New-Item -ItemType Directory -Path $workRoot | Out-Null }
if (Test-Path -LiteralPath $workPath) { throw "Work folder already exists; inspect it before continuing: $workPath" }
New-Item -ItemType Directory -Path $workPath | Out-Null

try {
  Expand-Archive -LiteralPath $sourcePath -DestinationPath $templatePath
  Copy-Item -LiteralPath $templatePath -Destination $packagePath -Recurse

  $flowRoot = Join-Path $packagePath 'Microsoft.Flow/flows'
  $flowManifestPath = Join-Path $flowRoot 'manifest.json'
  $flowManifest = Get-Content -LiteralPath $flowManifestPath -Raw | ConvertFrom-Json
  $oldAssetId = [string]$flowManifest.flowAssets.assetPaths[0]
  $newAssetId = [guid]::NewGuid().ToString()
  Rename-Item -LiteralPath (Join-Path $flowRoot $oldAssetId) -NewName $newAssetId
  $flowManifest.flowAssets.assetPaths = @($newAssetId)
  $flowManifest | ConvertTo-Json -Depth 30 -Compress | Set-Content -LiteralPath $flowManifestPath -Encoding utf8NoBOM

  $assetPath = Join-Path $flowRoot $newAssetId
  $definitionPath = Join-Path $assetPath 'definition.json'
  $wrapper = Get-Content -LiteralPath $definitionPath -Raw | ConvertFrom-Json
  $wrapper.name = $newAssetId
  $wrapper.id = "/providers/Microsoft.Flow/flows/$newAssetId"
  $wrapper.properties.displayName = $flowDisplayName
  $wrapper.properties.connectionReferences = [ordered]@{}
  $workflow = $wrapper.properties.definition
  $workflow.contentVersion = $versionText
  $workflow.metadata.clientLastModifiedTime = [DateTime]::UtcNow.ToString('o')
  $schedule = [ordered]@{
    frequency = 'Day'
    interval = 1
    timeZone = 'SE Asia Standard Time'
  }
  $workflow.triggers = [ordered]@{
    Recurrence = [ordered]@{
      recurrence = $schedule
      evaluatedRecurrence = $schedule
      type = 'Recurrence'
      runtimeConfiguration = [ordered]@{ concurrency = [ordered]@{ runs = 1 } }
    }
  }
  $workflow.actions = [ordered]@{}
  $wrapper | ConvertTo-Json -Depth 100 -Compress | Set-Content -LiteralPath $definitionPath -Encoding utf8NoBOM

  '{}' | Set-Content -LiteralPath (Join-Path $assetPath 'apisMap.json') -Encoding utf8NoBOM
  '{}' | Set-Content -LiteralPath (Join-Path $assetPath 'connectionsMap.json') -Encoding utf8NoBOM

  $packageManifestPath = Join-Path $packagePath 'manifest.json'
  $packageManifest = Get-Content -LiteralPath $packageManifestPath -Raw | ConvertFrom-Json
  $oldResource = $packageManifest.resources.$oldAssetId
  $packageManifest.details.displayName = $packageDisplayName
  $packageManifest.details.description = 'Disabled-ready daily recurrence skeleton for Project Planning deployment notifications. No SQL, Teams, SharePoint, or LINE actions are included.'
  $packageManifest.details.createdTime = [DateTime]::UtcNow.ToString('o')
  $packageManifest.details.packageTelemetryId = [guid]::NewGuid().ToString()
  $packageManifest.resources = [ordered]@{
    $newAssetId = [ordered]@{
      type = 'Microsoft.Flow/flows'
      suggestedCreationType = 'New'
      creationType = 'New'
      details = [ordered]@{ displayName = $flowDisplayName }
      configurableBy = 'User'
      hierarchy = 'Root'
      dependsOn = @()
    }
  }
  $packageManifest | ConvertTo-Json -Depth 50 -Compress | Set-Content -LiteralPath $packageManifestPath -Encoding utf8NoBOM

  [IO.Compression.ZipFile]::CreateFromDirectory($packagePath, $archivePath, [IO.Compression.CompressionLevel]::Optimal, $false)

  # Verify the archive itself and keep the temporary work area disposable.
  $zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
  try {
    $entryNames = @($zip.Entries | ForEach-Object FullName)
    $zipPackageManifestEntry = $zip.GetEntry('manifest.json')
    $zipFlowManifestEntry = $zip.GetEntry('Microsoft.Flow/flows/manifest.json')
    $zipDefinitionEntry = $zip.GetEntry("Microsoft.Flow/flows/$newAssetId/definition.json")
    if (-not $zipPackageManifestEntry -or -not $zipFlowManifestEntry -or -not $zipDefinitionEntry) {
      throw 'ZIP is missing one or more required Power Automate package files.'
    }
    $readJson = {
      param($entry)
      $reader = [IO.StreamReader]::new($entry.Open())
      try { $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
    }
    $verifiedPackage = & $readJson $zipPackageManifestEntry
    $verifiedFlowManifest = & $readJson $zipFlowManifestEntry
    $verifiedWrapper = & $readJson $zipDefinitionEntry
    if ($verifiedPackage.details.displayName -ne $packageDisplayName -or
        $verifiedWrapper.properties.displayName -ne $flowDisplayName -or
        $verifiedWrapper.properties.definition.contentVersion -ne $versionText -or
        $verifiedFlowManifest.flowAssets.assetPaths[0] -ne $newAssetId -or
        $verifiedWrapper.properties.definition.actions.Count -ne 0 -or
        $verifiedWrapper.properties.connectionReferences.Count -ne 0) {
      throw 'ZIP metadata consistency verification failed.'
    }
  } finally { $zip.Dispose() }

  [pscustomobject]@{
    Archive = $archivePath
    PackageDisplayName = $packageDisplayName
    FlowDisplayName = $flowDisplayName
    ContentVersion = $versionText
    Trigger = 'Daily, SE Asia Standard Time, concurrency 1'
    Actions = 0
    Connections = 0
    ZipEntries = ($entryNames -join ', ')
  } | Format-List
} finally {
  $resolvedWork = [IO.Path]::GetFullPath($workPath)
  $resolvedWorkRoot = [IO.Path]::GetFullPath($workRoot) + [IO.Path]::DirectorySeparatorChar
  if ($resolvedWork.StartsWith($resolvedWorkRoot, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $resolvedWork)) {
    Remove-Item -LiteralPath $resolvedWork -Recurse -Force
  }
}
