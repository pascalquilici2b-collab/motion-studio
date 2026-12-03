# Matériel et choix des outils

Motion Studio 0.6 détecte le poste au démarrage, en arrière-plan. Atelier > Configuration affiche processeur, mémoire, stockage libre, cartes et état de l’aperçu 3D. Actualiser relance la vérification. La distribution livrée est Windows x64.

## Ce qui est mesuré

- Processeur et mémoire : système local ; stockage : volume contenant les données du studio.
- Cartes et pilotes : inventaire Windows. La mémoire vidéo reste inconnue quand elle n’est pas confirmée ; le champ WMI AdapterRAM, limité à 32 bits, n’est pas employé comme mesure de VRAM.
- WebGL : état communiqué par Electron pour l’application, avec distinction entre accélération et rendu logiciel.
- ComfyUI : essai local du moteur PyTorch installé, avec allocation, calcul et synchronisation. CUDA, ROCm et XPU ne sont annoncés qu’après réussite ; la mémoire vient des périphériques vérifiés. Un échec est distinct d’une absence d’installation.

Le diagnostic ne télécharge rien, ne démarre pas de serveur et ne génère aucun média. Les vérifications sont regroupées et mises en cache cinq minutes. Un délai dépassé donne un résultat inconnu, jamais un succès.

## Choix automatique et contrôle manuel

Le mode Automatique de ComfyUI utilise une accélération vérifiée ou le CPU lorsque celui-ci fonctionne. Processeur force le CPU au prochain lancement. Un serveur déjà ouvert conserve sa configuration ; le fermer avant de changer son mode effectif. La préférence reste sur cette machine dans hardware-settings.json, hors du montage et du partage .motionpack.

Le choix automatique des compétences tient compte des moteurs absents. Une animation sans moteur externe explicitement demandé peut utiliser le guide du moteur intégré. Blender, Remotion ou HyperFrames explicitement demandés ne sont pas remplacés silencieusement. Les ajouts et retraits manuels des cases restent prioritaires.

Les assistants reçoivent le profil et les limites au moment de créer. Ils gardent la durée, la résolution et les médias du projet. Les valeurs 720p/1080p du profil sont des conseils pour les brouillons, pas une modification des dimensions de livraison. Les rendus du studio restent séquentiels.

## Limites distinctes

Un GPU reconnu ne valide ni Vulkan pour Real-ESRGAN, ni Cycles pour Blender, ni un modèle génératif. Ces moteurs demandent leur propre essai. rembg utilise son moteur CPU ONNX. L’encodage vidéo du studio reste en H.264 logiciel ; aucun accélérateur d’encodage n’est prétendu actif.

ComfyUI nécessite toujours un modèle et un workflow compatibles avec la mémoire disponible. Une petite allocation réussie ne garantit pas qu’un film ou un gros modèle tiendra en mémoire. Les comptes Opus 5.5 et Codex restent personnels et indépendants du GPU local. Aucun abonnement ni modèle distant n’est changé automatiquement.

Les informations du matériel ne contiennent ni numéro de série, ni nom de machine, ni identifiant réseau. Le profil résumé est inclus dans la demande envoyée à l’assistant choisi, comme les autres paramètres de création ; les réglages matériels ne sont pas publiés sur GitHub.

## Sources techniques

- [État GPU Electron](https://www.electronjs.org/docs/latest/api/structures/gpu-feature-status)
- [Inventaire Windows et champ AdapterRAM](https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/win32-videocontroller)
- [Prérequis ComfyUI](https://docs.comfy.org/installation/system_requirements)

Les compatibilités des paquets évoluent. L’essai réel du moteur installé prime sur la seule présence d’une marque de carte.
