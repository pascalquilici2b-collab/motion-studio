# Vérification média / archives / audio — 30 novembre 2026

**Dernière exécution stable : 48 tests, 40 réussites, 8 échecs, aucun skip/todo,
52,19 secondes, code de sortie 1.** Les huit échecs correspondent à sept défauts
concrets ci-dessous ; deux tests couvrent la validation des métadonnées d'archive.
Les assertions restent actives pour que les corrections puissent les faire passer.

**Les 12 imports réels passent.** Le HEIC passe par le worker heic-convert et
retrouve exactement 451 × 461 pixels. Le MOV conserve son orientation portrait,
PNG/WebP conservent l'alpha. Le transfert portable des 12 médias et les sept tests
de mixage audio passent. Les refus de traversée ZIP, doublons, liens symboliques
ZIP, empreintes incorrectes et références manquantes passent également.

## Exécution reproductible

Depuis le répertoire `desktop`, dans PowerShell :

```powershell
$env:NODE_PATH = 'C:/Users/Pascal QUILICI/AppData/Local/MotionStudio/desktop-build/node_modules'
node --test --test-concurrency=1 --test-reporter=spec .\tests\media.test.cjs
```

Pour conserver les sorties et les archives de reproduction :

```powershell
$env:MEDIA_QA_KEEP = '1'
node --test --test-concurrency=1 --test-reporter=spec .\tests\media.test.cjs
```

Sans `MEDIA_QA_KEEP=1`, le dossier temporaire est nettoyé après les tests, y compris
en présence d'échecs. Le nettoyage vérifie son chemin réel et sa position directe
sous `os.tmpdir()`. Chaque exécution crée son propre dossier avec `mkdtemp`.
Les fixtures de référence ne sont jamais écrites. Les sous-tests partagent les
imports réels : exécuter le fichier entier plutôt qu'un filtre sélectionnant
uniquement un test dépendant de ces imports.

Le runtime observé est Node **24.22.3**, FFmpeg **6.1.1 essentials Gyan**,
ffprobe **2023-02-13-git-2296078397 essentials Gyan** (paquet
`@ffprobe-installer/win32-x64` 5.1.0), `heic-convert` **2.1.0** et `libheif-js`
**1.23.5**. Le générateur FFmpeg 9.1 de la mission précédente n'est pas utilisé
pour ces imports, décodages de proxies ou mixages.

Dernière exécution conservée :

- Artefacts et `observations.json` : `C:/Users/PASCAL~1/AppData/Local/Temp/motion-media-qa-Q1XsH1/`.
- Journal complet : `C:/Users/PASCAL~1/AppData/Local/Temp/motion-media-qa-run-SOlege/tests.txt`.
- `observations.json` contient les versions, empreintes des sources et propriétés
  réellement retournées par les 12 imports.

## Défauts reproduits

### 1. P1 — Fichier manquant pendant pack : erreur non interceptée

**Source : `archive.cjs:4`. Test : `pack rejects a missing asset file without an uncaught process error`.**

Reproduction : importer/restaurer le MP4 H.264, supprimer uniquement son proxy
`audio.wav` dans le dossier de test, puis appeler `pack(...).catch(...)` dans un
processus Node isolé. Résultat : événement `error` non intercepté de `yazl.ZipFile`,
`ENOENT`, sortie du processus **1**, aucun passage dans le gestionnaire de rejet
de `pack`. Un fichier `missing-output.motionpack.partial` reste présent.

Le `try/catch` attend le pipeline de `zip.outputStream`, mais n'écoute pas les
erreurs émises par l'objet `ZipFile` lors de `addFile`. Relier cet événement au
rejet de l'opération, arrêter les flux et supprimer le fichier partiel. Le test
isole la panne dans un enfant Node ; Motion Studio n'a pas été lancé et son
comportement exact face à cette exception n'est donc pas revendiqué.

### 2. P2 — Le manifeste peut falsifier la durée et les dimensions des médias

**Source : `archive.cjs:7` et `archive.cjs:8`. Deux tests : `archive rejects a poisoned duration...` et `archive rejects malformed dimensions...`.**

Deux archives réelles ont été acceptées avec un original dont le SHA-256 est
correct :

- MP4 de **1 seconde**, déclaré `duration: 10`, avec une scène de 10 secondes.
- `duration: "not-a-number"`, `width: -1`, `height: "NaN"`, `fps: 1e300`.

Ces valeurs sont publiées dans le registre. Les contrôles de fin de média dans
`validateMedia` se fondent sur les métadonnées fournies ; une durée non numérique
rend la comparaison inopérante. Valider un schéma strict puis confronter les
valeurs aux médias décodés, avant toute publication.

Archives de reproduction : `poison-duration.zip`, `poison-numbers.zip`.

### 3. P2 — Aperçu corrompu accepté malgré un original valide

**Source : `archive.cjs:7` et `archive.cjs:10`. Test : `archive validates the preview bytes, not only the original SHA`.**

Dans `poison-proxy.zip`, l'original PNG et son SHA restent intacts ; seul
`image.png` est remplacé par les neuf octets `NOT A PNG`. `unpack` réussit,
copie ce fichier et expose son URL de proxy. Aucun décodage de l'aperçu n'est
effectué. Le contenu enregistré ne correspond donc pas au contrat d'un média
normalisé valide. Vérifier les fichiers dérivés et leur cohérence ; les régénérer
depuis l'original est une solution plus fiable qu'un hash déclaré par l'archive.

### 4. P2 — Rechargement du registre sans validation des métadonnées

**Source : `media.cjs:16`. Test : `registry reload rejects malformed numeric metadata`.**

Un `library.json` contenant un identifiant SHA syntaxiquement correct,
`duration: "not-a-number"` et `width: -1` est rechargé comme une entrée valide.
Le constructeur vérifie seulement la forme de l'identifiant. Appliquer au registre
persisté le même schéma strict qu'aux imports ; signaler ou mettre à l'écart les
entrées invalides au lieu de les utiliser dans les calculs de montage.

### 5. P2 — La route de proxy suit une jonction hors du registre

**Source : `media.cjs:21`, consommé par `main.cjs:35`. Test : `proxy cannot follow an asset directory junction outside the media registry`.**

Dans le dossier TEMP de test uniquement, le sous-dossier d'un asset est une
jonction Windows vers un autre dossier TEMP. Le vrai gestionnaire `mediaProtocol`
retourne **HTTP 200** et le contenu témoin `ONLY A TEMP SENTINEL` situé hors de
`store.root`. Le contrôle `path.resolve` + `startsWith` vérifie le texte du chemin,
pas sa destination réelle.

Précondition : capacité de créer/modifier une jonction sur le disque local.
**Ce n'est pas une traversée réalisable par une entrée ZIP seule** : le test
distinct de liens symboliques ZIP est correctement rejeté. Aucun fichier privé
n'a été lu. Vérifier les chemins réels et refuser les liens/reparse points dans
les dossiers d'assets, y compris lors de la publication des fichiers.

### 6. P2 — Réimporter un doublon ne répare pas un proxy audio manquant

**Source : `media.cjs:26`. Test : `reimporting the same SHA repairs a missing audio proxy`.**

Après suppression du seul `audio.wav`, réimporter le MP4 original donne un job
`done` et le même asset, mais `audio.wav` est toujours absent. Le raccourci de
déduplication vérifie seulement l'existence du preview. Cela laisse une entrée
annonçant un son indisponible et peut déclencher le défaut de `pack` ci-dessus.
Vérifier l'ensemble des composants attendus avant de réutiliser l'asset ;
réparer ceux qui manquent.

### 7. P2 — Annulation : fichiers d'import non publiés laissés sur disque

**Source : `media.cjs:23` et `media.cjs:27`. Test : `cancelled conversions remove unpublished source/proxy files`.**

L'annulation pendant le transcodage donne bien `cancelled`, sans asset publié,
et un import suivant fonctionne. Cependant le dossier SHA contient encore
`original.mp4` et `video.mp4`. Des annulations de fichiers volumineux peuvent
accumuler des copies invisibles dans la bibliothèque. Prévoir un dossier de
préparation ou un nettoyage des fichiers nouvellement créés en cas d'échec/
annulation, sans supprimer un asset valide antérieur.

## Couverture positive

| Domaine | Vérification réelle réussie |
| --- | --- |
| 12 imports | MP4 H.264, MOV HEVC, WebM VP9/Opus, AVI, WAV, MP3, PNG, JPEG, WebP, TIFF, GIF, HEIC via `MediaStore.import` |
| Kind | 5 vidéos dont GIF animé, 5 images dont HEIC, 2 sons |
| Durées | Valeurs d'import comparées aux fixtures ; proxies vidéo vérifiés avec ffprobe |
| Son importé | Proxies PCM stéréo 48 kHz ; énergie non nulle contrôlée sur les échantillons décodés |
| Rotation | MOV 160 × 96 normalisé en 96 × 160, comparaison des pixels avec l'original autorotaté et absence de rotation résiduelle |
| Transparence | Alpha PNG et WebP conservé à 153/255 |
| HEIC | FFmpeg 6.1.1 seul échoue avec `moov atom not found` ; `decoded.png` du worker et proxy final à 451 × 461 |
| Déduplication normale | Fichier renommé `.MP4`, SHA identique, une seule entrée et proxy non réécrit |
| Erreurs d'import | Fichier corrompu, vide et extension refusée ; lot partiel et reprise fonctionnels |
| Annulation | Import en cours stoppé sans publication ; reprise ; signal déjà annulé pour le mix |
| Portabilité | Pack des 12 assets, déplacement de toute la bibliothèque source, unpack ailleurs, rechargement du registre, décodage complet et comparaison des fichiers, second unpack idempotent |
| ZIP hostile | Traversée parent/imbriquée, chemins absolus/Windows, séparateurs inverses, doublons de noms/IDs, symlink, fichiers manquants, SHA original faux, référence absente rejetés et staging nettoyé |
| URL de proxy | `url`, `thumbnailUrl`, `audioUrl` malveillantes du manifeste remplacées par les URL locales `studio-media://asset/...` |
| Route de proxy | GET, HEAD, plages et suffixes, codes 200/206/405/416 ; route original et chemins arbitraires refusés |
| Mix audio | Vidéo réellement muette dérivée dans TEMP ; AAC 48 kHz ajouté ; silence avant/après une piste décalée, durée finale de 1 s, débuts A/V à un échantillon près |
| Montage sonore | Son de scène + piste superposée du même input, vitesses 0,25× et 4× avec fondus, pistes muettes/volume zéro exclues, piste tardive coupée en fin de film |

La route de proxy est testée en extrayant **la fonction réelle** de `main.cjs`
et en l'exécutant avec `vm` et les primitives Node. Le fichier `main.cjs` complet
n'est jamais exécuté. Cela ne teste pas l'enregistrement du protocole ou les
politiques d'origine/CORS dans Chromium. Les URL réseau hostiles ne sont que des
chaînes ; aucun appel réseau n'est effectué par la suite.

## Révision vérifiée et limites

Une exécution intermédiaire a détecté l'ajout externe de la méthode `frames` dans
`media.cjs`. Le contrôle d'empreintes a invalidé cette exécution. La dernière
exécution complète utilise la nouvelle version, stable du début à la fin :

| Source | SHA-256 |
| --- | --- |
| `media.cjs` | `b43b410e14c2524d7e227e2c38d89b624fa8ab4e5a89aa2ed69e9e74bb966e00` |
| `heic-worker.cjs` | `5f21e935a197fcadfa52a5f11f45a492419701000d2c156975bbdb668ebe4797` |
| `archive.cjs` | `a1ec82a4f813970b9ea50e124791e7c9f77d3eed7b3397068ee57bf7bb4c3bed` |
| `audio-render.cjs` | `dbb1387c9343cfb0b4f5cba063626876192ac75cebc24a8141f1ff912537fe05` |

Les empreintes des 12 fixtures sont également contrôlées avant/après. Cette mission
n'a modifié que `tests/media.test.cjs` et ce rapport. Aucun changement de source,
d'UI, de dépendance, de build ou de configuration d'installateur n'a été effectué.
Aucune fixture n'a été ajoutée à l'installateur et aucune application n'a été lancée.

Limites : pas de test Electron complet, de codec Windows, de rendu graphique du
montage, de crash machine pendant une publication, de saturation disque, de gros
fichier/HDR/VFR ou de HEIC multi-image. L'annulation déterministe couvre FFmpeg et
le mix, pas l'interruption du worker HEIC à toutes les étapes. Les tests de mix
utilisent des sinusoïdes courtes ; ils vérifient les flux, durées, décalages et
fenêtres sonores, sans constituer une évaluation perceptuelle exhaustive des fondus
ou du changement de vitesse.
