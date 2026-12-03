$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$src=Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.35.zip'
$work=Join-Path $root 'artifacts\power-automate\_work\project-planning-v1.0.40'
$out=Join-Path $root 'artifacts\power-automate\OperationsHub-ProjectPlanningDeploymentNotificationv1.0.40.zip'
$old='2fb9bed9-a87c-47db-866b-25147829f6e5'; $new='9d4a2c41-2f0b-4d1d-9d4e-5c9b7f612a40'
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue; Remove-Item $out -Force -ErrorAction SilentlyContinue
Expand-Archive $src $work -Force
$oldDir=Join-Path $work "Microsoft.Flow\flows\$old"; $newDir=Join-Path $work "Microsoft.Flow\flows\$new"; Rename-Item $oldDir $new

function Replace-Raw([string]$path,[string]$from,[string]$to) { $x=[IO.File]::ReadAllText($path); if(!$x.Contains($from)){throw "Missing replacement text in $path"}; $x=$x.Replace($from,$to); [IO.File]::WriteAllText($path,$x,(New-Object Text.UTF8Encoding($false))) }
$rm=Join-Path $work 'manifest.json'
Replace-Raw $rm 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.35' 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.40'
Replace-Raw $rm $old $new
$fm=Join-Path $work 'Microsoft.Flow\flows\manifest.json'; Replace-Raw $fm $old $new
$df=Join-Path $newDir 'definition.json'
Replace-Raw $df 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.35' 'OperationsHub-ProjectPlanningDeploymentNotificationv1.0.40'
Replace-Raw $df '"contentVersion":"1.0.35"' '"contentVersion":"1.0.40"'
Replace-Raw $df '"name":"7868ca08-280f-446a-98a1-2111f168fc90"' ('"name":"'+$new+'"')
Replace-Raw $df '"id":"/providers/Microsoft.Flow/flows/7868ca08-280f-446a-98a1-2111f168fc90"' ('"id":"/providers/Microsoft.Flow/flows/'+$new+'"')
$d=[IO.File]::ReadAllText($df)
$needle = '"item/SourceStatus":"@item()?[' + '\u0027Status\u0027' + ']","item/SourceLastModified"'
$insert = '"item/PreviousSourceStatus":"@first(body(' + '\u0027Get_items_for_row\u0027' + ')?[' + '\u0027value\u0027' + '])?[' + '\u0027SourceStatus\u0027' + ']","item/TransitionKey":"@if(and(equals(first(body(' + '\u0027Get_items_for_row\u0027' + ')?[' + '\u0027value\u0027' + '])?[' + '\u0027SourceStatus\u0027' + '],400),equals(item()?[' + '\u0027Status\u0027' + '],410)),concat(string(item()?[' + '\u0027ID\u0027' + ']),' + '\u0027-400-410-\u0027' + ',formatDateTime(utcNow(),' + '\u0027yyyyMMddHHmmss\u0027' + ')),first(body(' + '\u0027Get_items_for_row\u0027' + ')?[' + '\u0027value\u0027' + '])?[' + '\u0027TransitionKey\u0027' + '])","item/SourceStatus":"@item()?[' + '\u0027Status\u0027' + ']","item/SourceLastModified"'
if(!$d.Contains($needle)){throw 'Update mapping anchor not found'}
$d=$d.Replace($needle,$insert); [IO.File]::WriteAllText($df,$d,(New-Object Text.UTF8Encoding($false)))
Compress-Archive (Join-Path $work '*') $out -Force
Write-Output $out
