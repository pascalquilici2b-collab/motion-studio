# Revue indépendante — préparation Motion Studio 0.6

Revue du 3 décembre 2026, dans le dépôt canonique `desktop`. Base Git au début de la revue : `1659bc967c36f137855da36f68fb5702249d3687` (version déclarée 0.5.0). Les ajouts 0.6 du parent et de l’agent UI évoluent pendant cet audit. Les numéros de ligne désignent les fichiers lus, pas une version publiée. Le bilan intégré ci-dessous complète les constats historiques de l’audit.

## Bilan intégré — 3 décembre 2026

Les constats ci-dessous ont été repris dans la version 0.6.0. La revue indépendante porte sur le code et ses régressions, sans prétendre valider tous les pilotes ou modèles externes.

- Suite locale complète : 645 contrôles, 640 réussis, quatre essais de moteurs externes ignorés, un ancien contrôle textuel devenu incompatible avec la préparation asynchrone, corrigé puis revérifié. Aucun échec média : le partage des douze fichiers a passé en 48,49 s ; le timeout historique relaté plus bas est ainsi levé.
- Après les derniers correctifs : 124/124 contrôles ciblés passent, dont 62 tests services. Le passage par la vraie commande IPC refuse également un second rendu pendant un arrêt en cours ; les rejets initiaux et tardifs sont traités.
- Interface en navigateur : icônes, noms accessibles, onglets clavier, infobulles, styles, médias, réglages et largeur 1050 px vérifiés. Les appels au programme sont simulés dans cet essai.
- Matériel réel : sonde AMD RX 9060 XT / ROCm réussie en 40,03 s, mémoire annoncée par PyTorch 17 095 983 104 octets, allocation/calcul/synchronisation réussis. NVIDIA/CUDA et Intel/XPU testés par simulation. Aucun modèle génératif téléchargé ni utilisé.
- Application distribuée : compilation NSIS 0.6.0 réussie ; quatre parcours Electron passent (matériel, montage/import/export avec audio et HEIC, styles et MCP, dimensions 1920×1080 et 2160×3840 à 12 images). Géométrie, nombre d’images et accès déterministe au temps vérifiés ; écart moyen aperçu/export du montage : 1,47/255. Aucun compte IA sollicité par ces essais.
- Installateur et lancement ComfyUI : 38 contrôles ; installation existante préservée, mémoire fondée sur le moteur, profils CPU/GPU, port occupé, service existant et échecs de lancement couverts.

## Défauts reproduits et vérification des corrections du parent

Verdict après les derniers correctifs du parent : **R06-01 à R06-04 vérifiés corrigés dans le périmètre décrit ci-dessous ; 56/56 tests services passent**, sans saut ni annulation. Aucun défaut R06-01/02/03/04 ne reste ouvert dans cette revue. La suite médias complète reste non validée (délai dépassé, détails ci-dessous) ; ce verdict ciblé ne constitue pas une validation globale du produit.

### R06-01 — P1 : une annulation pendant le diagnostic peut encore lancer l’assistant

- **Localisation :** `main.cjs`, branches `assistant-run` / `assistant-cancel` (lignes 64–66 à la lecture).
- **Déclencheur :** une création attend `hardware.scan()`, puis l’utilisateur annule avant la fin de la sonde.
- **Preuve :** exécution des vrais handlers IPC dans le harnais VM de `tests/services.test.cjs`, en remplaçant seulement `h.hardware.scan` par une promesse contrôlée. Appeler `assistant-run`, attendre `assistant-cancel`, puis résoudre la sonde produit `assistantLaunchesAfterCancel:1` et un job `running`. Aucun CLI ni compte réel utilisé.
- **Cause et risque :** la demande n’existe pas encore dans `AssistantJob` pendant cet `await`. L’annulation ne couvre donc pas la préparation ; le CLI susceptible de consommer le compte démarre après elle.
- **Correction du parent vérifiée :** préparation réservée avant la sonde, abort dans `Promise.race`, contrôle de révision après la sonde. Trois nouvelles régressions passent : annulation puis résultat tardif sans CLI, seconde préparation refusée, édition concurrente préservée. Aucun changement de `main.cjs` par cet audit.

### R06-02 — P1 : l’annulation du rendu principal ne débloque pas une attente FFmpeg

- **Localisation :** `main.cjs`, `render` et branche `cancel` (lignes 25–35 et 92 à la lecture).
- **Déclencheur :** `ff.stdin.write()` retourne `false` et aucun `drain`/`close` n’arrive, ou l’attente finale de FFmpeg ne se termine pas.
- **Preuve :** vrai `render` exécuté en VM ; seul l’encodeur est simulé. Après `cancel` et vingt tours de boucle au total : `{state:"running",killCount:0,settled:false}`. Émettre ensuite `close` permet au harnais de terminer.
- **Risque :** annulation inefficace, nouveaux rendus refusés et fermeture normale bloquée par le job encore actif. La reproduction démontre la gestion du blocage, sans prétendre avoir provoqué un gel réel de FFmpeg.
- **Correction du parent vérifiée :** les tests d’abort pendant le chargement, le calcul d’image, le drain et la fin FFmpeg passent. Les délais de 120 s et le nettoyage borné à 3 s sans événement `close` passent avec horloge virtuelle. L’abort ferme aussi stdin.
- **Verrou vérifié pendant et après le nettoyage borné :** le rendu retourne `stopping:true` après 3 s si le processus reste ouvert ; un nouveau rendu et une analyse via les services sont toujours refusés. À l’événement `close`, le nettoyage des partiels tardifs est rejoué, `stopping` devient faux, et un nouveau rendu termine avec succès. Ces assertions couvrent le drain et la fin d’encodage. Le chevauchement reproduit sur la première correction n’est plus présent.
- **Preuve de fermeture vérifiée :** un événement `error` de type `EPERM` sur un processus doté d’un PID ne libère pas le verrou ; seul son `close` le libère. Un échec `spawn ENOENT` sans PID libère correctement la réservation. Aucun changement de `main.cjs` par cet audit.

### R06-03 — P2 : collision des brouillons de conflit

- **Localisation :** `main.cjs`, `save`, nom `Date.now()+'.motion'` (ligne 18 à la lecture).
- **Preuve :** horloge identique pour deux sauvegardes périmées A/B dans le vrai handler VM. Deux rejets, mais un seul fichier de conflit contenant B. Le projet courant est bien préservé ; le brouillon A est perdu.
- **Correction du parent vérifiée :** suffixe UUID ; la nouvelle régression à horloge constante retrouve deux fichiers distincts et les textes A/B, avec le projet courant conservé. Aucun changement de `main.cjs` par cet audit.

### R06-04 — P2 : un message JSON `null` termine le bridge MCP

- **Localisation :** `bridge.cjs`, début de `processMessage` et callback `readline` (lignes 44 et 54 à la lecture).
- **Preuve :** lancer le bridge avec Node dans un profil de test inexistant et lui envoyer `null\n` sur stdin. Code de sortie 1, `TypeError: Cannot read properties of null (reading 'id')`, aucune réponse JSON-RPC. Aucun appel HTTP ni accès à un compte.
- **Cause :** `m.id` est lu avant le `try` ; le rejet de la fonction asynchrone n’est pas récupéré par le `try` synchrone du callback.
- **Risque :** un message malformé coupe la connexion MCP jusqu’au redémarrage du bridge.
- **Correction du parent vérifiée :** après `null`, une ligne JSON malformée puis un `ping` valide, le vrai bridge répond respectivement `-32600`, `-32700`, puis `{result:{}}`, et termine normalement avec le code 0 / stderr vide. Les paramètres et enveloppes sont contrôlés, et le timeout des lectures matérielles passe à 150 s pour la sonde bornée à 120 s. `tests/bridge.test.cjs` appartient au parent ; non modifié ni compté comme exécuté ici.

## Corrections indépendantes effectuées

### R06-05 — P2 : temporaire d’archive partagé et destructif

`archive.pack` écrivait systématiquement `destination+'.partial'`. Un fichier voisin préexistant était remplacé puis supprimé ; deux partages simultanés vers la même destination utilisaient le même temporaire et l’un échouait.

**Correction :** temporaire UUID ouvert avec `wx`, nettoyage seulement après ouverture réussie de ce fichier possédé, puis publication par renommage. Le remplacement de la destination finale demandé par le sélecteur conserve son comportement. Trois tests réels ZIP couvrent le voisin préservé, deux publications concurrentes et l’échec du renommage sans suppression de fichiers étrangers.

### R06-06 — P2 : déformation des vidéos anamorphiques

Avant correction, un MP4 synthétique de 1 s / 8 images, pixels 160×96 et SAR 2:1, devenait 160×96 / SAR 1:1 : DAR **10:3 → 5:3**. Le filtre supprimait le SAR sans adapter la géométrie.

**Correction :** dimensions en pixels carrés calculées depuis le DAR après autorotation, axes pairs limités à 3840, puis `setsar=1`. Mesures : SAR 2:1 → **320×96**, SAR 1:2 → **80×96**, SAR 1:1 → **160×96**, avec 8 images, durée 1 s et SHA de l’original inchangé. Expressions compatibles avec le FFmpeg 6.1.1 fourni ; aucune option récente `reset_sar` ajoutée. [Référence FFmpeg : filtres scale/setsar](https://ffmpeg.org/ffmpeg-filters.html#scale).

**Limite :** corrige les nouvelles conversions. Les proxies déjà présents et jugés sains par la déduplication ne sont pas migrés automatiquement.

### R06-07 — P2 : préannulation ignorée ou crash du lanceur média

`media.run` créait le processus avant de vérifier `signal.aborted`. Avec un exécutable absent et un signal déjà annulé, l’erreur `spawn ENOENT` restait sans listener et terminait Node, malgré un `.catch()` sur la promesse. `sha` lisait aussi un fichier malgré une préannulation.

**Correction :** vérifier le signal avant le lancement et avant l’ouverture du flux de hash. Deux tests couvrent le rejet sans crash dans un sous-processus Node et le refus du hash préannulé. Les chemins d’annulation pendant un travail déjà lancé sont conservés.

## Contrôles effectués et état des tests

Environnement : Windows, Node **24.22.3**, dépendances existantes via `NODE_PATH` vers `AppData/Local/MotionStudio/desktop-build/node_modules`, FFmpeg fourni **6.1.1**. Pas d’installation ni de publication.

| Groupe | Résultat observé |
| --- | --- |
| Nouveaux `archive.test.cjs` + `media-safety.test.cjs` | **8/8 passent**, aucun saut ni annulation, après correction. |
| `core.test.cjs`, `core2.test.cjs`, `assistant.test.cjs`, `assistant-v4.test.cjs`, `release.test.cjs`, `publication.test.cjs` | **270/270 passent**, aucun saut, sur les versions chargées au lancement. Les tests de publication utilisent des simulations, aucune Release n’est envoyée. |
| Cache matériel : startup, sonde partagée/rafraîchie, préférence pendant sonde | **3/3 tests ciblés passent** après la correction du parent. |
| `extra-media.test.cjs` | **7/7 passent** : HDR10, HLG, VFR, audio 44,1 kHz, 4K, limite 3840 et dimensions impaires. |
| `source-audio-sync.test.cjs` | **2/2 passent** : décalages source +400 ms et −200 ms préservés dans le WAV et le mix AAC. |
| Groupe médias complet, incluant `media.test.cjs` | **Non validé : 58 tests, 42 passent, 15 échouent, 1 annulé.** Le partage des 12 médias dépasse ses 60 s ; les cas suivants réutilisent sa bibliothèque temporairement déplacée et échouent avec `ENOENT`. Le nettoyage final signale aussi `ENOTEMPTY` pendant la continuation asynchrone du partage. |
| `tests/services.test.cjs` après ajouts R06-01/02/03 | **56/56 passent**, zéro échec, zéro saut, zéro annulation, en 16,44 s. Comprend verrou après nettoyage borné, refus des services, reprise réussie après `close`, erreur avec PID et échec de lancement sans PID. |
| HTTP local, vrais handlers en VM | Sans jeton : **403** ; avec Origin navigateur : **403** ; lecture authentifiée : **200** ; JSON `null` : **400** ; installation distante : **400**. |

Les cinq échecs initiaux archive/préannulation ont été observés avant correction. Deux premiers essais vidéo ont dépassé leur limite de 30 s sur le poste occupé : ils ne sont pas comptés comme preuve d’assertion. La déformation était déjà reproduite séparément avec FFmpeg. Les nouveaux tests vidéo disposent maintenant de 120 s et propagent le signal de test aux processus.

Le run final services **56/56** a chargé `main.cjs` SHA-256 `9b646f4d20ada68c4b25ad71f0f1ae6188bb439e173ab5e50a9a5b8dda155b5a` et `studio-services.cjs` SHA-256 `8db52318fc9e3bafcc0879a348d00b35a2a024944445f16a8875d64ede706be8`. Le fichier `tests/services.test.cjs` vérifié a pour SHA-256 `ad52e2072324901db4f2f470de8781251287b3a2835d021d070001df7132e27c`. `git diff --check` ne signale pas d’erreur. Le run intermédiaire 53/54 est remplacé par ce résultat après correction du verrou ; seule la suite services a été relancée.

Commandes de vérification, depuis `desktop` avec les dépendances existantes dans `NODE_PATH` :

```text
node --test --test-concurrency=1 --test-reporter=spec tests/archive.test.cjs tests/media-safety.test.cjs
node --test --test-concurrency=1 --test-reporter=spec tests/core.test.cjs tests/core2.test.cjs tests/assistant.test.cjs tests/assistant-v4.test.cjs tests/release.test.cjs tests/publication.test.cjs
node --test --test-reporter=spec --test-name-pattern="startup inventory|one asynchronous probe|manual setting" tests/hardware.test.cjs
node --test --test-concurrency=1 --test-reporter=spec tests/media.test.cjs tests/extra-media.test.cjs tests/source-audio-sync.test.cjs
node --test --test-reporter=spec tests/services.test.cjs
```

Empreintes SHA-256 historiques relevées après les corrections indépendantes et la correction de cache du parent, avant les corrections main/bridge R06-01 à R06-04 (le SHA du dernier run services est donné ci-dessus) :

```text
archive.cjs   aeb5770320d4c68cf3a3e1c2b9977532e5e2de643bafec68aeb6f974447561f9
media.cjs     07b18cff1f6fd181bc2891b085198b79ed3c6d3de825ed396855db4790725bfc
main.cjs      98edaca930bcf9a768d39f3f54a5ecd2f774748f150bda5cda2a2e1740682af9
bridge.cjs    d76ef509ee99bda614c10fe29c067bd69f6fafe6e21888dce7c551e1283c5331
assistant.cjs 0f705b2fe67112e36a0f9a64205547c941f5162f91d3743eb1167b8a311a2a56
hardware.cjs  49e67b205d34a56ceb46d1f1d554dda55666b9a9b2d7ea5252b262dd5b3bddf0
```

## Lecture des ajouts matériel

- La dernière correction du parent sépare désormais `rebuild` et la date de sonde : le calcul d’inventaire initial et `setMode` n’empêchent plus la première vraie sonde. Vérification ciblée ci-dessus ; ancien défaut non maintenu comme ouvert.
- `AdapterRAM` n’est pas accepté comme preuve de VRAM dédiée. La présence d’une carte n’est pas présentée comme une validation Vulkan/Cycles. Les règles de contexte distinguent le calcul ComfyUI testé et les modèles non fournis.
- Le mode machine est conservé dans `hardware-settings.json`, pas dans le projet. L’API HTTP refuse `hardware-settings` et le catalogue MCP expose les lectures matérielles, sans outil de modification du mode.
- Les ajouts de contexte dans `assistant.cjs`, le routage `hardware.cjs` et `ui/hardware-ui.js` ont été lus. Le défaut d’annulation pendant la sonde est décrit dans R06-01. Aucun autre défaut matériel prioritaire n’est affirmé à ce stade.

## Limites de l’audit

- Revue de code et tests ciblés : ce document n’affirme pas que tout le produit ou tous les formats sont validés.
- Pas de CLI Claude/Codex réel, quota, connexion, modèle IA, sonde GPU/Comfy réelle, Vulkan, Cycles, installation, compilation NSIS, publication, téléchargement de Release ou test sur machine vierge.
- Pas d’E2E Electron/UI lancé par cet audit. L’E2E matériel du parent et le travail UI de Feynman restent séparés.
- `tests/services.test.cjs` a servi de harnais pour les reproductions VM, puis a été explicitement confié à cet audit pour R06-01/02/03. Son résultat séparé n’est pas inclus dans les 270 tests. Un premier essai du harnais a été interrompu par l’import `hardware.cjs` nouvellement ajouté ; les sondes suivantes ont utilisé un double matériel, puis le harnais mis à jour par le parent. Les processus, l’horloge, Electron et le disque y sont simulés ; les handlers testés sont ceux des sources réelles.
- Le timeout de la suite médias ne démontre pas à lui seul un défaut de l’application. Il ne valide pas non plus le partage complet : les cas dépendants devront être repris dans un environnement isolé, sans compter les échecs en cascade comme des contrôles réussis. Aucune nouvelle exécution large n’a été lancée après ce constat.
- Le répertoire isolé `%TEMP%/motion-media-qa-nDteAY` a subsisté après l’échec du nettoyage de cette suite. La tentative de nettoyage manuel a été refusée par le contrôle automatique d’autorisation, sans motif détaillé ; aucune nouvelle tentative destructive n’a été faite.
- Les scripts d’installation/lancement appartiennent à un autre agent. Lecture du workflow et des gardes de publication, sans modification de ces fichiers ni lancement de leurs actions réelles.
- Les fichiers du parent peuvent changer après lecture : les verdicts portent sur les versions et empreintes indiquées, pas sur une intégration ultérieure non testée.

## Fichiers modifiés par cet audit

- `archive.cjs`
- `media.cjs`
- `tests/archive.test.cjs` (nouveau)
- `tests/media-safety.test.cjs` (nouveau)
- `tests/services.test.cjs` (régressions de rendu, préparation assistant, conflits et IPC ; 62 contrôles dans le bilan final)
- `main.cjs`, commande IPC `render` uniquement, dans le dernier complément confié à cet audit
- `docs/REVIEW-0.6.md` (nouveau)

`core.cjs` n’a pas été modifié. Hormis le complément IPC `render` décrit dans le bilan intégré, aucun changement de cet audit dans `assistant.cjs`, `bridge.cjs`, `hardware.cjs`, `production.cjs`, `tool-actions.cjs`, les scripts, l’UI ou les autres tests que ceux listés. Aucun commit.
