param(
    [Parameter(Mandatory = $true)]
    [string]$Image
)

$ErrorActionPreference = 'Stop'
$cluster = 'inventory-local'
$context = "k3d-$cluster"
$manifests = Join-Path $PSScriptRoot '../deploy/k8s'

kubectl --context $context cluster-info
if ($LASTEXITCODE -ne 0) { throw "Cannot connect to $context" }

docker pull $Image
if ($LASTEXITCODE -ne 0) { throw "Cannot pull $Image" }

k3d image import $Image -c $cluster
if ($LASTEXITCODE -ne 0) { throw 'Image import failed' }

kubectl --context $context apply -f "$manifests/resources.yaml"
if ($LASTEXITCODE -ne 0) { throw 'Applying Kubernetes resources failed' }

$deployment = kubectl set image --local -f "$manifests/deployment.yaml" "inventory=$Image" -o yaml
if ($LASTEXITCODE -ne 0) { throw 'Cannot prepare deployment manifest' }

$deployment | kubectl --context $context apply -f -
if ($LASTEXITCODE -ne 0) { throw 'Applying Deployment failed' }

kubectl --context $context -n inventory rollout status deployment/inventory --timeout=240s
if ($LASTEXITCODE -ne 0) { throw 'Inventory rollout failed' }
