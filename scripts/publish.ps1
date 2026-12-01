param([string]$Version=$env:MOTION_PUBLISH_VERSION,[string]$Message=$env:MOTION_PUBLISH_MESSAGE)
$ErrorActionPreference='Stop'
$studioRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Push-Location $studioRoot
try {
 $repoTop=(& git rev-parse --show-toplevel).Trim()
 if ($LASTEXITCODE -ne 0 -or [IO.Path]::GetFullPath($repoTop) -ne $studioRoot) { throw 'Lancer depuis le dépôt Motion Studio.' }
 $branch=(& git branch --show-current).Trim()
 if ($branch -ne 'main') { throw 'La publication attend la branche main.' }
 $remote=(& git remote get-url origin).Trim()
 if ($remote -notin @('https://github.com/pascalquilici2b-collab/motion-studio.git','git@github.com:pascalquilici2b-collab/motion-studio.git')) { throw 'Dépôt distant inattendu.' }
 & git fetch origin main
 if ($LASTEXITCODE -ne 0) { throw 'Impossible de vérifier la branche distante.' }
 & git merge-base --is-ancestor origin/main HEAD
 if ($LASTEXITCODE -ne 0) { throw 'La branche distante a évolué. Intégrer ses changements avant publication.' }
 if ($Version) { & node scripts/repository.cjs bump $Version; if ($LASTEXITCODE -ne 0) { throw 'Version refusée.' } }
 & node scripts/repository.cjs audit
 if ($LASTEXITCODE -ne 0) { throw 'Vérification des fichiers refusée.' }
 if (-not $Message) { $Message='Mise à jour de Motion Studio' }
 & git add --all
 if ($LASTEXITCODE -ne 0) { throw 'Préparation du commit impossible.' }
 & git diff --cached --quiet
 if ($LASTEXITCODE -eq 1) { & git commit -m $Message; if ($LASTEXITCODE -ne 0) { throw 'Commit impossible.' } }
 elseif ($LASTEXITCODE -ne 0) { throw 'Lecture des changements impossible.' }
 & git push origin main
 if ($LASTEXITCODE -ne 0) { throw 'Envoi refusé. Aucun forçage effectué.' }
 Write-Output 'Sources envoyées. GitHub effectue les tests, la construction et la publication.'
 Write-Output 'Suivi : https://github.com/pascalquilici2b-collab/motion-studio/actions'
} finally { Pop-Location }
