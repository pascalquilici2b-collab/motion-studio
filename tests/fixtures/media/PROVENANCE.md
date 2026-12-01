# Échantillon HEIC officiel libheif

`libheif-rainbow.heic` est une copie binaire non modifiée de
`tests/data/rainbow-451x461.heic` dans le dépôt officiel **strukturag/libheif**.
Ce fichier de test public est une mire colorée, sans photo personnelle.

- Révision figée : `12a259a5882dd99d45ec5fc77e296a3b620d1e2e`.
- Source : https://github.com/strukturag/libheif/blob/12a259a5882dd99d45ec5fc77e296a3b620d1e2e/tests/data/rainbow-451x461.heic
- Téléchargement : https://raw.githubusercontent.com/strukturag/libheif/12a259a5882dd99d45ec5fc77e296a3b620d1e2e/tests/data/rainbow-451x461.heic
- Introduction : commit `f1fd74a3a72c324c421005f896d5c87e3b976215`, Dirk Farin, « add unit-tests for HEIC/AVIF component population ».
- Test officiel utilisateur du fichier : https://github.com/strukturag/libheif/blob/12a259a5882dd99d45ec5fc77e296a3b620d1e2e/tests/component_descriptions.cc
- Taille : **7 080 octets**.
- SHA-256 : `4b2ce727f093944975f143ba2b39c4c64511b766d94552f8d51a755916e7f983`.
- HEVC Main Still Picture, conteneur HEIC réel (`ftyp` : `heic`, compatibles `mif1heic`). Dimensions ispe 452 × 462 ; après recadrage `clap` : **451 × 461**. Ce n'est pas un JPEG renommé.

## Licence et attribution

La licence publiée à la racine du dépôt libheif est **LGPL v3** pour la bibliothèque ; les applications d'exemple et wrappers sont sous MIT. La copie intégrale du fichier amont `COPYING` est fournie ici sous `libheif-COPYING.txt` (incluant LGPL v3, GPL v3 et MIT), sans modification.

Source de la licence : https://github.com/strukturag/libheif/blob/12a259a5882dd99d45ec5fc77e296a3b620d1e2e/COPYING

SHA-256 de `libheif-COPYING.txt` : `fa81ce652315b013359d6e8e4744335f31a50c7c192907176d3632f78a3b4596`.

Le fichier binaire n'a pas de déclaration de licence individuelle. La licence du dépôt et cette absence sont consignées explicitement ; le fichier n'est pas présenté comme CC0 ou libre de toute obligation. Le test `component_descriptions.cc`, lui, porte explicitement « MIT License — Copyright (c) 2026 Dirk Farin ». Cette déclaration du code de test n'est pas assimilée à une licence individuelle du média.

Le générateur recopie l'échantillon local, cette notice et la licence dans chaque nouveau jeu, après vérification des empreintes. Aucun réseau n'est nécessaire à une régénération normale.

## Relation avec catdad

`catdad-experiments/heic-convert` utilise `heic-decode` / `libheif-js`, portage de libheif. Son script officiel référence des images sur Google Drive :
https://github.com/catdad-experiments/heic-convert/blob/baf860eb2d44e5e9edacd7e82a07797a9d2dd047/scripts/images.js

Le média retenu ici vient directement des tests officiels de **libheif**, pas de ces téléchargements Drive. La licence ISC déclarée par heic-convert n'est pas attribuée à cet échantillon. Aucun compte Drive ni fichier privé n'est utilisé.
