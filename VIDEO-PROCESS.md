# Agrandissement vidéo ×2

```js
const {upscaleVideo} = require('./video-process.cjs');
const result = await upscaleVideo(input, output, {
  fps: 30,
  signal,
  onProgress: ({stage, progress, frame, fps, framesEstimated}) => {}
});
```

`input` est l'aperçu vidéo local normalisé ; `output` est un nouveau chemin
`.mp4`. Les trois options sont facultatives. La cadence doit être un nombre
fini compris entre 1 et 60. La conversion utilise explicitement cette cadence
fixe : elle peut dupliquer ou retirer des images sans changer volontairement la
vitesse. Aucun plafond de nombre d'images ni coupure silencieuse n'est appliqué.

## Dimensions et entrée

- **×2 exact sur chaque axe**, jamais une valeur annoncée après plafonnement.
- Source limitée à **1 920 pixels sur le grand côté** ; au-delà, erreur
  `SOURCE_TOO_LARGE` avant de lancer les moteurs.
- Sortie limitée à **3 840 pixels sur le grand côté**. « 4K » signifie ici cette
  limite, y compris pour les vidéos verticales ou carrées.
- Real-ESRGAN `realesrgan-x4plus` calcule chaque image en ×4. FFmpeg la réduit
  ensuite aux dimensions originales ×2 avec Lanczos.
- Entrée : fichier MP4 local avec signature `ftyp`, une vidéo H.264/yuv420p,
  pixels carrés, sans rotation, SDR, démarrant à zéro. Utiliser l'aperçu créé par
  Motion Studio pour les autres codecs, orientations ou espaces colorimétriques.
  Les chemins réseau HTTP et les playlists déguisées sont refusés ; les entrées
  FFmpeg sont forcées au démultiplexeur MOV/MP4 et aux protocoles `file,pipe`.

L'agrandissement ne garantit pas la récupération de détails perdus ni la
suppression du flou. Le modèle travaille image par image, sans cohérence
temporelle apprise ; un scintillement peut nécessiter une revue visuelle.

## Traitement et mémoire

Un décodeur FFmpeg produit des PNG dans un tuyau. Le parseur lit la signature,
les en-têtes et les longueurs de blocs, vérifie les dimensions et refuse les
images tronquées ou trop volumineuses. Sa capacité est limitée à
`largeur × hauteur × 4 + 1 Mio`. Il conserve une seule image décodée, en plus
des tampons bornés des tuyaux.

Pour chaque image, le wrapper appelle exactement
`tool-actions.processMedia('upscale', frame.png, upscaled.png, options)`.
La concurrence du modèle est **1**. Deux noms de fichiers temporaires sont
réutilisés et supprimés après chaque image : il n'existe aucune séquence de PNG
croissant avec la durée du film. Le PNG ×4 est envoyé par blocs de 64 Kio vers
l'encodeur en respectant sa capacité d'écriture. Le mode `zerolatency` désactive
l'anticipation d'images de l'encodeur.

Les moteurs ont leurs propres tampons de travail : la borne du parseur ne
prétend pas borner toute la mémoire GPU/FFmpeg/ncnn. L'image ×4 et les
temporaires internes de `processMedia` occupent un espace proportionnel à une
image, et les MP4 intermédiaire/final un espace proportionnel au film compressé.
Il faut prévoir cet espace libre. Le moteur ncnn est relancé par image selon
l'API existante ; les films longs peuvent prendre beaucoup de temps.

## Vidéo et son

Sortie H.264 **High**, **yuv420p**, CRF 18, cadence fixe demandée, MP4
**faststart**. Les images, dimensions, profil, cadence, durée vidéo et nombre de
pistes audio sont contrôlés après création ; le MP4 final est entièrement
décodé une fois avant publication.

Toutes les pistes audio de l'entrée sont remappées depuis le fichier source.
Les pistes **AAC sont copiées sans réencodage**. Les autres codecs audio sont
convertis en AAC 48 kHz / 192 kbit/s. Aucune normalisation du volume, aucun
`-shortest` ni rognage temporel n'est appliqué. Un film sans audio reste sans
audio. Le conteneur peut donc durer plus longtemps que sa vidéo si une piste
audio source la dépasse. Le fichier d'entrée n'est jamais réécrit.

## Publication et annulation

Le travail se fait dans un sous-dossier privé `.motion-video-*` du dossier de
sortie. Une destination existante, y compris un lien ou le fichier source,
est refusée. La publication utilise un lien physique exclusif sur le même
volume : une création concurrente de la destination reste intacte.
NTFS convient ; un système de fichiers sans liens physiques donne une erreur.

L'annulation est transmise au moteur d'image et à chaque opération FFmpeg.
Le wrapper termine uniquement ses propres décodeur/encodeur ; `processMedia`
arrête son propre processus ncnn. Il attend leur terminaison et nettoie ses
temporaires avant de rejeter l'appel. Une erreur suit le même nettoyage.
La source et les fichiers voisins sont conservés.

Le lien final constitue le point de validation : une annulation reçue après
cette publication ne révoque pas un résultat déjà produit. Les exceptions des
observateurs de progression sont ignorées pour préserver le nettoyage.

## Résultat et progression

`onProgress` reçoit une progression monotone **0..1**, avec les étapes `probe`,
`upscale`, `audio`, `verify`, `publish`, `done`. `frame` est le nombre d'images
déjà traitées. `framesEstimated`, lorsqu'il existe, est une estimation destinée
uniquement à l'affichage ; `result.frames` est le nombre effectivement traité
et vérifié. La durée vidéo peut être quantifiée à une image à la cadence choisie.

Le résultat contient :

```js
{
  kind: 'upscale', input, output,
  sourceWidth, sourceHeight, width, height,
  scale: 2, scaleX: 2, scaleY: 2,
  model: 'realesrgan-x4plus', modelScale: 4,
  maxSourceLongEdge: 1920, maxOutputLongEdge: 3840,
  fps, frames, durationSeconds, containerDurationSeconds, bytes,
  audio: {streams, copiedAac, transcodedAac},
  pipeline: {
    concurrency: 1, tempFrameSlots: 2,
    maxDecodedPngBytes, peakDecodedPngBytes
  }
}
```

`scale`, `scaleX` et `scaleY` sont calculés à partir des dimensions finales
mesurées. Le module ne retourne pas de succès si les dimensions ne sont pas ×2.

## Vérification

```powershell
$env:NODE_PATH='C:/Users/Pascal QUILICI/AppData/Local/MotionStudio/desktop-build/node_modules'
node --test --test-concurrency=1 tests/video-process.test.cjs
node --test --test-concurrency=1 tests/services.test.cjs
```

Le premier test utilise **le ncnn installé**, sans simulation : deux images
synthétiques 16×16 avec AAC, agrandies à 32×32 à 30 images/s. Le hash des paquets
AAC doit rester identique ; le hash du fichier source aussi. Aucun téléchargement,
compte ou Electron n'est nécessaire. L'absence du moteur fait échouer ce test.

Les autres tests vidéo utilisent le vrai FFmpeg et remplacent seulement le
calcul neuronal lorsqu'il n'est pas le sujet du test. Ils vérifient le parseur
fragmenté/coalescé, les bornes, le changement de cadence, la concurrence 1,
l'annulation et la fermeture des processus, les erreurs, les collisions de
sortie et les observateurs défaillants. Le test des services vérifie séparément
l'aiguillage vidéo, les options transmises, le maintien de la branche image
et le refus du détourage vidéo.

Pour les clips de la bibliothèque, `audioInput` transmet leur WAV séparé (PCM 16 bits, 48 kHz, stéréo). Ce son remplace celui de l’aperçu et est converti en AAC dans le résultat. Ses dimensions audio et son intégrité pendant le traitement sont vérifiées. Sans cette option, les pistes présentes dans le MP4 d’entrée sont conservées comme décrit plus haut.
