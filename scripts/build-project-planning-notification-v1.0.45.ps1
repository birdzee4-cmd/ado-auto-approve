$ErrorActionPreference = 'Stop'

$root = (Get-Location).Path
$src = Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.44-Import.zip'
$work = Join-Path $root 'artifacts\power-automate\_work\project-planning-v1.0.45'
$out = Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.45-Import.zip'
$oldId = 'e9b5c8d4-ac64-4e90-a0c4-4b0e4b3f6424'
$newId = 'f0c6d9e5-bd75-4f01-b1d5-5c1f5c706535'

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
Replace-Text $manifestPath 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.44' 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.45'
Replace-Text $manifestPath $oldId $newId
$flowManifest = Join-Path $work 'Microsoft.Flow\flows\manifest.json'
Replace-Text $flowManifest $oldId $newId

$definitionPath = Join-Path $newDir 'definition.json'
$definition = Get-Content $definitionPath -Raw | ConvertFrom-Json
$definition.name = $newId
$definition.id = "/providers/Microsoft.Flow/flows/$newId"
$definition.properties.displayName = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.45'
$definition.properties.definition.contentVersion = '1.0.45'

$sourceFields = @(
  'ProjectName','Owner','SubmitDate','TargetYear','TargetWeek','TargetDayOfWeek','TargetDay','IsPrepared','Remark','AdditionalRequiredJson','Priority','Status','CompletedDate','CreatedBy','CreatedDate','LastModifiedBy','LastModifiedDate','DeployType','Developer','ProjectManager','SourceControlNumber','BackupPath','GetType','Description','ReleaseRequestID','VersionNumber','SVNProjectName','Server','BackupCode','ProductionLabel','CheckSize','DeployDocumentLink','StageOneDate','StageTwoDate','StageThreeDate','StageFourDate','ProductionStagingLink','DocumentSourceCode','DocumentCheckAzureProduction','DocumentGetMerge','DocumentCheckInstance','DocumentModule','DocumentPlugin','DocumentCheckTypeMobile','DocumentOther','DocumentTableVersion','BackupFile','Tester','StoreFeature','UserStoryIds','UserStoryHashtag','DocumentReleaseRequestOnlineID','HasDeployLateReasonLog','HasSwapBackReasonLog','EpicWorkItemId'
)
$dateFields = @('SubmitDate','CompletedDate','CreatedDate','LastModifiedDate','StageOneDate','StageTwoDate','StageThreeDate','StageFourDate')

function Set-Parameter($parameters, [string]$name, [string]$value) {
  $parameters | Add-Member -MemberType NoteProperty -Name $name -Value $value -Force
}

function Update-SharePointAction($action) {
  if (-not $action.inputs) { return }
  if (-not $action.inputs.parameters) { $action.inputs | Add-Member -MemberType NoteProperty -Name parameters -Value ([pscustomobject]@{}) }
  $parameters = $action.inputs.parameters
  foreach ($field in $sourceFields) {
    if ($dateFields -contains $field) {
      Set-Parameter $parameters "item/$field" "@if(empty(item()?['$field']),null,formatDateTime(item()?['$field'],'yyyy-MM-ddTHH:mm:ssZ'))"
    } else {
      Set-Parameter $parameters "item/$field" "@item()?['$field']"
    }
  }
}

function Visit-Node($node) {
  if ($null -eq $node) { return }
  if ($node -is [System.Collections.IEnumerable] -and $node -isnot [string]) {
    foreach ($child in $node) { Visit-Node $child }
    return
  }
  if ($node -isnot [pscustomobject]) { return }
  foreach ($prop in @($node.psobject.Properties)) {
    if ($prop.Name -in @('Create_item','Update_item')) { Update-SharePointAction $prop.Value }
    Visit-Node $prop.Value
  }
}

Visit-Node $definition.properties.definition.actions

$json = $definition | ConvertTo-Json -Depth 100 -Compress
[IO.File]::WriteAllText($definitionPath, $json, (New-Object Text.UTF8Encoding($false)))

$verify = Get-Content $definitionPath -Raw | ConvertFrom-Json
foreach ($actionName in @('Create_item','Update_item')) {
  $found = $false
  $missing = @()
  function Find-Action($node) {
    if ($null -eq $node) { return }
    if ($node -is [System.Collections.IEnumerable] -and $node -isnot [string]) { foreach ($child in $node) { Find-Action $child }; return }
    if ($node -isnot [pscustomobject]) { return }
    foreach ($prop in @($node.psobject.Properties)) {
      if ($prop.Name -eq $actionName) {
        $script:found = $true
        foreach ($field in $sourceFields) { if (-not $prop.Value.inputs.parameters.psobject.Properties.Name.Contains("item/$field")) { $script:missing += $field } }
      }
      Find-Action $prop.Value
    }
  }
  Find-Action $verify.properties.definition.actions
  if (-not $found) { throw "$actionName was not found after build." }
  if ($missing.Count -gt 0) { throw "$actionName is missing mappings: $($missing -join ', ')" }
}

Compress-Archive (Join-Path $work '*') $out -Force
Remove-Item $work -Recurse -Force
Write-Output $out
