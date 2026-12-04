# Publier une mise à jour

Dépôt public : https://github.com/pascalquilici2b-collab/motion-studio
Téléchargement permanent : https://github.com/pascalquilici2b-collab/motion-studio/releases/latest
Exécutable permanent : https://github.com/pascalquilici2b-collab/motion-studio/releases/latest/download/Motion-Studio-Setup.exe

## Depuis le poste de développement
Modifier les sources de ce dossier, puis :

~~~powershell
.\scripts\publish.ps1 -Version 0.10.0 -Message 'Mises à jour de Motion Studio'
~~~

Le script vérifie le dépôt et la branche, synchronise les versions de l’application et du plugin, lance les contrôles de publication, crée le commit et pousse vers main. Les tests complets et la compilation s’exécutent ensuite sur GitHub. Sans -Version, seules les sources changent ; il n’y aura pas de nouvelle Release si ce numéro est déjà publié.

PUBLIER.cmd demande le numéro et le message. Claude/Codex doivent effectuer cette publication après les futures mises à jour terminées et testées demandées par Pascal, conformément à AGENTS.md. Aucun surveillant de fichiers ne pousse des travaux inachevés.

## Sur GitHub
Le workflow Windows vérifie les sources, lance les tests sans appel de compte IA, construit l’installateur et teste un montage dans l’application empaquetée. Le job de publication dispose seul du droit d’écriture. Il crée un brouillon, envoie les fichiers, puis rend la version disponible après upload. Une version existante est conservée ; augmenter le numéro pour une nouvelle livraison.

Une reprise de brouillon exige le même commit de sources. Les empreintes de l’installateur sont vérifiées avant et après l’envoi ; une ancienne version ne remplace jamais le dernier téléchargement.

## Métadonnées de mise à jour à partir de 0.7

Le build conserve son nom versionné `Motion-Studio-<version>-Setup.exe`. Après les tests de l’application distribuée, dont `tests/updates.e2e.cjs` en dernier, le workflow copie cet EXE sous l’alias public `Motion-Studio-Setup.exe`. Il produit `SHA256.txt`, `version.json`, puis `latest.yml` depuis les octets de cet alias exact.

La commande de préparation utilise seulement les modules intégrés à Node :

~~~powershell
$releaseDate=git show -s --format=%cI $env:GITHUB_SHA
node scripts/release.cjs prepare release-files $version $env:GITHUB_SHA $releaseDate
~~~

`latest.yml` est écrit en JSON, une syntaxe YAML valide. Il contient la version stable, un unique fichier nommé `Motion-Studio-Setup.exe`, sa taille et son SHA-512 en base64, les champs de compatibilité `path` et `sha512`, et la date du commit normalisée en UTC. Une reprise avec le même EXE et le même commit produit les mêmes données. Aucun fichier blockmap ni téléchargement différentiel n’est nécessaire.

Le job de publication installe Node, sans `npm ci`. Avant tout envoi, il contrôle la liste exacte des fichiers, le commit et le SHA-256 existants, ainsi que l’URL relative exacte, la version, la taille, les deux SHA-512 et la date du manifeste. Avant de rendre le brouillon public, il vérifie aussi les empreintes GitHub de l’EXE et de `latest.yml`. Une release déjà publiée reste intacte, même si elle ne contient pas encore ce manifeste.

Le flux utilisé par l’application est `https://github.com/pascalquilici2b-collab/motion-studio/releases/latest/download/`. Une future release stable plus récente, validée et publiée comme dernière version avec son manifeste, permettra à Motion Studio 0.7 et aux versions suivantes de proposer la mise à jour. Les installations 0.6 doivent d’abord installer 0.7 une fois manuellement ; publier `latest.yml` ne leur ajoute pas rétroactivement cette fonction.

Les essais nécessitant les modèles locaux de détourage/agrandissement et les comptes Claude/Codex restent des vérifications sur le poste équipé. Ils ne sont pas déclarés réussis par les tests hébergés.

## Icône Windows

Le logo source est `ui/logo.png`. `electron scripts/icon.cjs` le convertit, sans redessiner le visuel, en `assets/icon.png` et `assets/icon.ico` (16 à 256 pixels). Ces fichiers servent à la fenêtre, au favicon, à l’exécutable et aux icônes de l’installateur/désinstallateur. L’identifiant Windows reste `com.cdinnov.motionstudio`, identique à celui des raccourcis.

## Accès des collègues
Le dépôt et les téléchargements sont publics à la demande de Pascal. Aucun compte GitHub ni invitation n’est nécessaire pour télécharger l’installateur. Les droits de modification restent réservés aux personnes autorisées. Aucun jeton privé n’est intégré à l’application ou partagé dans un lien.

## Publication locale de secours
Si GitHub Actions est indisponible, construire et tester localement, préparer exactement les mêmes fichiers et lancer la commande `prepare` ci-dessus avec la date du commit concerné. Publier le brouillon avec `scripts/release.cjs` et les variables `GH_REPO`, `VERSION`, `TARGET_COMMIT`, pour conserver toutes les vérifications. Inclure `latest.yml` avec l’alias EXE, les empreintes, les guides et l’exemple autorisé. Ne pas remplacer une release publiée : créer un nouveau numéro.
