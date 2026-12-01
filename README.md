# Motion Studio

Application Windows de montage et de motion design, commune à Claude Code et Codex.

**[Télécharger la dernière version](https://github.com/pascalquilici2b-collab/motion-studio/releases/latest)** · [Guide](GUIDE.md) · [Publication](PUBLISHING.md)

## Installer
1. Se connecter à GitHub avec un compte autorisé sur ce dépôt privé.
2. Télécharger **Motion-Studio-Setup.exe** dans la dernière version.
3. Lancer l’installateur. Les outils complémentaires peuvent être installés depuis son écran Atelier ou depuis l’application.
4. Connecter son propre compte Claude Code ou Codex, puis utiliser Assistant → Configurer le dossier.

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

Les collègues conservent le même lien de téléchargement. Ils installent la nouvelle version avec le nouvel exécutable ; cette version ne dispose pas d’une mise à jour silencieuse du logiciel lui-même.

## Licences
Voir [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) et les licences des composants. Le caractère privé de ce dépôt ne remplace pas les licences de distribution ou d’utilisation des outils.

![Aperçu du studio](docs/studio.png)
