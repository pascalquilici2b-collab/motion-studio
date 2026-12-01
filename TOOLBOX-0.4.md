# Motion Studio 0.4 · Toolbox et traitements locaux

## Contrat livré et raccordement principal

Cette livraison ne modifie que `toolbox.cjs`, `tool-actions.cjs`, l'extension de `provision.ps1`, `tests/toolbox.test.cjs`, `plugin/library/motion-playbook/**` et ce document. Le catalogue, main, le bridge, les boutons, le paquet et l'interface restent à raccorder par l'intégration principale. Aucun montage partagé n'est sauvegardé par ces modules. Aucun assistant ou modèle distant n'a été appelé. Les tests de détourage et d'agrandissement exécutent uniquement les modèles locaux explicitement demandés.

```js
const toolbox = require('./toolbox.cjs');
const {processMedia} = require('./tool-actions.cjs');

const inventory = toolbox.list(resources); // synchrone, tableau
const diagnostics = await toolbox.doctor(); // tableau, compatible sans argument
// Ou, explicitement :
const diagnosticsForResources = await toolbox.doctor(resources, {
  vendorDir: require('node:path').join(__dirname, 'vendor'),
  timeoutMs: 30000,
});

const controller = new AbortController();
const result = await processMedia('remove-background', inputPath, newOutputPngPath, {
  signal: controller.signal,
  onProgress: event => console.log(event),
});
// Autre action : 'upscale'. controller.abort() annule avant publication.
```

Signatures :

- `list(resources?, options?) -> Item[]`.
- `doctor(resources?, options?) -> Promise<Item[]>`.
- `paths(resources?, options?) -> chemins absolus`, dont `rembgPython`, `rembgModel`, `realesrgan`, `realesrganModels`, `remotionHome`, `hyperframesHome`, `vendorDir`.
- `processMedia(kind, input, output, {signal?, onProgress?, timeoutMs?}?) -> Promise<Result>`.

Sans argument, `resources` est `process.resourcesPath` si ce dossier contient `plugin`, sinon le dossier du module. `vendorDir` vaut **toujours `__dirname/vendor` par défaut**, indépendamment des ressources externes. Le code Electron lit les sources avec son `fs` compatible asar, puis les transmet à l'analyseur Node par stdin : le diagnostic ne demande pas à un programme externe d'ouvrir un chemin virtuel dans asar.

Options d'inventaire : `vendorDir`, `root` (racine projet contenant node_modules; parent des ressources par défaut), `localAppData` (parent de MotionStudio). Options supplémentaires de diagnostic : `timeoutMs` (30 s par sonde), `node` (exécutable pour l'analyse JavaScript), `ports` (ports locaux des quatre services; surtout pour tests). Ces options appartiennent à l'application de confiance; ne pas les exposer directement à du contenu importé. `doctor()` reste utilisable tel quel par main; `doctor(resources)` rend le choix de la bibliothèque explicite.

Un item contient au minimum `{id, name, installed, kind: 'guide'|'engine', detail, source}`. Il peut aussi fournir `path`, `requirements`, `license`, `version`, `origin`, `guidePath`, `guideAvailable`, `installPath`, `installComponent`. Pour un guide, `installed` signifie document local non vide. Pour un moteur, ce champ exige ses fichiers nécessaires; il ne promet ni service démarré, ni GPU opérationnel, ni modèle ComfyUI disponible.

`doctor` ajoute `checks` et `state` : `guide`, `missing`, `broken`, `unknown` (sonde expirée), `offline` (service non reconnu/arrêté), `available` (JavaScript analysé, rendu non exercé), `ready` (sondes indiquées réussies). Lire les contrôles individuels : **`ready` sur ncnn signifie aide exécutable reconnue, pas benchmark ni essai GPU**. Les essais réels sont documentés plus bas. Une API déjà ouverte est sondée même si ses fichiers d'installation ne sont pas trouvés; l'état local reste `missing` dans ce cas.

Blender : version de l'exécutable et ping non mutatif du connecteur TCP 9876. ComfyUI : Python et forme reconnue de `/system_stats` sur 8188; pas de requête de génération. Open Design : exécutable en mode Node et `/api/health` sur 7456. Excalidraw : fichiers Vite/Excalidraw et page HTTP identifiée sur 5179; aucune API health n'est inventée. Les réponses HTTP sont bornées et les ports ouverts ne suffisent pas. Aucun service n'est démarré, aucun module actif n'est sélectionné.

L'intégration principale doit inclure les deux `.cjs` dans son paquet et ajouter au catalogue `motion-playbook`, `file: library/motion-playbook/SKILL.md`, `location: bundled`. Les identifiants d'installation à autoriser sont `rembg`, `realesrgan`, `remotion`, `hyperframes`. Leur présence dans toolbox ne crée pas de nouveaux outils MCP. Pour intégrer une sortie média : importer, attendre la fin d'import, relire la révision du projet, puis appliquer le changement; ne pas écraser le projet depuis un instantané périmé.

## Inventaire honnête

Le brief nomme 16 ressources distinctes; le tweet et sa liste exacte de quinze dépôts ne sont pas fournis. L'inventaire conserve les noms explicitement demandés et ajoute le guide local Motion Playbook (17 entrées), sans fabriquer une correspondance au tweet.

| ID | Nature et détection | Source / licence à conserver |
|---|---|---|
| anidoodle | Guide existant `plugin/library/anidoodle/SKILL.md` | [Anidoodle](https://github.com/alexgreensh/anidoodle), Apache-2.0; médias sous notices distinctes |
| papercraft | Guide existant | [Papercraft](https://github.com/xikhar/papercraft), MIT |
| mg-styles | Bibliothèque `plugin/library/mg-styles-15/SKILL.md` : 15 prompts originaux, grille de revue et modèle de brief embarqués; films et audio non inclus | [mg-styles-15](https://github.com/Vincentwei1021/mg-styles-15), MIT · Vincentwei1021; licence embarquée |
| unslop | Guide existant | [Unslop](https://github.com/heydamir/unslop), CC-BY-4.0, crédit Damir Sokolovsky |
| hallmark | Guide existant | [Hallmark](https://github.com/Nutlope/hallmark), MIT |
| motion-playbook | Guide original local commun à Claude et Codex | Ne remplace pas les licences des ressources utilisées |
| blender | Exécutable sous MotionStudio/blender, sondes séparées | [Blender](https://projects.blender.org/blender/blender), GPL-3.0-or-later |
| comfy | Python isolé + ComfyUI/main.py | [ComfyUI](https://github.com/Comfy-Org/ComfyUI), GPL-3.0; modèles séparés |
| excalidraw | Vite et entrée Excalidraw sous MotionStudio/excalidraw | [Excalidraw](https://github.com/excalidraw/excalidraw), MIT |
| open-design | LocalAppData/Programs/Open Design/Open Design.exe; données sous MotionStudio/open-design-data | [Open Design](https://github.com/nexu-io/open-design), [Apache-2.0 amont](https://github.com/nexu-io/open-design/blob/main/LICENSE); vérifier la distribution utilisée |
| three | `vendor/three.module.js` **et** `vendor/three.core.js`; sinon paquet local | [Three.js](https://github.com/mrdoob/three.js), MIT; r187 observé |
| gsap | `vendor/gsap.min.js`; sinon paquet local | [GSAP](https://github.com/greensock/GSAP), [licence standard](https://gsap.com/standard-license); 3.15.1 observé |
| lottie | `vendor/lottie.min.js`; sinon lottie-web local | [Lottie](https://github.com/airbnb/lottie-web), MIT; 5.13.0 observé |
| remotion | Paquet racine, sinon runtime isolé avec son CLI | [Remotion](https://github.com/remotion-dev/remotion), licence propre dans LICENSE.md; conditions professionnelles à consulter |
| hyperframes | Paquet racine, dossier hyperframes/node_modules, puis runtime isolé | [HyperFrames](https://github.com/heygen-com/hyperframes), Apache-2.0 |
| rembg | Python isolé + modèle u2netp avec SHA256 vérifié | [rembg](https://github.com/danielgatis/rembg), MIT; [U-2-Net](https://github.com/xuebinqin/U-2-Net/blob/master/LICENSE), Apache-2.0 |
| realesrgan | Exécutable officiel ncnn et fichiers x4plus `.param`/`.bin` | [Wrapper ncnn Vulkan](https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan/blob/master/LICENSE), MIT; [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN/blob/master/LICENSE), BSD-3-Clause; dépendances avec leurs notices |

Remotion et HyperFrames exposent toujours `guideAvailable` séparément de `installed`. Les guides peuvent donc être embarqués sur le poste d'un collègue alors que les moteurs restent absents. Aucune commande npx, installation globale ou bibliothèque trouvée au hasard dans le profil ne sert de preuve d'installation. Les versions vendor sont lues dans les fichiers, non reprises du brief.

## Installation optionnelle, hors du paquet

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\provision.ps1 -Component rembg
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\provision.ps1 -Component realesrgan
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\provision.ps1 -Component remotion
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\provision.ps1 -Component hyperframes
# Installation complete explicitement demandee, apres l'installation de l'application :
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\provision.ps1 -Component all
```

`-CheckOnly` annonce les prérequis, sans télécharger ni prétendre avoir testé l'installation. Sur demande explicite, **`all` couvre désormais huit composants**, dans cet ordre : `blender`, `comfy`, `excalidraw`, `open-design`, `rembg`, `realesrgan`, `remotion`, `hyperframes`. Il évite les composants dont les fichiers requis sont déjà présents (modèles et reçus inclus pour les nouveaux composants) et s'arrête sur erreur. Il est destiné au wrapper d'installation de l'atelier complet après NSIS; il n'a pas été exécuté globalement sur ce PC. Les bibliothèques vendor et les guides sont livrés par l'application et ne demandent pas d'installation séparée. Aucun achat, attribution de licence commerciale ou appel à un assistant n'est réalisé par `all`; les conditions propres à chaque outil, notamment Remotion, restent applicables.

Les quatre nouveaux composants ne modifient aucun profil commun, registre, PATH persistant, environnement Python partagé ou dossier projet. Les comportements historiques des installateurs Blender/ComfyUI/Excalidraw/Open Design restent distincts. Les données d'installation et les essais synthétiques résident dans LocalAppData. Les variables de processus et caches restent propres à l'installation.

Chemins relatifs à `%LOCALAPPDATA%/MotionStudio` :

| Composant | Exécutable / modèle / preuve |
|---|---|
| rembg | `rembg/venv/Scripts/python.exe`, Python géré dans `rembg/python`, modèle `rembg/models/u2netp.onnx` |
| Real-ESRGAN | `realesrgan/realesrgan-ncnn-vulkan.exe`, `realesrgan/models/realesrgan-x4plus.{param,bin}` |
| Remotion | `engines/remotion/node_modules/remotion`, CLI `engines/remotion/node_modules/@remotion/cli/remotion-cli.js` |
| HyperFrames | `engines/hyperframes/node_modules/hyperframes/bin/hyperframes.mjs` |
| Reçus | Chaque composant a `installation.json`; rembg a `requirements.lock`; les runtimes Node ont leur propre `package-lock.json` |

rembg est fixé à **2.0.67**, CPU ONNX Runtime, sans PyTorch/CUDA/ROCm ajouté. Le wheel est vérifié contre le SHA256 publié par PyPI; uv résout un ensemble de wheels CPU, écrit leurs empreintes puis les installe avec `--require-hashes`. Le verrou local est réutilisé. Il fixe les dépendances résolues sur ce poste; il n'est pas un verrou universel embarqué pour tous les futurs postes. Le modèle **u2netp fait 4 574 861 octets**. L'import de rembg charge aussi pymatting; le mode JIT de Numba est désactivé pour ce traitement sans alpha matting afin d'éviter sa compilation initiale inutile. ONNX utilise explicitement CPUExecutionProvider.

Real-ESRGAN utilise l'archive officielle Windows **20220424**, release **v0.2.5.0**, **45 474 481 octets**. Le modèle standard **realesrgan-x4plus** est inclus dans cette archive. Aucun paquet Python de Real-ESRGAN n'est installé. Vulkan prend en charge les GPU compatibles; seul le pilote réellement exercé par les essais peut être considéré comme vérifié.

Les anciennes releases GitHub n'ont pas de `digest` SHA256 publié. Le téléchargement est vérifié par URL officielle HTTPS, métadonnées/tailles de release et empreintes **localement épinglées après récupération de ces assets officiels**. Ce ne sont pas des signatures de l'éditeur. Pour u2netp, le MD5 supplémentaire est publié dans [la session rembg 2.0.67](https://github.com/danielgatis/rembg/blob/v2.0.67/rembg/sessions/u2netp.py).

| Fichier | SHA256 épinglé |
|---|---|
| rembg-2.0.67-py3-none-any.whl | `365236b7521a1a0ffc86315de80ab7005cd9705cd02feebfaaec39fb21feb45a` (PyPI) |
| u2netp.onnx | `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8` |
| realesrgan-ncnn-vulkan-20220424-windows.zip | `abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d` |

Le MD5 amont u2netp est `8e83ca70e441ab06c318d82300c84806`. Les reçus conservent les URLs, versions, empreintes et, pour ncnn, celles des fichiers extraits. Les archives restent dans `MotionStudio/downloads`. Les tailles d'installation sont supérieures aux seuls modèles : rembg et ses caches/Python occupaient environ 1,12 Go lors de l'essai, ncnn environ 53,4 Mo hors archive. Ces nombres ne préjugent pas d'une installation future.

Runtimes Node optionnels : **Remotion + @remotion/cli 4.0.540**, **React + react-dom 19.3.1**; **HyperFrames 0.10.4** (publication npm officielle vérifiée le 01/12/2026). Node 24 ou supérieur est réutilisé, sinon le fournisseur Node officiel est utilisé localement. npm travaille uniquement dans `engines/<id>`, avec ses propres configurations, cache, manifeste et verrou. Les paquets du verrou doivent provenir de `registry.npmjs.org` avec une intégrité SHA512; `npm ci` contrôle cette intégrité. Les scripts d'installation sont désactivés. Aucun navigateur de rendu n'est téléchargé et aucun service, aperçu, compte ou assistant n'est ouvert. La présence du CLI ne garantit pas un premier rendu sans dépendance supplémentaire. Le guide HyperFrames embarqué peut être plus ancien que le CLI : consulter son aide locale avant une commande et ne pas supposer que les options n'ont pas changé.

Le lecteur de verrou npm a été corrigé : un petit `validate-lock.cjs`, généré dans chaque dossier isolé, utilise **Node JSON.parse**. Il accepte la clé racine vide et les noms de paquets scoped, vérifie les versions directes, les URLs du registre et les intégrités SHA512, puis affiche seulement un résumé JSON. Il fonctionne depuis Windows PowerShell 5 et ne requiert pas une migration du poste vers PowerShell 7. Le manifeste, le verrou et le validateur restent dans `engines/<id>`.

Le paquet officiel est **`hyperframes`**, dont les métadonnées npm pointent vers `heygen-com/hyperframes`; aucun paquet `@heygen/hyperframes` n'a été substitué. La racine du projet ne déclarait pas cette dépendance. Le sous-dossier `hyperframes/package.json` contenait uniquement des scripts `npx --yes hyperframes@0.9.16 ...`, sans dépendances, verrou ni node_modules. Ce fichier de projet ne constituait donc pas une installation; il n'a pas été modifié. Le runtime autonome 0.10.4 est installé dans LocalAppData et le guide du plugin reste séparé.

## Traitement média : portée et limites

Entrées **PNG fixe ou JPEG**, contrôlées par signature et dimensions, fichier local de 64 Mio maximum. Les PNG animés sont refusés. Vidéos, GIF, WebP et autres formats sont explicitement hors périmètre, même si le moteur amont en accepte davantage. Sortie **PNG uniquement**, dans un dossier existant et sous un nouveau nom. Détourage : au plus 16 millions de pixels; upscale : au plus 4 millions de pixels en entrée, facteur ×4 fixe, tuiles 128, threads `1:1:1`, pas de restauration de visage ni alpha matting. Métadonnées/couleurs HDR non préservées; vérifier les bords, textures, couleurs et la transparence sur le média réel. u2netp est petit et peut perdre des détails fins.

Les arguments sont transmis sans shell. L'original reste intact. Le modèle u2netp est vérifié puis imposé à la session locale, sans téléchargement automatique. La sortie est créée dans un dossier temporaire voisin, ses dimensions/format sont contrôlés, puis un lien physique la publie atomiquement sans écraser un fichier apparu entre-temps. Ce mécanisme exige un volume acceptant les liens physiques, notamment NTFS; il échoue explicitement sur un volume incompatible. Le dossier temporaire est ensuite retiré. L'annulation tue l'arbre de processus appartenant à l'opération et attend sa fermeture avant nettoyage. Après publication atomique, une annulation tardive ne supprime pas un résultat terminé.

`onProgress` reçoit `{phase, progress, message}`. Phases : `starting`, `processing`, `done`, `cancelled`, `error`; `progress` est entre 0 et 1, ou `null` si le moteur ne fournit pas d'estimation. Les pourcentages ncnn, y compris avec virgule décimale, restent inférieurs à 1 jusqu'à validation/publication; aucune fausse estimation rembg n'est fabriquée. Les erreurs d'un observateur n'interrompent pas le nettoyage. Délai par défaut : 600 000 ms, configurable de 1 à 3 600 000 ms.

Résultat : `{kind, input, output, width, height, scale, engine, model, durationMs, log}`; chemins absolus canoniques, journal borné à 8 K caractères. Erreurs structurées : `UNSUPPORTED_ACTION`, `UNSUPPORTED_MEDIA`, `INVALID_PATH`, `EEXIST`, `NOT_INSTALLED`, `MODEL_INVALID`, `INVALID_IMAGE`, `IMAGE_TOO_LARGE`, `ENGINE_FAILED`, `INVALID_OUTPUT`, `TIMEOUT`; annulation `name: AbortError`, `code: ABORT_ERR`. Certaines erreurs de système de fichiers conservent leur code Node.

**Vidéo hors périmètre.** Aucun wrapper FFmpeg par images, remuxage audio ou promesse de conservation du son n'est fourni. Le raccord de futurs traitements vidéo devra explicitement traiter l'horodatage, la cadence, l'audio, l'annulation de toute la chaîne et les contrôles de rendu final.

## Vérifications effectuées

Commande sans installation ni inférence réelle : `node --test tests/toolbox.test.cjs`. Les tests couvrent les guides, les faux dossiers d'installation, les entrées de paquets manquantes, les vendors séparés des ressources (topologie app.asar simulée), les runtimes isolés, les fausses réponses HTTP 200, les services arrêtés, les exécutables invalides, la conservation de l'original, les destinations concurrentes, les formats refusés, les modèles absents/corrompus, les erreurs, dimensions, délais et annulations. La topologie asar simulée vérifie la séparation des chemins et l'analyse via stdin; elle ne remplace pas un test de l'installateur final du collègue.

Essai réel opt-in Windows : `$env:MOTION_TOOLBOX_SMOKE='1'; node --test tests/toolbox.test.cjs`. Il génère une miniature synthétique de 96 × 64, exécute les deux moteurs, décode les sorties avec Pillow, vérifie l'alpha, une variation RGB non constante, les dimensions, l'intégrité de l'original et une annulation de chacun des deux processus. Aucun fichier privé n'est utilisé.

Essai du 01/12/2026, poste Radeon RX 9060 XT / Intel UHD 770 : sorties `remove-background.png` **96 × 64 RGBA**, alpha **0..255**; `upscale.png` **384 × 256**, canaux RGB non constants. Deux annulations réelles réussies, aucune sortie partielle publiée. La sortie ncnn a également été inspectée visuellement. Journaux, images et mesures : `%LOCALAPPDATA%/MotionStudio/toolbox-smoke-AROtLQ/results.json`. Ces miniatures vérifient le fonctionnement, pas la qualité universelle ni une performance de référence. Les durées enregistrées sont celles de cet essai seulement.

Validation initiale des médias : **12 tests ordinaires réussis**, test réel opt-in ignoré dans cette commande puis **réussi séparément**. Syntaxe PowerShell contrôlée. rembg et ncnn ont également été provisionnés avec succès depuis Windows PowerShell 5. La validation ultérieure des runtimes est consignée séparément ci-dessous; les essais média ne sont pas annoncés comme réexécutés à chaque évolution de l'installateur npm.

Validation des extras du 01/12/2026 : **Remotion/CLI 4.0.540 et HyperFrames 0.10.4 réellement installés par `provision.ps1` depuis Windows PowerShell 5**, avec leurs reçus. Le contrôle a utilisé une racine de projet vide pour forcer la découverte des installations isolées, et non le Remotion préexistant du développeur. `doctor` les indique `available`, avec analyse des entrées réussie, sans assimiler cette sonde à un rendu. rembg et ncnn restent `ready` au même contrôle.

Commande de contrôle : `$env:MOTION_RUNTIME_SMOKE='1'; node --test tests/toolbox.test.cjs`. **14 tests ordinaires et 1 test réel des runtimes réussis**, aucun échec; le test d'inférence des médias était explicitement ignoré dans cette passe. Le test réel relit les reçus et les verrous, lance le CLI Remotion (`--help`) et HyperFrames (`--version`), exerce esbuild sur une petite source TypeScript dans chaque environnement et contrôle une interpolation Remotion. HyperFrames `--help`, `render --help` et Remotion `still --help` ont aussi été exécutés avec succès. Aucune commande de modèle ou achat n'est appelée. Preuve : `%LOCALAPPDATA%/MotionStudio/engines/runtime-smoke.json`. Les verrous comprennent respectivement 289 et 126 entrées non racines, y compris les variantes optionnelles de plateformes; ce ne sont pas des nombres de paquets tous installés sur Windows.

Le comportement de `all` est contrôlé par la liste de ses huit composants dans les tests, sans lancer les huit installateurs localement. Les composants ajoutés ont été installés individuellement; ne pas présenter cette preuve comme une exécution réelle du wrapper complet sur un nouveau poste.

Gel remis au packaging, actualisé après le raccordement demandé de la bibliothèque mg-styles-15 : SHA256 `provision.ps1` = `60fb80c064953f8860933a461d92bbc6bbd0c092dc639ddb6edcbfd5e3a0cb91` (inchangé); `toolbox.cjs` = `454cb1920de639f0f3751cff42e008e34a42aff5b6ee65d874849fd93d5bab9f`. Le raccordement a vérifié localement les 15 prompts non vides, SKILL.md, rubric.md, template.md et LICENSE; les quatre tests ciblés d'inventaire ont réussi. Aucun téléchargement n'a été effectué pour cette mise à jour.

**Rendus réels des deux extras validés après gel des scripts.** Commande opt-in : `$env:MOTION_RUNTIME_RENDER='1'; node --test --test-name-pattern='real npm frame renders' tests/toolbox.test.cjs`. Le test lance `--help` pour chaque CLI, puis produit une image synthétique **160 × 90 à 0,5 s** : `remotion still` à l'image 12 d'une composition 24 fps, et `hyperframes snapshot --at 0.5 --no-end --keep`. Après avoir donné des dimensions explicites au conteneur du clip HyperFrames, les deux rendus contiennent **324 pixels orange**, avec bord gauche à **x=64** et bord supérieur à **y=36**, conformément à la position intermédiaire attendue. Ces valeurs sont contrôlées par décodage Pillow, en plus de la vérification des dimensions et de la revue visuelle. Un PNG de fond uni ne peut plus faire réussir ce test. Il s'agit de rendus d'images, pas d'une validation d'encodage vidéo/audio complet.

Chrome déjà installé est utilisé : `C:/Program Files/Google/Chrome/Application/chrome.exe`, version observée `158.0.8127.88`. Remotion reçoit `--browser-executable=<chemin>`; HyperFrames reçoit `HYPERFRAMES_BROWSER_PATH=<chemin>`. Aucun navigateur n'a été téléchargé. Télémétrie et recherche/mise à jour automatique HyperFrames ont été désactivées pour ces essais; aucune option de description par modèle n'a été utilisée. Les sources et sorties sont uniquement synthétiques, dans les dossiers isolés.

Rapport final : `%LOCALAPPDATA%/MotionStudio/engines/frame-smoke.json`. Images vérifiées : `engines/remotion/frame-smoke-F5ziep/frame.png` et `engines/hyperframes/frame-smoke-bFbYrb/frames/at-0.5s.png`. **1 test de rendu réel supplémentaire réussi**, deux moteurs exercés, sans échec au contrôle final. La sonde générique `doctor()` reste volontairement au niveau `available` pour ces runtimes : un test particulier ne doit pas devenir une promesse de rendu sur tout autre ordinateur. Le navigateur requis devra être présent ou explicitement installé sur le poste du collègue.

Sur un autre poste Windows, rechercher un fichier existant parmi `C:/Program Files/Google/Chrome/Application/chrome.exe`, `C:/Program Files (x86)/Google/Chrome/Application/chrome.exe`, `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe` et `C:/Program Files/Microsoft/Edge/Application/msedge.exe`, puis transmettre ce chemin par le drapeau Remotion ou la variable HyperFrames ci-dessus. `MOTION_TEST_BROWSER` permet au test de choisir un chemin explicite. Aucun profil navigateur personnel n'est réutilisé. Si aucun navigateur compatible n'est présent, le rendu reste à préparer séparément. `all` télécharge les composants absents et ne promet donc ni installation ni premier rendu entièrement hors ligne; les guides embarqués restent consultables hors ligne.

Les sondes locales ont reconnu les services Blender, ComfyUI, Excalidraw et Open Design déjà ouverts. Elles n'ont modifié ni leur configuration ni leur état. Le playbook précise le plan préalable, les unités et durées chiffrées, la fonction pure `renderAt`, les ratios de ressort sans nombre garanti de rebonds, les mesures QA, les raccords de boucle, la synchronisation sonore sans retard universel d'une image, les révisions partagées et la finition. `medium`/`high` restent des choix explicites du client, sans revendication de benchmark ni changement automatique de modèle.
