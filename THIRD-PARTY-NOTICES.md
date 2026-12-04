# Composants tiers

Les bibliothèques conservent leurs licences et mentions d’origine dans `plugin/licenses` et dans leurs répertoires. Le catalogue indique leur source et révision. Les moteurs externes ne sont pas intégralement incorporés dans l’éditeur de scènes.

- Electron 45.5.0 : MIT et licences Chromium/Node incluses dans la distribution.
- ffmpeg-static 5.3.0 : GPL-3.0-or-later ; exécutable FFmpeg 6.1.1 essentials de gyan.dev, copyright FFmpeg. Licence incluse dans le package. Sources et construction : https://github.com/eugeneware/ffmpeg-static et https://www.gyan.dev/ffmpeg/builds/ ; code amont : https://ffmpeg.org/releases/ffmpeg-6.1.1.tar.xz . Le programme appelle FFmpeg comme processus distinct.
- Blender MCP 2.4.0 : GPL-3.0-or-later, source complète de l’addon fournie dans `optional/blender_mcp.py`, licence adjacente. https://github.com/ahujasid/mcp-for-blender
- GSAP skills, Papercraft, Motion Design, Blender skills, Uns﻿lop et Hallmark : licences originales conservées. La licence du moteur GSAP reste distincte de celle de ses skills.
- Anidoodle et HyperFrames : Apache-2.0, licences et notices conservées.
- Remotion : https://github.com/remotion-dev/remotion/blob/main/LICENSE.md ; consulter le module `remotion-license` avant un usage en équipe. La présence de ses guides ne vaut pas achat d’une licence entreprise.
- Impeccable : licence et notice originales conservées ; son moteur peut demander un téléchargement à la première utilisation.
- Excalidraw, React et Vite sont téléchargés séparément lors de leur installation, avec leurs licences npm.

Les programmes optionnels Blender, ComfyUI et Open Design sont téléchargés depuis leurs distributeurs. Aucun compte, jeton d’authentification ou modèle génératif personnel n’est inclus.

## Interface
Source Sans 3 — Adobe, SIL OFL 1.1 (ui/fonts/LICENSE.txt).
Lucide Static 1.84.0 — ISC (ui/LUCIDE-LICENSE.txt).
Design cleanup guided by Unslop, Damir Sokolovsky, CC BY 4.0: https://github.com/heydamir/unslop .

## Médias et archives 0.3.0
- @ffprobe-installer/win32-x64 5.1.0 : GPL-3.0, exécutable FFprobe du 13 février 2023 (2296078397), distribution Gyan. Sources : https://github.com/SavageCore/node-ffprobe-installer et https://github.com/FFmpeg/FFmpeg/tree/2296078397 . Licence complète dans optional/FFPROBE-GPL-3.0.txt.
- heic-convert 2.1.0 / heic-decode 2.1.0 : ISC, https://github.com/catdad-experiments/heic-convert et https://github.com/catdad-experiments/heic-decode .
- libheif-js 1.23.5 : LGPL-3.0, https://github.com/catdad-experiments/libheif-js ; libheif : https://github.com/strukturag/libheif . Code et licences du module dans la distribution.
- pngjs : MIT ; jpeg-js : BSD-3-Clause. Licences dans leurs packages.
- yauzl 3.4.0, yazl 3.3.1 : MIT, https://github.com/thejoshwolfe/yauzl et https://github.com/thejoshwolfe/yazl .
Les fichiers de test HEIC et les médias de vérification ne sont pas inclus dans l’installateur.

Moteurs intégrés 0.4 : Three.js r187 (MIT, vendor/THREE-LICENSE.txt), lottie-web 5.13.0 (MIT, vendor/LOTTIE-LICENSE.md), GSAP 3.15.1 (Standard No Charge, notice officielle vendor/GSAP-LICENSE.html et https://gsap.com/community/standard-license/). Les notices de copyright des distributions originales sont conservées.

## Lecture des références (0.9)

- PDF.js / pdfjs-dist 6.5.438 — Mozilla et contributeurs — Apache-2.0 — https://github.com/mozilla/pdf.js
- htmlparser2 12.0.0 — Felix Böhm et contributeurs — MIT — https://github.com/fb55/htmlparser2

Les dépendances et leurs notices sont incluses dans les paquets npm distribués avec l’application.
