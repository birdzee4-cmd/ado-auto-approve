$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$artifactsRoot = Join-Path $repoRoot 'artifacts/power-automate'
$workRoot = Join-Path $artifactsRoot '_work'
$sourcePath = Join-Path $artifactsRoot 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.0-Import.zip'
$archivePath = Join-Path $artifactsRoot 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.1-Import.zip'
$workPath = Join-Path $workRoot 'ProjectPlanningDeploymentNotification-v1.0.1'
$flowAssetId = [guid]::NewGuid().ToString()
$flowId = [guid]::NewGuid().ToString()
$apiResourceId = [guid]::NewGuid().ToString()
$connectionResourceId = [guid]::NewGuid().ToString()
$connectionName = 'shared_sql'
$version = '1.0.1'
$packageDisplayName = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.1-Import'
$flowDisplayName = "Operation - Project Planning Deployment Notification v$version"

if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) { throw "Source package not found: $sourcePath" }
if (Test-Path -LiteralPath $archivePath) { throw "Refusing to overwrite existing package: $archivePath" }

# Check all archives for this component and enforce the next patch version.
$pattern = '^OperationsHub-ProjectPlanningDeploymentNotificationv(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)(?:-[^-]+)?\.zip$'
$foundVersions = @(
  Get-ChildItem -LiteralPath $artifactsRoot -Recurse -File -Filter '*.zip' |
    ForEach-Object { if ($_.Name -match $pattern) { [version]::new([int]$Matches.major,[int]$Matches.minor,[int]$Matches.patch) } }
)
if (-not $foundVersions.Count) { throw 'Expected the existing v1.0.0 package; refusing to guess a baseline.' }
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
  Rename-Item -LiteralPath (Join-Path $flowRoot $oldAssetId) -NewName $flowAssetId
  $flowManifest.flowAssets.assetPaths = @($flowAssetId)
  $flowManifest | ConvertTo-Json -Depth 30 -Compress | Set-Content -LiteralPath $flowManifestPath -Encoding utf8NoBOM

  $assetPath = Join-Path $flowRoot $flowAssetId
  $definitionPath = Join-Path $assetPath 'definition.json'
  $wrapper = Get-Content -LiteralPath $definitionPath -Raw | ConvertFrom-Json
  $wrapper.name = $flowId
  $wrapper.id = "/providers/Microsoft.Flow/flows/$flowId"
  $wrapper.properties.displayName = $flowDisplayName
  $wrapper.properties.connectionReferences = [ordered]@{
    shared_sql = [ordered]@{
      connectionName = $connectionName
      source = 'Embedded'
      id = '/providers/Microsoft.PowerApps/apis/shared_sql'
      tier = 'Premium'
      apiName = 'sql'
      isProcessSimpleApiReferenceConversionAlreadyDone = $false
    }
  }

  $workflow = $wrapper.properties.definition
  $workflow.contentVersion = $version
  $workflow.metadata.clientLastModifiedTime = [DateTime]::UtcNow.ToString('o')
  $workflow.actions = [ordered]@{
    Get_rows_V2 = [ordered]@{
      type = 'OpenApiConnection'
      inputs = [ordered]@{
        parameters = [ordered]@{
          server = 'mvu0lmvlr5.database.secure.windows.net'
          database = 'stg-sql-buzzebees'
          table = 'dbo.Internal_ProjectPlanning'
          '$filter' = 'Status eq 410'
        }
        host = [ordered]@{
          apiId = '/providers/Microsoft.PowerApps/apis/shared_sql'
          connectionName = $connectionName
          operationId = 'GetItems_V2'
        }
        authentication = '@parameters(''$authentication'')'
      }
      runAfter = [ordered]@{}
    }
  }

  $wrapper | ConvertTo-Json -Depth 100 -Compress | Set-Content -LiteralPath $definitionPath -Encoding utf8NoBOM
  @{ shared_sql = $apiResourceId } | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $assetPath 'apisMap.json') -Encoding utf8NoBOM
  @{ shared_sql = $connectionResourceId } | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $assetPath 'connectionsMap.json') -Encoding utf8NoBOM

  $packageManifestPath = Join-Path $packagePath 'manifest.json'
  $packageManifest = Get-Content -LiteralPath $packageManifestPath -Raw | ConvertFrom-Json
  $packageManifest.details.displayName = $packageDisplayName
  $packageManifest.details.description = 'Project Planning SQL Get rows (V2) connection package. During import, map shared_sql to the existing kiattisak.yo SQL connection; credentials are not included in this archive.'
  $packageManifest.details.createdTime = [DateTime]::UtcNow.ToString('o')
  $packageManifest.details.packageTelemetryId = [guid]::NewGuid().ToString()
  $packageManifest.resources = [ordered]@{
    $apiResourceId = [ordered]@{
      id = '/providers/Microsoft.PowerApps/apis/shared_sql'
      name = 'shared_sql'
      type = 'Microsoft.PowerApps/apis'
      suggestedCreationType = 'Existing'
      details = [ordered]@{ displayName = 'SQL Server' }
      configurableBy = 'System'
      hierarchy = 'Child'
      dependsOn = @()
    }
    $connectionResourceId = [ordered]@{
      type = 'Microsoft.PowerApps/apis/connections'
      suggestedCreationType = 'Existing'
      creationType = 'Existing'
      details = [ordered]@{ displayName = 'kiattisak.yo@buzzebees.com' }
      configurableBy = 'User'
      hierarchy = 'Child'
      dependsOn = @($apiResourceId)
    }
    $flowAssetId = [ordered]@{
      type = 'Microsoft.Flow/flows'
      suggestedCreationType = 'New'
      creationType = 'New'
      details = [ordered]@{ displayName = $flowDisplayName }
      configurableBy = 'User'
      hierarchy = 'Root'
      dependsOn = @($apiResourceId,$connectionResourceId)
    }
  }
  $packageManifest | ConvertTo-Json -Depth 50 -Compress | Set-Content -LiteralPath $packageManifestPath -Encoding utf8NoBOM

  [IO.Compression.ZipFile]::CreateFromDirectory($packagePath,$archivePath,[IO.Compression.CompressionLevel]::Optimal,$false)

  # Verify the built ZIP metadata and the SQL action without exposing credentials.
  $zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
  try {
    $entryNames = @($zip.Entries | ForEach-Object FullName)
    $readJson = { param($entry) $reader=[IO.StreamReader]::new($entry.Open()); try { $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() } }
    $verifiedPackage = & $readJson $zip.GetEntry('manifest.json')
    $verifiedFlowManifest = & $readJson $zip.GetEntry('Microsoft.Flow/flows/manifest.json')
    $verifiedWrapper = & $readJson $zip.GetEntry("Microsoft.Flow/flows/$flowAssetId/definition.json")
    $action = $verifiedWrapper.properties.definition.actions.Get_rows_V2
    if ($verifiedPackage.details.displayName -ne $packageDisplayName -or
        $verifiedWrapper.properties.displayName -ne $flowDisplayName -or
        $verifiedWrapper.properties.definition.contentVersion -ne $version -or
        $verifiedFlowManifest.flowAssets.assetPaths[0] -ne $flowAssetId -or
        $action.inputs.host.apiId -ne '/providers/Microsoft.PowerApps/apis/shared_sql' -or
        $action.inputs.host.operationId -ne 'GetItems_V2' -or
        $action.inputs.parameters.server -ne 'mvu0lmvlr5.database.secure.windows.net' -or
        $action.inputs.parameters.database -ne 'stg-sql-buzzebees' -or
        $action.inputs.parameters.table -ne 'dbo.Internal_ProjectPlanning' -or
        $action.inputs.parameters.'$filter' -ne 'Status eq 410' -or
        $verifiedWrapper.properties.connectionReferences.shared_sql.id -ne '/providers/Microsoft.PowerApps/apis/shared_sql') {
      throw 'ZIP verification failed: package metadata, SQL action, or connection reference is inconsistent.'
    }
  } finally { $zip.Dispose() }

  [pscustomobject]@{
    Archive = $archivePath
    PackageDisplayName = $packageDisplayName
    FlowDisplayName = $flowDisplayName
    ContentVersion = $version
    SQLAction = 'Get rows (V2)'
    ConnectionMapping = 'Select existing kiattisak.yo@buzzebees.com SQL connection during import; credentials are not embedded'
    Query = 'Status eq 410'
    ZipEntries = $entryNames -join ', '
  } | Format-List
} finally {
  $resolvedWork = [IO.Path]::GetFullPath($workPath)
  $resolvedRoot = [IO.Path]::GetFullPath($workRoot) + [IO.Path]::DirectorySeparatorChar
  if ($resolvedWork.StartsWith($resolvedRoot,[StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $resolvedWork)) {
    Remove-Item -LiteralPath $resolvedWork -Recurse -Force
  }
}
