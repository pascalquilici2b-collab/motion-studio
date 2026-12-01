# Motion Studio 0.3.0 — validation

30 novembre 2026, Windows x64.

- Suite finale : **205 tests réussis, 0 échec, 0 ignoré**, 224,91 s. Journal : final-tests.txt.
- Trois agents ont relu le modèle de projet, les sauvegardes concurrentes, les extensions, la liaison Claude, les imports et la synchronisation. Les défauts reproduits ont été corrigés puis revérifiés.
- Sauvegardes concurrentes : 5/5 cas réussis ; texte saisi pendant une sauvegarde et brouillons de conflit conservés.
- Interface réelle : glisser-déposer, montage, scission, réorganisation, calque, import de compétence, partage puis réouverture, infobulles et fenêtre compacte.
- Application emballée : import MP4, MOV HEVC orienté, PNG, WAV et HEIC ; export H.264/AAC de 3 s, 72 images, 1280×720 ; contrôles du silence avant/après la piste.
- Comparaison des 72 images exportées avec le rendu de l’aperçu : erreur moyenne 2,77/255, maximum 3,01/255 après réduction à 320×180. Un contrôle à pleine résolution donne 1,47/255. Le faible écart est lié à la compression et au redimensionnement.
- Plugin : échange MCP réel, 16 outils, lecture et modification du projet, refus des anciennes révisions et des accès sans jeton.
- Médias : 12 formats vérifiés ; HDR10 et HLG convertis en SDR ; conservation du 3840×2160 ; cadence variable normalisée ; WAV 44,1 kHz converti en 48 kHz ; transparence et orientation conservées.
- Synchronisation source : les décalages +400 ms et −200 ms sont conservés dans le WAV normalisé et dans le mix AAC. Silences contrôlés par mesures RMS.
- Archives : originaux et aperçus autonomes, validation des empreintes, refus des chemins détournés, réparation d’un aperçu local manquant.
- Dépendances de production : npm audit --omit=dev, aucune vulnérabilité signalée à cette date. Cela n’est pas un audit exhaustif des exécutables tiers.

## Essai Opus 5.5
Appel réel effectué avec le modèle claude-opus-5-5 : **quota Claude atteint**, aucun montage sauvegardé. Les réponses valides, erreurs, annulations, délais et conflits sont vérifiés séparément avec un processus simulé. La génération réelle d’un montage avec le compte n’a pas pu être validée. Aucun autre modèle ou crédit API activé.

## Outils locaux
Blender et son connecteur répondent à get_scene_info. ComfyUI 0.46 répond et reconnaît la Radeon RX 9060 XT. Excalidraw et Open Design répondent en HTTP 200. Cela vérifie leur disponibilité, pas une génération ComfyUI : aucun checkpoint génératif n’est fourni.

## Portée
Les formats acceptés supplémentaires restent dépendants des codecs. Le test 4K concerne l’import de courts clips synthétiques, pas un essai de charge sur un long film. La conversion HDR est validée techniquement, sans certification colorimétrique. Le projet exemple est une démonstration locale, pas une création issue d’Opus.

Le guide détaille les limites de l’éditeur et les outils externes. L’installateur Windows est non signé ; un essai sur un poste de collègue reste nécessaire. Les comptes ne sont pas distribués.
