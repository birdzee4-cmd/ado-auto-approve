$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$artifactsRoot = Join-Path $repoRoot 'artifacts/power-automate'
$workRoot = Join-Path $artifactsRoot '_work'
$sourcePath = Join-Path $artifactsRoot 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.1-Import.zip'
$archivePath = Join-Path $artifactsRoot 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.2-SQLAuth-Import.zip'
$workPath = Join-Path $workRoot 'ProjectPlanningDeploymentNotification-v1.0.2-SQLAuth'
$version = '1.0.2'
$packageDisplayName = "OperationsHub-ProjectPlanningDeploymentNotificationv$version-SQLAuth-Import"
$flowDisplayName = "Operation - Project Planning Deployment Notification v$version"
$newAssetId = [guid]::NewGuid().ToString()
$newFlowId = [guid]::NewGuid().ToString()

if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) { throw "Source package not found: $sourcePath" }
if (Test-Path -LiteralPath $archivePath) { throw "Refusing to overwrite existing package: $archivePath" }

# Scan every archive for this component, including exports and purpose-suffixed ZIPs.
$pattern = '^OperationsHub-ProjectPlanningDeploymentNotificationv(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)(?:-[^-]+)?-Import\.zip$'
$foundVersions = @(
  Get-ChildItem -LiteralPath $artifactsRoot -Recurse -File -Filter '*.zip' |
    ForEach-Object { if ($_.Name -match $pattern) { [version]::new([int]$Matches.major,[int]$Matches.minor,[int]$Matches.patch) } }
)
if (-not $foundVersions.Count) { throw 'No prior package versions found; refusing to guess the baseline.' }
$latest = $foundVersions | Sort-Object -Descending | Select-Object -First 1
$expected = [version]::new($latest.Major,$latest.Minor,$latest.Build + 1)
if ($version -ne ('{0}.{1}.{2}' -f $expected.Major,$expected.Minor,$expected.Build)) {
  throw "Version mismatch: expected $expected, configured $version."
}

if (-not (Test-Path -LiteralPath $workRoot)) { New-Item -ItemType Directory -Path $workRoot | Out-Null }
if (Test-Path -LiteralPath $workPath) { throw "Work folder already exists; inspect it first: $workPath" }
New-Item -ItemType Directory -Path $workPath | Out-Null

try {
  $templatePath = Join-Path $workPath 'template'
  $packagePath = Join-Path $workPath 'package'
  Expand-Archive -LiteralPath $sourcePath -DestinationPath $templatePath
  Copy-Item -LiteralPath $templatePath -Destination $packagePath -Recurse

  $flowRoot = Join-Path $packagePath 'Microsoft.Flow/flows'
  $flowManifestPath = Join-Path $flowRoot 'manifest.json'
  $flowManifest = Get-Content -LiteralPath $flowManifestPath -Raw | ConvertFrom-Json
  $oldAssetId = [string]$flowManifest.flowAssets.assetPaths[0]
  Rename-Item -LiteralPath (Join-Path $flowRoot $oldAssetId) -NewName $newAssetId
  $flowManifest.flowAssets.assetPaths = @($newAssetId)
  $flowManifest | ConvertTo-Json -Depth 30 -Compress | Set-Content -LiteralPath $flowManifestPath -Encoding utf8NoBOM

  $assetPath = Join-Path $flowRoot $newAssetId
  $definitionPath = Join-Path $assetPath 'definition.json'
  $wrapper = Get-Content -LiteralPath $definitionPath -Raw | ConvertFrom-Json
  $wrapper.name = $newFlowId
  $wrapper.id = "/providers/Microsoft.Flow/flows/$newFlowId"
  $wrapper.properties.displayName = $flowDisplayName
  $wrapper.properties.definition.contentVersion = $version
  $wrapper.properties.definition.metadata.clientLastModifiedTime = [DateTime]::UtcNow.ToString('o')
  $wrapper.properties.connectionReferences.shared_sql.connectionName = 'shared_sql'
  $wrapper.properties.connectionReferences.shared_sql.source = 'Embedded'
  $wrapper.properties.connectionReferences.shared_sql.tier = 'Premium'
  $wrapper.properties.connectionReferences.shared_sql.apiName = 'sql'
  $wrapper.properties.definition.actions.Get_rows_V2.inputs.host.connectionName = 'shared_sql'
  $wrapper | ConvertTo-Json -Depth 100 -Compress | Set-Content -LiteralPath $definitionPath -Encoding utf8NoBOM

  $packageManifestPath = Join-Path $packagePath 'manifest.json'
  $packageManifest = Get-Content -LiteralPath $packageManifestPath -Raw | ConvertFrom-Json
  $packageManifest.details.displayName = $packageDisplayName
  $packageManifest.details.description = 'Project Planning SQL Get rows (V2). Import and map shared_sql to a SQL Server connection created with the Infra-provided SQL Server Authentication account. Username and password are not included in this package.'
  $packageManifest.details.createdTime = [DateTime]::UtcNow.ToString('o')
  $packageManifest.details.packageTelemetryId = [guid]::NewGuid().ToString()

  $resources = [ordered]@{}
  foreach ($key in $packageManifest.resources.PSObject.Properties.Name) {
    if ($key -eq $oldAssetId) { continue }
    $resource = $packageManifest.resources.$key
    if ($resource.type -eq 'Microsoft.PowerApps/apis/connections') {
      $resource.details.displayName = 'Project Planning SQL (SQL Authentication)'
    }
    $resources[$key] = $resource
  }
  $resources[$newAssetId] = [ordered]@{
    type = 'Microsoft.Flow/flows'
    suggestedCreationType = 'New'
    creationType = 'New'
    details = [ordered]@{ displayName = $flowDisplayName }
    configurableBy = 'User'
    hierarchy = 'Root'
    dependsOn = @($resources.Keys | Where-Object { $packageManifest.resources.$_.type -in @('Microsoft.PowerApps/apis','Microsoft.PowerApps/apis/connections') })
  }
  $packageManifest.resources = $resources
  $packageManifest | ConvertTo-Json -Depth 60 -Compress | Set-Content -LiteralPath $packageManifestPath -Encoding utf8NoBOM

  [IO.Compression.ZipFile]::CreateFromDirectory($packagePath,$archivePath,[IO.Compression.CompressionLevel]::Optimal,$false)

  $zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
  try {
    $entries = @($zip.Entries | ForEach-Object FullName)
    $readJson = { param($entry) $reader=[IO.StreamReader]::new($entry.Open()); try { $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() } }
    $verifiedPackage = & $readJson $zip.GetEntry('manifest.json')
    $verifiedFlowManifest = & $readJson $zip.GetEntry('Microsoft.Flow/flows/manifest.json')
    $verifiedWrapper = & $readJson $zip.GetEntry("Microsoft.Flow/flows/$newAssetId/definition.json")
    $action = $verifiedWrapper.properties.definition.actions.Get_rows_V2
    if ($verifiedPackage.details.displayName -ne $packageDisplayName -or
        $verifiedWrapper.properties.displayName -ne $flowDisplayName -or
        $verifiedWrapper.properties.definition.contentVersion -ne $version -or
        $verifiedFlowManifest.flowAssets.assetPaths[0] -ne $newAssetId -or
        $verifiedPackage.details.description -notmatch 'SQL Server Authentication' -or
        $verifiedPackage.resources.Values.Where({$_.type -eq 'Microsoft.PowerApps/apis/connections'}).details.displayName -ne 'Project Planning SQL (SQL Authentication)' -or
        $action.inputs.host.apiId -ne '/providers/Microsoft.PowerApps/apis/shared_sql' -or
        $action.inputs.host.operationId -ne 'GetItems_V2' -or
        $action.inputs.parameters.server -ne 'mvu0lmvlr5.database.secure.windows.net' -or
        $action.inputs.parameters.database -ne 'stg-sql-buzzebees' -or
        $action.inputs.parameters.table -ne 'dbo.Internal_ProjectPlanning' -or
        $action.inputs.parameters.'$filter' -ne 'Status eq 410' -or
        $action.inputs.authentication -ne "@parameters('$authentication')" -or
        $verifiedWrapper.properties.connectionReferences.shared_sql.id -ne '/providers/Microsoft.PowerApps/apis/shared_sql') {
      throw 'ZIP verification failed: package metadata, SQL action, or SQL Authentication mapping is inconsistent.'
    }
  } finally { $zip.Dispose() }

  [pscustomobject]@{
    Archive = $archivePath
    PackageDisplayName = $packageDisplayName
    FlowDisplayName = $flowDisplayName
    ContentVersion = $version
    SQLAction = 'Get rows (V2)'
    ConnectionMapping = 'Map to a connection created with SQL Server Authentication; credentials excluded'
    Query = 'Status eq 410'
    ZipEntries = $entries -join ', '
  } | Format-List
} finally {
  $resolvedWork = [IO.Path]::GetFullPath($workPath)
  $resolvedRoot = [IO.Path]::GetFullPath($workRoot) + [IO.Path]::DirectorySeparatorChar
  if ($resolvedWork.StartsWith($resolvedRoot,[StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $resolvedWork)) {
    for ($attempt = 1; $attempt -le 3 -and (Test-Path -LiteralPath $resolvedWork); $attempt++) {
      try {
        Remove-Item -LiteralPath $resolvedWork -Recurse -Force -ErrorAction Stop
      } catch {
        if ($attempt -eq 3) { throw }
        Start-Sleep -Milliseconds 300
      }
    }
  }
}
