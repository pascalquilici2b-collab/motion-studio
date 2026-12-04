# Motion Studio

Version 0.9 : importez des dossiers et ZIP mêlant médias et documents de référence. Les fichiers non exploitables sont ignorés. Le scénario reformulé et le PC guident la présélection des outils ; les compléments facultatifs apparaissent en ambre et les choix manuels restent prioritaires.

Application Windows de montage et de motion design, commune à Claude Code et Codex.

**[Télécharger la dernière version](https://github.com/pascalquilici2b-collab/motion-studio/releases/latest)** · [Guide](GUIDE.md) · [Publication](PUBLISHING.md)

La version 0.6 ajoute le diagnostic du PC, un choix de calcul ComfyUI vérifié, des icônes cohérentes et plusieurs corrections d’import, de sauvegarde et d’annulation. Voir [la configuration matérielle](HARDWARE.md) et [la revue](docs/REVIEW-0.6.md).

La version 0.5 a ajouté huit directions visuelles pour Claude et Codex, des consignes conservées dans les projets partagés, les aides de mouvement musical et deux compétences pour le rythme et le jeu des personnages. Les huit ressources étudiées sont accessibles dans Styles → Références ; [détail des choix d’intégration](docs/REFERENCES-0.5.md).

## Installer
1. Télécharger **[Motion-Studio-Setup.exe](https://github.com/pascalquilici2b-collab/motion-studio/releases/latest/download/Motion-Studio-Setup.exe)**. Aucun compte GitHub n’est nécessaire.
2. Lancer l’installateur. Les outils complémentaires peuvent être installés depuis son écran Atelier ou depuis l’application.
3. Connecter son propre compte Claude Code ou Codex, puis utiliser Assistant → Configurer le dossier.

Les projets et médias sont conservés dans le profil Windows lors d’une mise à jour. Les modèles génératifs ComfyUI restent à choisir. L’installateur n’est pas signé. Aucun compte n’est inclus.

## Développer
Windows x64, Node 24, Git. Depuis ce dossier :

~~~powershell
npm ci
npm start
npm test
npm run dist
~~~

Le dépôt contient les sources de l’application, les bibliothèques et compétences intégrées, les tests et les scripts d’installation. Les binaires volumineux sont joints aux Releases. Les programmes externes sont récupérés auprès de leurs éditeurs par provision.ps1.

## Mises à jour
Après une modification validée, lancer **PUBLIER.cmd** ou le script décrit dans [PUBLISHING.md](PUBLISHING.md). Il crée le commit et pousse les sources. GitHub teste, construit puis publie automatiquement une nouvelle version quand le numéro change. Une version publiée n’est jamais remplacée silencieusement.

Les collègues conservent le même lien de téléchargement. Depuis la version 0.7, l’application propose les nouvelles versions : téléchargement, enregistrement du projet puis installation après leur validation.

## Licences
Voir [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) et les licences des composants. L’accès public au dépôt ne remplace pas les licences de distribution ou d’utilisation des outils.

![Aperçu du studio](docs/studio.png)
