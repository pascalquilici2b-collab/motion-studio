# Publier une mise à jour

Dépôt public : https://github.com/pascalquilici2b-collab/motion-studio
Téléchargement permanent : https://github.com/pascalquilici2b-collab/motion-studio/releases/latest
Exécutable permanent : https://github.com/pascalquilici2b-collab/motion-studio/releases/latest/download/Motion-Studio-Setup.exe

## Depuis le poste de développement
Modifier les sources de ce dossier, puis :

~~~powershell
.\scripts\publish.ps1 -Version 0.5.1 -Message 'Amélioration du montage'
~~~

Le script vérifie le dépôt et la branche, synchronise les versions de l’application et du plugin, lance les contrôles de publication, crée le commit et pousse vers main. Les tests complets et la compilation s’exécutent ensuite sur GitHub. Sans -Version, seules les sources changent ; il n’y aura pas de nouvelle Release si ce numéro est déjà publié.

PUBLIER.cmd demande le numéro et le message. Claude/Codex doivent effectuer cette publication après les futures mises à jour terminées et testées demandées par Pascal, conformément à AGENTS.md. Aucun surveillant de fichiers ne pousse des travaux inachevés.

## Sur GitHub
Le workflow Windows vérifie les sources, lance les tests sans appel de compte IA, construit l’installateur et teste un montage dans l’application empaquetée. Le job de publication dispose seul du droit d’écriture. Il crée un brouillon, envoie les fichiers, puis rend la version disponible après upload. Une version existante est conservée ; augmenter le numéro pour une nouvelle livraison.

Une reprise de brouillon exige le même commit de sources. Les empreintes de l’installateur sont vérifiées avant et après l’envoi ; une ancienne version ne remplace jamais le dernier téléchargement.

Les essais nécessitant les modèles locaux de détourage/agrandissement et les comptes Claude/Codex restent des vérifications sur le poste équipé. Ils ne sont pas déclarés réussis par les tests hébergés.

## Accès des collègues
Le dépôt et les téléchargements sont publics à la demande de Pascal. Aucun compte GitHub ni invitation n’est nécessaire pour télécharger l’installateur. Les droits de modification restent réservés aux personnes autorisées. Aucun jeton privé n’est intégré à l’application ou partagé dans un lien.

## Publication locale de secours
Si GitHub Actions est indisponible, construire et tester localement, puis utiliser gh release create/upload/edit avec une Release brouillon. N’envoyer que l’installateur, les empreintes, les guides et exemples explicitement destinés à la distribution. Vérifier le SHA-256 publié. Ne pas remplacer un exécutable déjà publié : créer un nouveau numéro.
