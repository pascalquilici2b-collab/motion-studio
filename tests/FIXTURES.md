# Fixtures média de Motion Studio Windows

Jeu de **12 fichiers / 314 907 octets (307,53 Kio)**, préparé et vérifié le
30 novembre 2026. Les vidéos durent une seconde, comportent 12 images et une
piste sonore réellement non silencieuse. Les médias synthétiques utilisent
la mire animée `testsrc2` et une sinusoïde de 660 Hz, mono, 48 kHz.
Aucun média utilisateur, aucune photo privée, aucune application lancée.

## Emplacements

- `media-fixtures.cjs` : générateur et vérificateur Node autonome, modules intégrés uniquement.
- `fixtures/media/` : jeu immédiatement utilisable, notices et `manifest.json`.
- `fixtures/upstream/` : HEIC officiel inchangé, licence amont et provenance ; source locale pour chaque régénération.
- `fixtures/validation.json` : bilan des contrôles effectués sur cette machine.

Le manifeste contient les empreintes SHA-256, tailles, codecs, formats de pixels,
dimensions, durées, nombres d'images décodées, rotation, transparence, mesure RMS
du son et résultats de compatibilité. Les arguments FFmpeg utilisés sont conservés
dans `commands`, avec `{output}` à la place du chemin de sortie.

## Générer dans un nouveau dossier

Depuis `desktop`, avec Node et les commandes `ffmpeg` / `ffprobe` existantes :

```powershell
node .\tests\media-fixtures.cjs generate "$env:TEMP\motion-fixtures-001"
```

Le mot `generate` est facultatif : le premier argument peut être directement le
répertoire. **Le répertoire est obligatoire et doit être absent ou vide.** Un
répertoire déjà rempli, même par une précédente génération, est refusé. Aucun
mode `--force`, aucune suppression automatique de fichiers existants. Choisir
un autre dossier pour recommencer. Les fichiers de sortie sont créés sans écrasement.
En cas d'échec, les fichiers partiels restent dans le dossier choisi pour diagnostic.

La génération est hors ligne : le HEIC et les notices sont recopiés depuis
`fixtures/upstream` après vérification des empreintes du HEIC et de la licence.
Conserver ce sous-dossier à côté du script. Aucun téléchargement ni ajout de
dépendance n'est effectué. Le générateur ne cherche pas les médias de l'utilisateur.

Les exécutables peuvent être sélectionnés par `--ffmpeg`, `--ffprobe` ou les
variables `FFMPEG_PATH`, `FFPROBE_PATH`. Pour un jeu entièrement vérifié, utiliser
une version qui sait démultiplexer le HEIC ; ici **Gyan FFmpeg/ffprobe 9.1**.

Pour vérifier aussi avec le FFmpeg 6.1.1 du build local existant :

```powershell
node .\tests\media-fixtures.cjs generate "$env:TEMP\motion-fixtures-002" --compat-ffmpeg "$env:LOCALAPPDATA\MotionStudio\desktop-build\node_modules\ffmpeg-static\ffmpeg.exe"
```

`COMPAT_FFMPEG_PATH` est l'équivalent de `--compat-ffmpeg`. L'absence de cette
option signifie que la seconde version n'est pas testée ; aucun succès n'est
inventé. Le FFmpeg 6.1.1 n'est pas adapté comme vérificateur principal du jeu
complet, car il échoue sur le conteneur HEIC.

## Vérifier un jeu existant sans le modifier

```powershell
node .\tests\media-fixtures.cjs verify .\tests\fixtures\media --compat-ffmpeg "$env:LOCALAPPDATA\MotionStudio\desktop-build\node_modules\ffmpeg-static\ffmpeg.exe"
```

Le résultat JSON est écrit sur la sortie standard ; cette commande ne crée,
ne régénère et ne réécrit aucun fichier. Un manifeste présent sert aussi à
vérifier les SHA-256. Une erreur inattendue donne un code de sortie non nul.
L'échec HEIC connu de **6.1.1** est identifié précisément par sa version et le
message `moov atom not found`, et reste un statut d'incompatibilité explicite.
Une erreur sur un autre format, une autre cause ou un exécutable manquant échoue.

Utilisation depuis un test Node, sans effet de bord au chargement :

```javascript
const {FIXTURES, generateFixtures, verifyFixtures} = require('./media-fixtures.cjs');
// generateFixtures(newDirectory, {ffmpeg, ffprobe, compatFfmpeg});
// verifyFixtures(existingDirectory, {ffmpeg, ffprobe, compatFfmpeg});
// FIXTURES : noms des fichiers et codecs attendus, utilisables pour des tests d'import.
```

## Inventaire mesuré

| Fichier dans `fixtures/media` | Codecs | Dimensions | Durée mesurée | Octets |
| --- | --- | --- | --- | ---: |
| `h264-aac.mp4` | H.264 / AAC | 160 × 96 | 1,000 s | 15 540 |
| `hevc-aac-rotate90.mov` | HEVC `hvc1` / AAC | 160 × 96 stocké ; 96 × 160 affiché | 1,000 s | 17 054 |
| `vp9-opus.webm` | VP9 / Opus | 160 × 96 | 1,008 s | 14 704 |
| `mpeg4-pcm.avi` | MPEG-4 Part 2 / PCM s16le | 160 × 96 | 1,000 s | 123 174 |
| `tone-pcm.wav` | PCM s16le, mono, 48 kHz | — | 1,000 s | 96 044 |
| `tone.mp3` | MP3, mono, 48 kHz | — | 1,000 s | 8 468 |
| `pattern-alpha.png` | PNG RGBA | 160 × 96 | image fixe | 3 303 |
| `pattern.jpg` | JPEG (`mjpeg`) | 160 × 96 | image fixe | 4 032 |
| `pattern-alpha.webp` | WebP lossless avec alpha | 160 × 96 | image fixe | 1 832 |
| `pattern.tiff` | TIFF RGB, compression deflate | 160 × 96 | image fixe | 2 612 |
| `animated.gif` | GIF, 8 images, boucle infinie | 160 × 96 | 1,010 s | 21 064 |
| `libheif-rainbow.heic` | HEVC Main Still Picture / HEIC | 452 × 462 avant recadrage | image fixe | 7 080 |

Le MOV porte une vraie matrice de rotation de **+90°**, écrite lors d'un remuxage
avec `-display_rotation:v:0 90`. Les pixels encodés restent en paysage ; la sortie
décodée est contrôlée en portrait. Voir la [documentation FFmpeg de cette option](https://ffmpeg.org/ffmpeg.html#Video-Options).

Les six fichiers audio ou vidéo avec son donnent chacun **48 000 échantillons**
après décodage ; le RMS est compris entre 2 750,79 et 2 895,66 sur 32 768.
PNG et WebP conservent un alpha de **153/255**. Le GIF est muet : il ne peut pas
contenir de piste audio. Sa durée varie du nominal de 1 s à cause de la précision
au centième de seconde des délais GIF. Le JPEG reçoit une durée technique de
0,04 s par ffprobe ; cela ne lui confère pas une durée de lecture réelle.

## Vérifications et reproductibilité

- **12/12** : probe avec `ffprobe 9.1 -count_frames`, vérification des codecs,
  dimensions, durées, pistes, rotation et nombre d'images.
- **12/12** : décodage complet avec FFmpeg 9.1, `-xerror`, toutes les pistes
  audio/vidéo explicitement sélectionnées, sortie nulle et fin de progression vérifiée.
- **11/12** : décodage complet avec le FFmpeg 6.1.1 embarqué ; seul le HEIC est
  incompatible, voir ci-dessous.
- **12/12** : empreintes des médias identiques entre deux générations avec le
  même FFmpeg 9.1, dont une dans un chemin avec espace et accent.
- Refus d'un dossier rempli et préservation de ses fichiers ; argument de sortie
  obligatoire ; exécutable absent détecté avant création du dossier ; `verify`
  sans écriture ; corruption volontaire d'une copie détectée par SHA-256.

Le contenu synthétique, les durées et les paramètres sont fixes, avec un seul
thread d'encodage et les métadonnées supprimées. L'identité binaire est vérifiée
**pour la même chaîne FFmpeg** ; elle n'est pas garantie entre versions de FFmpeg,
bibliothèques de codecs, architectures ou systèmes différents. Les versions
exactes figurent dans le manifeste. Les adresses internes présentes dans un
message d'erreur FFmpeg peuvent changer entre deux rapports.

Chaque média doit peser moins de 256 Kio, et l'ensemble des médias moins de 1 Mio ;
le vérificateur impose ces limites. Les notices et rapports sont exclus de cette
somme. Les doublons temporaires utilisés pour la vérification ont été supprimés.

## HEIC, provenance et licence

L'échantillon provient directement des **tests officiels strukturag/libheif**,
et non d'un fichier privé ou d'une image renommée. Révision figée, URL d'origine,
SHA-256, attribution à Dirk Farin et portée exacte des licences sont réunis dans
[`fixtures/upstream/PROVENANCE.md`](fixtures/upstream/PROVENANCE.md).
Le fichier amont `COPYING` complet est fourni et recopié avec chaque jeu.

Le dépôt annonce LGPL v3 pour la bibliothèque et MIT pour les exemples/wrappers ;
le code du test consommant ce média porte MIT. **Aucune licence individuelle du
binaire n'est publiée** : la notice distingue ces éléments au lieu d'attribuer
abusivement une licence ISC/CC0 au média. La fixture vient de libheif, pas du
Google Drive référencé par les tests de catdad/heic-convert.

## Limites constatées et cas non testés

1. **FFmpeg 6.1.1 ne lit pas ce HEIC** : `moov atom not found`. Son décodeur HEVC
   fonctionne sur le MOV, mais cela ne prouve pas la prise en charge du conteneur HEIC.
2. **Recadrage HEIC impair avec FFmpeg 9.1** : l'ispe/probe vaut 452 × 462,
   le test libheif attend 451 × 461 après `clap`, et le décodage FFmpeg par défaut
   donne 450 × 460. Le manifeste enregistre l'attendu et l'observé, avec le statut
   `chroma-aligned-crop-differs-from-libheif`. Ne pas utiliser ce résultat pour
   affirmer que le cadrage est identique à libheif.
3. Le contrôle TIFF emploie le décodage normal avec `-xerror`. Le mode supplémentaire
   `-err_detect explode` de FFmpeg 9.1 rejette le tag standard TIFF 296/0x128
   (`ResolutionUnit`) de son propre encodeur ; ce mode n'est pas utilisé.
4. Aucune validation de lecture/import/export dans Motion Studio, Electron,
   Chromium ou les codecs Windows. Aucune exécution de heic-convert/libheif-js,
   aucune installation, aucun build. Ce jeu valide les médias et les FFmpeg existants.
5. Non couverts : HEIC iPhone multi-image/grille, Live Photos, alpha HEIC, HDR/10 bits,
   rotation EXIF JPEG, TIFF multipage, WebP animé, cadence variable, pistes multiples,
   fichiers longs, tronqués ou volontairement malformés. La corruption testée ici
   vérifie l'intégrité du jeu, pas la robustesse de l'importateur.
