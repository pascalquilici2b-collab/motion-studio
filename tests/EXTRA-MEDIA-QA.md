# Tests complémentaires média — 30 novembre 2026

**7/7 tests réussis, aucun échec/skip/todo, 29,45 secondes, code de sortie 0.**
Aucun nouveau défaut bloquant reproduit dans le périmètre demandé. Un écart de
durée VFR/CFR d'une image est mesuré et détaillé ci-dessous.

Seuls `tests/extra-media.test.cjs` et ce rapport ont été créés. Les sources,
les tests précédents, les fixtures existantes et le build n'ont pas été modifiés.
Aucun Electron, build, téléchargement ou installation. La rotation portrait
déjà couverte n'a pas été retestée.

## Exécution

Depuis `desktop`, dans PowerShell :

```powershell
$env:NODE_PATH = 'C:/Users/Pascal QUILICI/AppData/Local/MotionStudio/desktop-build/node_modules'
node --test --test-concurrency=1 --test-reporter=spec .\tests\extra-media.test.cjs
```

Chaque test produit sa propre fixture synthétique et l'importe réellement via
`MediaStore.import`. Tous les fichiers générés sont placés sous un unique dossier
TEMP créé par `mkdtemp`. Chaque cas peut aussi être exécuté seul avec
`--test-name-pattern`. Par défaut, le dossier est nettoyé en fin de suite.
Pour conserver les preuves : définir `$env:EXTRA_MEDIA_QA_KEEP = '1'` avant le run.

Les commandes de génération/probe/décodage sont limitées à 30 s par processus ;
l'import est annulé après 45 s et chaque test dispose de 60 s. Aucun réessai
automatique. Un cas en erreur est enregistré puis signalé normalement.

Runtime vérifié : Node **24.22.3**, FFmpeg **6.1.1 essentials Gyan** provenant de
`ffmpeg-static` dans le build local ; ffprobe embarqué
**2023-02-13-git-2296078397 essentials Gyan**. FFmpeg 9.1 n'est pas utilisé.

Preuves conservées pour cette exécution :

- Médias sources, bibliothèques importées et rapport machine :
  `C:/Users/PASCAL~1/AppData/Local/Temp/motion-extra-media-qa-KH2ThW/`.
- Rapport machine : `observations.json` dans ce dossier ; versions, commandes
  reproductibles, SHA des sources, propriétés avant/après, horodatages décodés,
  temps de génération/import et résultat de chaque test.
- Journal : `C:/Users/PASCAL~1/AppData/Local/Temp/motion-extra-media-run-J5KOOm/tests.txt`.

## Résultats mesurés

| Test | Source réelle | Proxy / résultat | Import seul |
| --- | --- | --- | ---: |
| HDR10 | MOV HEVC Main 10, 320 × 180, 6 images, 1 s, PQ / BT.2020 | `hdrConverted: true`, H.264 8 bits, BT.709, 320 × 180, 6 images, 1 s | 1,605 s |
| HLG | MOV HEVC Main 10, 320 × 180, 6 images, 1 s, HLG / BT.2020 | `hdrConverted: true`, H.264 8 bits, BT.709, 320 × 180, 6 images, 1 s | 1,632 s |
| VFR | MP4 H.264, 160 × 96, 9 images, 1,2 s, intervalles variables | CFR 7,5 images/s, 10 images, **1,333333 s** | 0,832 s |
| WAV 44,1 kHz | PCM s16le mono, 44 100 Hz, 1 s | PCM s16le stéréo, **48 000 Hz**, 1 s ; 48 000 échantillons après décodage mono | 0,973 s |
| UHD 4K | MP4 H.264, **3840 × 2160**, 2 images, 1 s | H.264 8 bits, **3840 × 2160**, 2 images, 1 s | 2,534 s |
| Dépassement du plafond | MP4 H.264, **3842 × 2162**, 2 images, 1 s | **3840 × 2160**, dimensions paires, 2 images, 1 s | 2,875 s |
| Dimensions impaires | MP4 H.264 4:4:4, **161 × 91**, 2 images, 1 s | H.264 4:2:0, **160 × 90**, 2 images, 1 s | 4,075 s |

Les temps sont des mesures murales de cet unique run, sans moyenne ni garantie
de performance ; ils excluent la génération et les contrôles complémentaires.
La suite dure 29,45 s en incluant ceux-ci. Tous les proxies ont été décodés
intégralement avec arrêt sur erreur (`-xerror`).

Les sept sources occupent **928 962 octets** au total ; la plus grande, le cas
3842 × 2162, pèse **407 174 octets**. Toutes les vidéos font au plus **1,2 s**, bien
en dessous du plafond demandé de 2 s. Chaque cas 4K ne contient que deux images.
Chaque source est limitée par assertion à moins de 2 Mio.

## HDR10 et HLG

Les fixtures partent d'une mire BT.709 dont les pixels sont effectivement
convertis vers BT.2020/PQ ou BT.2020/HLG avec `zscale`, puis encodés en
`yuv420p10le`. Il ne s'agit pas seulement d'un changement d'étiquette couleur.

Pour HDR10, le test confirme également la présence de métadonnées de mastering
et MaxCLL/MaxFALL dans la première image HEVC (1000/400 pour les métadonnées
de niveau de lumière). Les deux sources sont identifiées comme **Main 10**.

Après import, le registre indique `hdrConverted: true`. Le flux du proxy possède
`color_primaries=bt709`, `color_transfer=bt709`, `color_space=bt709`,
`color_range=tv`, et le format 8 bits `yuv420p`. La première image décodée confirme
BT.709 ; les métadonnées HDR10 de mastering/lumière ne sont plus présentes dans
cette image du proxy. L'image ne devient ni noire ni uniforme : plage RGB mesurée
après réduction à 64 × 36 de **0–183** pour HDR10 et **0–185** pour HLG.

Ce contrôle valide le chemin de conversion, les métadonnées et un contenu décodé
non uniforme. Il ne certifie pas la fidélité perceptuelle du tone mapping, une
luminance physique de 1000 nits, un écran HDR ou une comparaison colorimétrique
avec un appareil de référence.

## Écart VFR/CFR observé

Les neuf images source ont les PTS suivants, en secondes :

```text
0,00  0,05  0,15  0,20  0,40  0,45  0,70  0,90  1,15
```

La durée source est 1,2 s. Le test vérifie que les intervalles sont réellement
variables, puis contrôle les PTS décodés du proxy : ils sont espacés d'environ
**0,133333 s**, avec une tolérance de 10 microsecondes. `r_frame_rate`,
`avg_frame_rate` et le fps du registre valent tous **7,5** pour le proxy.

Le proxy contient **10 images** et dure **1,333333 s**, soit **+0,133333 s**
(une image à 7,5 images/s). `asset.duration` reste à **1,2 s**. Le test accepte
au plus une période d'image plus 10 ms, conformément au contrôle demandé d'une
durée plausible. Il n'affirme donc pas une égalité stricte source/proxy.

Ce n'est pas un échec de cadence constante, mais c'est une limite utile si un
consommateur utilise directement la durée du proxy au lieu de celle du montage.
Le chemin concerné est le passage `-fps_mode cfr -r <avg_frame_rate>` dans
`media.cjs:53`. Aucun défaut de synchronisation audio VFR n'est revendiqué :
cette fixture VFR est volontairement muette.

## Audio et dimensions

Le WAV de référence est réellement à 44 100 Hz mono. Le fichier normalisé est
à 48 000 Hz stéréo, dure exactement 1 s au niveau du conteneur, et redonne
48 000 échantillons après décodage mono. RMS mesuré : **2047,56** sur l'échelle
PCM 16 bits, ce qui confirme la présence d'un signal audible.

Le plafond 3840 est testé à sa valeur exacte et avec un dépassement minimal.
Le cas impair emploie volontairement H.264 4:4:4 pour pouvoir encoder réellement
161 × 91 sans arrondi préalable. Le test vérifie les dimensions source avant
l'import, puis les dimensions finales, leur parité, le ratio d'aspect et le
nombre d'images. Le 4K n'est pas réduit à l'ancien plafond 1920.

Ce run montre que l'import fonctionne sur deux images 4K. Il ne mesure pas le pic
mémoire des processus FFmpeg et ne constitue pas un essai de charge sur de longues
séquences, un aperçu Electron 4K ou un export complet 4K.

## Intégrité des sources

Les SHA-256 sont identiques avant et après les tests :

| Source | SHA-256 |
| --- | --- |
| `media.cjs` | `8892c598684ba0a37da828c32dccbec8327690ef2adcf578263880bce36c78c9` |
| `heic-worker.cjs` | `5f21e935a197fcadfa52a5f11f45a492419701000d2c156975bbdb668ebe4797` |

Les 48 tests de la mission précédente n'ont pas été relancés. Aucun fichier n'a
été ajouté à l'installateur.
