# Motion Studio 0.4 — analyse et livraison

Ces modules Node n'importent pas Electron. Ils utilisent `FF()`, `probe()` et
`run()` de `media.cjs`. La mesure des pixels utilise un processus FFmpeg en flux
car `run()` traite sa sortie comme du texte et ne garde qu'une fin de stderr.
Le binaire testé est FFmpeg 6.1.1 fourni avec l'application.

## API publique

```js
const {analyze, writeReport} = require('./quality.cjs');
const {finishVideo, exportGif} = require('./delivery.cjs');

const report = await analyze(file, outputDir, {
  loop: false,
  expectedStill: [], // [{start, end}], secondes relatives au premier frame
  signal,
  onProgress: ({stage, progress}) => {}, // progress : 0..1
  targetLufs: -14,
  maxTruePeak: -2
});

report.seek = {
  status: 'pass', measured: true,
  maxErrorSeconds: 0.02, samples: 4, issues: []
};
report.hero = {
  status: 'fail', measured: true,
  issues: ['Référence visuelle différente'], detail: 'Comparaison de production'
};
await writeReport(report, outputDir);

const video = await finishVideo(input, output, {
  signal, normalizeAudio: false, targetLufs: -14, maxTruePeak: -2
});

const gif = await exportGif(input, output, {
  fps: 30, width: 960, maxBytes: 15000000,
  maxFrames: 350, maxPixels: 300000000, signal
});
```

Toutes les options peuvent être omises. `expectedStill` accepte des intervalles
finis avec `0 <= start < end`, fusionne les chevauchements, et ne modifie pas les
mesures brutes. Les cibles acceptées sont -70 à -5 LUFS et -9 à 0 dBTP.

Les chemins sont locaux et choisis par l'appelant, puis résolus en absolu. Les
arguments sont transmis sans shell. Les entrées réseau sont refusées. Aucune
liste arbitraire de dossiers autorisés n'est imposée. L'appelant doit disposer
d'un dossier inscriptible et d'un système de fichiers permettant les liens
physiques (NTFS pour l'application Windows).

`analyze` exige des noms de sortie libres ; un dossier existant avec d'autres
fichiers convient. `finishVideo` et `exportGif` refusent une destination déjà
présente, y compris un lien ou le fichier source. Ils ne remplacent jamais un
original. Les résultats sont préparés dans un sous-dossier privé sur le même
volume puis publiés par liens exclusifs. Une erreur ou annulation supprime les
partiels appartenant à l'opération et ses publications incomplètes ; les autres
fichiers sont conservés. Le dossier parent peut rester vide.

## Rapport qualité : contrat d'intégration

`analyze()` renvoie le même objet que `report.json`, avec `schemaVersion: 1` :

| Champ | Contenu |
| --- | --- |
| `source` | Chemin absolu du média analysé |
| `status` | `fail` si un contrôle échoue, sinon `review` ; jamais un succès global implicite |
| `options` | `loop`, intervalles `expectedStill` fusionnés, cibles audio |
| `checks` | Objet indexé par nom, chaque valeur `{status, detail}` |
| `video` | Dimensions, codec, `frameCount`, `declaredFrameCount`, `durationSeconds`, `declaredDurationSeconds`, méthode et tolérance |
| `motion` | Méthode, grille RGB 96×54, `transitions`, `mean`, `median`, `p95`, `max` |
| `freezes` | Méthode, seuil -60 dB, minimum 0,25 s, `intervals` avec `start`, `end`, `duration`, portions `unexpected`, éventuellement `openAtEnd` |
| `seam` | `status`, `difference`, `normalStepMedian`, `normalStepP95`, `limit`, `ratioToNormalMedian`, règle |
| `audio` | Voir mesure sonore ci-dessous |
| `contacts` | `status`, intervalle 0,25 s, maximum 96, stratégie, colonnes, lignes, `samples: [{frame,time,requestedTime}]` |
| `files` | Noms relatifs fixes : `motion`, `csv`, `report`, `html`, `contacts` (ou `null`) |
| `seek`, `hero` | Facultatifs, ajoutés par la production puis synchronisés par `writeReport` |

Les contrôles de base sont `decode`, `frameCount`, `duration`, `motion`, `freeze`,
`seam`, `contacts`, `loudness`, `truePeak`, `visualReview`.

États : `pass`, `fail`, `measured`, `not_applicable`, `not_measured`, `review`.
`measured` signifie qu'une valeur existe, sans verdict esthétique. L'absence de
piste sonore est `not_applicable`. Un silence, une durée non disponible ou une
transition impossible à mesurer n'est jamais transformé en `pass`.

`writeReport(report, outputDir)` réécrit **report.json et report.html**, conserve
les autres fichiers et renvoie le rapport actualisé ; l'objet passé est également
actualisé. Il lit uniquement les noms fixes `motion.json` et
`contact-sheet.jpg` pour reconstituer le graphe et l'image intégrée. Il ne suit
aucun chemin fourni dans `report.files`. Les destinations qui ne sont pas des
fichiers réguliers sont refusées. Les anciens rapports sont restaurés si la
publication échoue ; si la restauration est empêchée, l'erreur fournit le
dossier contenant les sauvegardes. Une interruption brutale du processus entre
les deux publications n'est pas une transaction atomique multi-fichiers.

Pour `seek` et `hero`, utiliser `{status, measured, issues?, detail?, ...mesures}`.
`pass` ou `measured` exige `measured === true`. Une liste `issues` non vide force
`fail`. Une valeur absente/inconnue devient `not_measured`. Le statut normalisé
est écrit à la fois dans `report.seek`/`report.hero` et dans `checks.seek`/`checks.hero`.
Les autres mesures de production restent intactes et sont visibles dans le HTML.
Les nombres non finis sont remplacés par `null`. L'appelant reste responsable
de la réalité des mesures qu'il fournit. Éviter les appels concurrents de
`writeReport` sur le même dossier.

## Mesures et limites de l'analyse

- Toutes les images sont décodées, sans conversion de cadence. Le nombre réel
  est comparé à `nb_frames` lorsqu'il existe. Les horodatages et durées proviennent
  de `showinfo`, y compris pour les vidéos à cadence variable. La durée est
  `dernier PTS + durée de la dernière image`, comparée à celle du flux vidéo.
- Le mouvement est la différence absolue RGB moyenne, divisée par 255, entre
  images consécutives réduites à 96×54. Seuls quelques tampons d'images restent
  en mémoire ; les séries de mesures scalaires occupent un espace proportionnel
  au nombre d'images. Ce n'est pas une mesure de mouvement optique ni une preuve
  de lisibilité ou de qualité artistique.
- `freezedetect=n=-60dB:d=0.25` tourne avant la réduction. Tous les événements
  sont lus en flux, sans dépendre de la fin des journaux. Un gel à la fin est
  fermé à la durée mesurée. Après soustraction des plages autorisées, une portion
  inattendue d'au moins 0,25 s fait échouer le contrôle. Des pauses plus courtes
  restent dans les différences image par image. Une vidéo trop courte ou à une
  seule image n'obtient pas un faux succès de détection des gels.
- La couture compare dernière/première image à `max(3/255, 3 × p95)` des pas
  ordinaires. Ce seuil est une heuristique explicitement publiée, pas un jugement
  universel. Le ratio est `null` si le pas médian vaut zéro. `loop:false` donne
  `not_applicable` même si l'écart a été mesuré.
- Contacts à 0 ; 0,25 ; 0,50 s, etc. jusqu'à 24 s. Au-delà, 96 demandes réparties
  de la première à la dernière image. La première image à/après chaque demande
  est sélectionnée ; les doublons sont supprimés pour les cadences très faibles.
  Les temps effectivement choisis figurent dans le rapport.
- Sorties : `motion.json` (toutes les mesures, première différence `null`),
  `motion.csv`, `report.json`, `report.html`, `contact-sheet.jpg` quand mesurable.
  Le HTML n'utilise aucun CDN, script ou fichier distant : SVG et JPEG base64
  intégrés, texte échappé. Le graphe représente au plus 1 000 maxima de groupes ;
  les séries complètes restent disponibles dans JSON/CSV.

## Son et livraison MP4

La mesure utilise `ebur128=peak=true:framelog=verbose` sur le fichier réellement
décodé. `audio` contient `integratedLufs`, `truePeakDbtp`, les valeurs brutes sous
forme de chaînes, `state`, `method`, `resolutionDb:0.1`, les cibles,
`loudnessStatus` (tolérance ±1 LU) et `truePeakStatus`.

Dans l'analyse, `measuredOn:'decoded_input'` et `finalAac` précisent si la piste
analysée est AAC ; aucune conversion cachée n'est faite. Analyser le MP4 livré
pour contrôler son AAC final. Dans `finishVideo`, `measuredOn:'final_aac'` est
systématique quand une piste audio existe. La valeur de plancher -70 LUFS ou
un pic `-inf` n'est pas présenté comme une mesure de conformité : les valeurs
non mesurables deviennent `null` et l'état précise silence/hors mesure.

La sortie MP4 utilise H.264 High, yuv420p, AAC 48 kHz à 192 kbit/s et faststart.
Une vidéo déjà H.264 High/yuv420p à dimensions paires peut être copiée ; sinon
elle est encodée avec libx264, CRF 18. Les dimensions impaires sont complétées.
Le premier flux vidéo non attaché et la première piste audio sont retenus.
Aucun `-shortest` ni tronquage temporel n'est appliqué.

Avec `normalizeAudio:false`, le gain est conservé et les dépassements sont
rapportés (`status:'review'`) ; ils ne déclenchent pas une normalisation cachée.
Avec `true`, loudnorm mesure puis normalise avec les statistiques de première
passe. Silence/non-fini : la normalisation est explicitement non applicable,
sans injecter `inf`/`NaN` dans les filtres. Après encodage AAC, un pic supérieur
à la cible entraîne une nouvelle conversion depuis l'audio original avec une
atténuation supplémentaire (dépassement + 0,2 dB). Quatre corrections maximum ;
un dépassement persistant rejette la livraison. Le LUFS final est toujours
rapporté, même si la priorité au pic l'écarte de la cible. La précision annoncée
est celle du résumé ebur128, soit 0,1 dB.

Retour de `finishVideo` : `{output, bytes, durationSeconds, video, audio,
normalization, status, note}`. `normalization` indique `requested`, `applied`,
`passes`, `correctionAttempts`, `attenuationDb`, `history` et, si applicable,
`firstPass`/`reason`. `complete` signifie que le fichier est produit, jamais une
garantie universelle de diffusion, de qualité visuelle ou de compatibilité HDR.

## GIF

La cadence doit être dans ]0,100] ; les quatre bornes entières sont strictement
positives et sûres. Les dimensions sont contrôlées avant le calcul de palette,
puis mesurées sur une image convertie. Le comptage préalable décode au plus
`min(maxFrames, floor(maxPixels / pixelsParImage)) + 1` images pour détecter les
dépassements. Ce plafond concerne **uniquement la vérification**, jamais le GIF
livré. `maxPixels` est la somme des pixels de tous les canevas, pas la seule
surface d'une image.

Palette globale en première passe avec `palettegen`, réutilisée avec
`paletteuse=dither=sierra2_4a` en seconde passe. Le GIF complet est ensuite sondé
et décodé : nombre d'images, dimensions, pixels cumulés et octets vérifiés ;
dépassement ou incohérence = erreur et suppression du partiel. Aucune réduction
silencieuse de durée, de cadence, de largeur ni de qualité pour entrer dans la
limite. Le GIF boucle et ses délais sont quantifiés à 10 ms.

Retour : `{output, bytes, frames, pixels, width, height, durationSeconds,
fpsRequested, fpsMeasured, limits, palette, status, note}`.

## Exécution des tests réels

Depuis `desktop`, dans PowerShell :

```powershell
$env:NODE_PATH='C:/Users/Pascal QUILICI/AppData/Local/MotionStudio/desktop-build/node_modules'
node --test --test-concurrency=1 tests/quality.test.cjs tests/delivery.test.cjs
```

Fixtures FFmpeg de 1 à 2 s dans des dossiers temporaires privés, nettoyés en fin
de test. Exception volontaire : les horodatages de 120 images générées en 2 s
sont étirés à environ 40 s pour vérifier la répartition des contacts longs sans
produire des milliers d'images. Aucun Electron, aucun serveur, aucune ressource
réseau et aucun fixture stocké dans le dépôt.

Contrôles réels : fixe/mobile, gels en fin et autorisés, couture continue/cassée,
VFR, image unique, audio seul, AAC mesuré indépendamment, silence, copie vidéo,
profil High, placement de l'atome MP4 `moov`, loudnorm à deux passes, correction
du dépassement AAC, palette GIF avec erreur RGB mesurée, limites exactes et
dépassées, annulation pendant les opérations, collisions, conservation des
fichiers utilisateur, régénération JSON/HTML avec `seek` et `hero`.

Références officielles : [freezedetect](https://ffmpeg.org/ffmpeg-filters.html#freezedetect),
[loudnorm](https://ffmpeg.org/ffmpeg-filters.html#loudnorm),
[ebur128](https://ffmpeg.org/ffmpeg-filters.html#ebur128-1),
[palettegen](https://ffmpeg.org/ffmpeg-filters.html#palettegen),
[paletteuse](https://ffmpeg.org/ffmpeg-filters.html#paletteuse).
Les options ont également été exécutées sur le binaire 6.1.1 embarqué.
