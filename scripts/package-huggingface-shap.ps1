param([string]$OutputDirectory)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $OutputDirectory) {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmssfff'
    $OutputDirectory = Join-Path $root "ml/artifacts/oelm-shap-space-$stamp"
}
if ((Test-Path -LiteralPath $OutputDirectory) -or (Test-Path -LiteralPath "$OutputDirectory.zip")) {
    throw "The output folder or archive already exists: $OutputDirectory"
}

$bundle = (New-Item -ItemType Directory -Path $OutputDirectory).FullName
$modelTarget = (New-Item -ItemType Directory -Path (Join-Path $bundle 'binary_models')).FullName
$template = Join-Path $root 'deploy/huggingface-shap'
foreach ($file in 'Dockerfile', 'README.md', 'shap_space.py') {
    Copy-Item -LiteralPath (Join-Path $template $file) -Destination $bundle
}
foreach ($file in 'requirements-worker.txt', 'oelm_explanations.py') {
    Copy-Item -LiteralPath (Join-Path $root $file) -Destination $bundle
}
foreach ($file in 'feature_order.json', 'model_config.json', 'model_binary_Boredom.ubj',
    'model_binary_Engagement.ubj', 'model_binary_Confusion.ubj', 'model_binary_Frustration.ubj') {
    Copy-Item -LiteralPath (Join-Path $root "binary_models/$file") -Destination $modelTarget
}
Compress-Archive -Path (Join-Path $bundle '*') -DestinationPath "$bundle.zip"
Write-Output $bundle
Write-Output "$bundle.zip"
