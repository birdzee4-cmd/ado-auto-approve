$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$artifactRoot = Join-Path $repoRoot 'artifacts/power-automate'
$workRoot = Join-Path $artifactRoot '_work'
$source = Join-Path $artifactRoot 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.2-SQLAuth-Import.zip'
$version = '1.0.3'
$purpose = 'Pilot54960'
$prefix = 'OperationsHub-ProjectPlanningDeploymentNotification'
$archive = Join-Path $artifactRoot "${prefix}v${version}-${purpose}-Import.zip"
$packageName = "${prefix}v${version}-${purpose}-Import"
$flowName = "Operation - Project Planning Deployment Notification v$version - Pilot 54960"
$work = Join-Path $workRoot "ProjectPlanningDeploymentNotification-v${version}-${purpose}"
$assetId = [guid]::NewGuid().ToString()
$flowId = [guid]::NewGuid().ToString()

if (!(Test-Path -LiteralPath $source -PathType Leaf)) { throw "Source package missing: $source" }
if (Test-Path -LiteralPath $archive) { throw "Refusing to overwrite immutable package: $archive" }
$pattern = '^OperationsHub-ProjectPlanningDeploymentNotificationv(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)(?:-[^-]+)?-Import\.zip$'
$versions = @(Get-ChildItem -LiteralPath $artifactRoot -Recurse -File -Filter '*.zip' | ForEach-Object {
  if ($_.Name -match $pattern) { [version]::new([int]$Matches.major,[int]$Matches.minor,[int]$Matches.patch) }
})
if (!$versions.Count) { throw 'No baseline version found.' }
$highest = $versions | Sort-Object -Descending | Select-Object -First 1
$expected = [version]::new($highest.Major,$highest.Minor,$highest.Build + 1)
if ($version -ne ('{0}.{1}.{2}' -f $expected.Major,$expected.Minor,$expected.Build)) { throw "Expected $expected, configured $version." }
if (!(Test-Path -LiteralPath $workRoot)) { New-Item -ItemType Directory -Path $workRoot | Out-Null }
if (Test-Path -LiteralPath $work) { throw "Inspect existing work folder: $work" }
New-Item -ItemType Directory -Path $work | Out-Null
try {
  $expanded = Join-Path $work 'expanded'
  $pkg = Join-Path $work 'package'
  Expand-Archive -LiteralPath $source -DestinationPath $expanded
  Copy-Item -LiteralPath $expanded -Destination $pkg -Recurse
  $flowRoot = Join-Path $pkg 'Microsoft.Flow/flows'
  $flowManifestPath = Join-Path $flowRoot 'manifest.json'
  $flowManifest = Get-Content -LiteralPath $flowManifestPath -Raw | ConvertFrom-Json
  $oldAssetId = [string]$flowManifest.flowAssets.assetPaths[0]
  Rename-Item -LiteralPath (Join-Path $flowRoot $oldAssetId) -NewName $assetId
  $flowManifest.flowAssets.assetPaths = @($assetId)
  $flowManifest | ConvertTo-Json -Depth 40 -Compress | Set-Content -LiteralPath $flowManifestPath -Encoding utf8NoBOM
  $asset = Join-Path $flowRoot $assetId
  $definitionPath = Join-Path $asset 'definition.json'
  $flow = Get-Content -LiteralPath $definitionPath -Raw | ConvertFrom-Json
  $flow.name = $flowId
  $flow.id = "/providers/Microsoft.Flow/flows/$flowId"
  $flow.properties.displayName = $flowName
  $flow.properties.definition.contentVersion = $version
  $flow.properties.definition.metadata.clientLastModifiedTime = [DateTime]::UtcNow.ToString('o')
  $sql = $flow.properties.definition.actions.Get_rows_V2
  $sql.inputs.host.connectionName = 'shared_sql'
  $sql.inputs.parameters.'$filter' = 'ID eq 54960 and Status eq 410'
  $flow.properties.connectionReferences.shared_sql.connectionName = 'shared_sql'
  $flow.properties.connectionReferences.shared_sql.source = 'Embedded'
  $flow.properties.connectionReferences.shared_sql.tier = 'Premium'
  $flow.properties.connectionReferences.shared_sql.apiName = 'sql'
  $flow | ConvertTo-Json -Depth 100 -Compress | Set-Content -LiteralPath $definitionPath -Encoding utf8NoBOM
  $packagePath = Join-Path $pkg 'manifest.json'
  $manifest = Get-Content -LiteralPath $packagePath -Raw | ConvertFrom-Json
  $manifest.details.displayName = $packageName
  $manifest.details.description = 'Pilot package: SQL Get rows (V2) is filtered to Task Planning ID 54960 and Status 410. Map shared_sql to the approved SQL Server Authentication connection. Credentials are excluded. This pilot reads the selected SQL row only; no Teams or LINE messages are sent.'
  $manifest.details.createdTime = [DateTime]::UtcNow.ToString('o')
  $manifest.details.packageTelemetryId = [guid]::NewGuid().ToString()
  foreach ($key in @($manifest.resources.PSObject.Properties.Name)) {
    if ($manifest.resources.$key.type -eq 'Microsoft.PowerApps/apis/connections') { $manifest.resources.$key.details.displayName = 'Project Planning SQL Pilot (ID 54960)' }
    if ($manifest.resources.$key.type -eq 'Microsoft.Flow/flows') { $manifest.resources.PSObject.Properties.Remove($key) }
  }
  $depends = @($manifest.resources.PSObject.Properties.Name | Where-Object { $manifest.resources.$_.type -in @('Microsoft.PowerApps/apis','Microsoft.PowerApps/apis/connections') })
  $flowResource = [ordered]@{ type='Microsoft.Flow/flows'; suggestedCreationType='New'; creationType='New'; details=[ordered]@{displayName=$flowName}; configurableBy='User'; hierarchy='Root'; dependsOn=$depends }
  Add-Member -InputObject $manifest.resources -MemberType NoteProperty -Name $assetId -Value $flowResource -Force
  $manifest | ConvertTo-Json -Depth 70 -Compress | Set-Content -LiteralPath $packagePath -Encoding utf8NoBOM
  [IO.Compression.ZipFile]::CreateFromDirectory($pkg,$archive,[IO.Compression.CompressionLevel]::Optimal,$false)
  $zip = [IO.Compression.ZipFile]::OpenRead($archive)
  try {
    $readJson = { param($entry) $r=[IO.StreamReader]::new($entry.Open()); try { $r.ReadToEnd() | ConvertFrom-Json } finally { $r.Dispose() } }
    $vManifest = & $readJson $zip.GetEntry('manifest.json')
    $vFlowManifest = & $readJson $zip.GetEntry('Microsoft.Flow/flows/manifest.json')
    $vFlow = & $readJson $zip.GetEntry("Microsoft.Flow/flows/$assetId/definition.json")
    $vSql = $vFlow.properties.definition.actions.Get_rows_V2
    if ($vManifest.details.displayName -ne $packageName -or $vFlow.properties.displayName -ne $flowName -or $vFlow.properties.definition.contentVersion -ne $version -or $vFlowManifest.flowAssets.assetPaths[0] -ne $assetId -or $vSql.inputs.parameters.'$filter' -ne 'ID eq 54960 and Status eq 410' -or $vSql.inputs.parameters.server -ne 'mvu0lmvlr5.database.secure.windows.net' -or $vSql.inputs.parameters.database -ne 'stg-sql-buzzebees' -or $vSql.inputs.parameters.table -ne 'dbo.Internal_ProjectPlanning' -or $vFlow.properties.connectionReferences.shared_sql.id -ne '/providers/Microsoft.PowerApps/apis/shared_sql') { throw 'ZIP verification failed.' }
    $texts = foreach ($entry in $zip.Entries | Where-Object {$_.FullName -like '*.json'}) { $r=[IO.StreamReader]::new($entry.Open()); try {$r.ReadToEnd()} finally {$r.Dispose()} }
    if (($texts -join "`n") -match '(?i)password|pwd=|user id=|username') { throw 'Credential material found in package.' }
    $entryNames = @($zip.Entries | ForEach-Object FullName)
  } finally { $zip.Dispose() }
  [pscustomobject]@{ Archive=$archive; Package=$packageName; Flow=$flowName; ContentVersion=$version; Filter=$vSql.inputs.parameters.'$filter'; CredentialsEmbedded=$false; SendsMessages=$false; Entries=($entryNames -join ', ') } | Format-List
} finally {
  $fullWork=[IO.Path]::GetFullPath($work); $fullRoot=[IO.Path]::GetFullPath($workRoot)+[IO.Path]::DirectorySeparatorChar
  if ($fullWork.StartsWith($fullRoot,[StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $fullWork)) {
    for ($attempt=1; $attempt -le 4 -and (Test-Path -LiteralPath $fullWork); $attempt++) {
      try { Remove-Item -LiteralPath $fullWork -Recurse -Force -ErrorAction Stop }
      catch { if ($attempt -eq 4) { throw }; Start-Sleep -Milliseconds 400 }
    }
  }
}
