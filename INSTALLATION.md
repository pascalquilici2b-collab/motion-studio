# Installation et progression

L'installateur affiche la progression native NSIS pendant l'extraction et la copie de Motion Studio. Lors d'une installation manuelle, la page **Atelier** permet de choisir l'installation des outils. Cette étape ouvre sa propre fenêtre de progression, rattachée à l'installateur.

Les téléchargements, les copies et l'extraction des archives ZIP indiquent les octets réellement transférés. Quand le serveur ne donne pas la taille totale, la quantité reçue reste visible et la barre est indéterminée. Les commandes de dépendances (npm, uv, installateurs externes) affichent leur étape et leurs journaux, sans estimation de pourcentage. Le compteur d'outils terminés représente un nombre d'outils, pas une estimation du temps restant. Le script ne transforme pas les pourcentages imprimés par un outil externe en mesures globales.

**Annuler les outils** interrompt les transferts ou la commande lancée par cette installation. La fenêtre attend la fin du processus avant de confirmer l'annulation. Motion Studio reste installé ; les outils pourront être repris dans Atelier. Les fichiers temporaires de téléchargement sont propres à chaque opération. Un téléchargement ou une copie interrompus ne remplacent pas leur destination existante ; une extraction interrompue peut laisser les fichiers déjà extraits. Aucun dossier utilisateur n'est supprimé pour annuler l'installation.

## Mise à jour depuis l'application

L'appel `quitAndInstall(false, true)` conserve l'installation visible. Dans electron-updater 6.8.12, il transmet `--updated` et `--force-run`, sans `/S`. L'installateur ignore alors la page Atelier et ne lance jamais le provisionnement des outils, même si une sélection précédente subsiste.

Dans les templates assistés locaux d'electron-builder 26.18.0, `--force-run` lance automatiquement l'application seulement en mode silencieux. Pour proposer la relance sur la page finale visible, utiliser `build.nsis.runAfterFinish: true`. Le bouton de fin conserve ainsi le contrôle de l'utilisateur.

## Intégration de l'Atelier dans l'application

L'application peut lancer directement Windows PowerShell, sans fenêtre de console :

```text
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File provision.ps1 -Component comfy -ProgressEvents
```

Les composants sont `blender`, `comfy`, `excalidraw`, `open-design`, `rembg`, `realesrgan`, `remotion`, `hyperframes` ou `all`. `-CheckOnly` reste un contrôle sans installation.

Avec `-ProgressEvents`, chaque événement est une ligne UTF-8 préfixée par `MOTION_INSTALL_PROGRESS `, suivie d'un objet JSON :

```json
{"schemaVersion":1,"component":"comfy","stage":"download","state":"running","label":"Telechargement de ComfyUI.zip","completed":131072,"total":1048576,"unit":"bytes","percent":12.5,"completedComponents":0,"totalComponents":1}
```

- `stage` décrit l'étape : `prepare`, `download`, `copy`, `extract`, `command`, `verify`, `component` ou `complete`.
- `state` vaut `running`, `done`, `error` ou `cancelled`. Un composant intermédiaire de `all` ne produit pas de `done` global.
- `completed` et `total` sont des nombres d'octets pour `unit: "bytes"`, ou des nombres d'outils pour `unit: "components"`. `unit` et `total` peuvent être `null`.
- `percent` est calculé uniquement si `total > 0`, sinon il vaut `null`. Il concerne l'étape courante et ne représente jamais une estimation du temps total.
- `completedComponents` et `totalComponents` décrivent le lot demandé, y compris les outils déjà présents qui sont conservés.

Les autres lignes restent des journaux ordinaires. Le lecteur doit assembler les lignes entre plusieurs blocs stdout ; une ligne ou un événement `done` ne suffit pas à confirmer la réussite. Attendre la fermeture du processus avec le code **0**. Les codes **1** et **2** indiquent respectivement une erreur et une annulation. Les commandes restent masquées, sans interprétation des arguments par un shell.

Options supplémentaires :

- `-ProgressFile <chemin>` écrit le même objet dans un fichier instantané, remplacé atomiquement. Le dossier parent doit exister. Chaque invocation concurrente doit avoir son propre fichier.
- `-CancelFile <chemin>` désigne un signal d'annulation : créer ce fichier pour demander l'arrêt. Utiliser un chemin unique, absent au démarrage.

L'interface autonome `provision-ui.ps1 -Component all -OwnerHandle <HWND>` lance un enfant PowerShell avec `UseShellExecute=false` et `CreateNoWindow=true`. Elle utilise un dossier temporaire unique et ne nettoie que ses deux fichiers de communication puis ce dossier s'il est vide, sans suppression récursive. Elle attend un état `done` **et** une sortie 0 avant d'afficher la réussite. Après une demande d'annulation, elle accorde 15 secondes à l'arrêt coopératif avant d'arrêter uniquement son propre arbre de processus.

## Ressources à embarquer

Conserver `provision.ps1` et ses ressources existantes ; ajouter à `build.extraResources` : `provision-progress.ps1`, `provision-ui.ps1` et `INSTALLATION.md`. Ces scripts utilisent les bibliothèques Windows/.NET existantes, sans nouveau moteur ni package.

Les tests ciblés `tests/provision-progress.test.cjs` utilisent des fichiers temporaires, un serveur HTTP de boucle locale et des sous-processus de simulation. Ils n'installent pas d'outils et ne lancent aucun service utilisateur.
