$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$base = Join-Path $root 'artifacts/power-automate'
$src = Join-Path $base 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.79-LINE-Custom-Auth-Import.zip'
$work = Join-Path $base '_work/project-planning-v1.0.82-line-paused'
$out = Join-Path $base 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.82-LINE-Paused-Import.zip'
$oldId = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.79-LINE-Custom-Auth'
$newId = 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.82-LINE-Paused'
if (-not (Test-Path -LiteralPath $src)) { throw "Missing source package: $src" }
if (Test-Path -LiteralPath $out) { throw "Refusing to overwrite $out" }
$all = @(Get-ChildItem $base -Recurse -File -Filter '*.zip' | Where-Object Name -match '^OperationsHub-ProjectPlanningDeploymentNotificationv(\d+)\.(\d+)\.(\d+)(?:-|_)' | ForEach-Object { [version]::new([int]$Matches[1],[int]$Matches[2],[int]$Matches[3]) })
$latest = $all | Sort-Object -Descending | Select-Object -First 1
if ($latest -ne [version]'1.0.81') { throw "Expected latest component version 1.0.81; found $latest" }
if (Test-Path $work) { throw "Inspect existing work folder before continuing: $work" }
New-Item -ItemType Directory -Path $work -Force | Out-Null
try {
  Expand-Archive -LiteralPath $src -DestinationPath $work
  $flowRoot = Join-Path $work 'Microsoft.Flow/flows'
  Rename-Item -LiteralPath (Join-Path $flowRoot $oldId) -NewName $newId
  foreach ($p in @((Join-Path $work 'manifest.json'),(Join-Path $flowRoot 'manifest.json'))) {
    $s=[IO.File]::ReadAllText($p).Replace($oldId,$newId)
    [IO.File]::WriteAllText($p,$s,[Text.UTF8Encoding]::new($false))
  }
  $mp=Join-Path $work 'manifest.json'; $manifest=Get-Content $mp -Raw|ConvertFrom-Json -Depth 100
  $manifest.details.displayName=$newId
  $manifest.resources.PSObject.Properties[$newId].Value.details.displayName=$newId
  $manifest.details.description='Preserves Teams and SharePoint, retains all LINE configuration and result tracking, and terminates the event flow before the LINE HTTP action.'
  $manifest|ConvertTo-Json -Depth 100|Set-Content $mp -Encoding utf8NoBOM
  $dp=Join-Path (Join-Path $flowRoot $newId) 'definition.json'; $def=Get-Content $dp -Raw|ConvertFrom-Json -Depth 100
  $def.name=$newId; $def.id="/providers/Microsoft.Flow/flows/$newId"; $def.properties.displayName=$newId
  $flow=$def.properties.definition; $flow.contentVersion='1.0.82'
  $flow.parameters | Add-Member -MemberType NoteProperty -Name 'lineNotificationEnabled' -Value ([pscustomobject]@{defaultValue=$false;type='Bool'}) -Force
  $notify=$flow.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210
  $http=$notify.actions.HTTP_Send_LINE
  if (-not $http) { throw 'HTTP_Send_LINE action missing from source flow.' }
  $lineCondition=$notify.actions.Condition_LINE_Succeeded
  if (-not $lineCondition) { throw 'Condition_LINE_Succeeded action missing from source flow.' }
  $http.runAfter=[ordered]@{}
  $lineCondition.runAfter=[ordered]@{HTTP_Send_LINE=@('Succeeded','Failed','TimedOut')}
  $pausedCondition=[ordered]@{
    runAfter=[ordered]@{Update_Teams_Sent=@('Succeeded')}
    type='If'
    expression=[ordered]@{equals=@("@parameters('lineNotificationEnabled')",$true)}
    actions=[ordered]@{HTTP_Send_LINE=$http;Condition_LINE_Succeeded=$lineCondition}
    else=[ordered]@{actions=[ordered]@{}}
  }
  $notify.actions.PSObject.Properties.Remove('HTTP_Send_LINE')
  $notify.actions.PSObject.Properties.Remove('Condition_LINE_Succeeded')
  $notify.actions | Add-Member -MemberType NoteProperty -Name 'Condition_LINE_Enabled' -Value $pausedCondition -Force
  $json=$def|ConvertTo-Json -Depth 100 -Compress; [IO.File]::WriteAllText($dp,$json,[Text.UTF8Encoding]::new($false))
  $verify=Get-Content $dp -Raw|ConvertFrom-Json -Depth 100
  $check=$verify.properties.definition.actions.Apply_to_each_SourceRow.actions.Condition_SourceItemExists.actions.Condition_StatusChanged.actions.Condition_Notify_400_to_210
  $gate=$check.actions.Condition_LINE_Enabled
  if ($verify.properties.definition.contentVersion -ne '1.0.82' -or $verify.properties.displayName -ne $newId -or $verify.properties.definition.parameters.lineNotificationEnabled.defaultValue -ne $false -or -not $gate.actions.HTTP_Send_LINE -or -not $gate.actions.Condition_LINE_Succeeded -or $gate.expression.equals[0] -ne "@parameters('lineNotificationEnabled')") { throw 'LINE pause verification failed.' }
  [IO.Compression.ZipFile]::CreateFromDirectory($work,$out,[IO.Compression.CompressionLevel]::Optimal,$false)
  $zip=[IO.Compression.ZipFile]::OpenRead($out)
  try { $e=$zip.GetEntry("Microsoft.Flow/flows/$newId/definition.json"); if(-not $e){throw 'Flow definition missing in archive'}; $r=[IO.StreamReader]::new($e.Open()); try{$z=$r.ReadToEnd()|ConvertFrom-Json -Depth 100}finally{$r.Dispose()}; if($z.properties.definition.contentVersion -ne '1.0.82'){throw 'Archive version mismatch'} } finally {$zip.Dispose()}
  Write-Output $out
} finally { if(Test-Path $work){Remove-Item $work -Recurse -Force} }
