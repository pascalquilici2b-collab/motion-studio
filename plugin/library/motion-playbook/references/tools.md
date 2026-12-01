# Choisir un outil dans le Studio commun

| Besoin | Ressource | Ce qui constitue une disponibilité réelle |
|---|---|---|
| Direction dessinée | Anidoodle | SKILL.md lisible; guide, même si des exemples de code sont fournis |
| Papier découpé | Papercraft | Guide du plugin; rendu par le moteur choisi |
| Références de style | mg-styles-15 | SKILL.md, 15 prompts originaux, grille de revue, modèle de brief et licence MIT embarqués; films et audio non inclus |
| Nettoyage de design | Unslop | Guide CC-BY-4.0, crédit Damir Sokolovsky conservé |
| Identité graphique | Hallmark | Guide du plugin; ne lance aucun service de génération |
| Storyboard dessiné | Excalidraw | Paquet local et page Excalidraw joignable; pas d'API health propre |
| Exploration design | Open Design | Exécutable et réponse `/api/health`; aucun appel de son assistant dans le diagnostic |
| Graphe de génération | ComfyUI | Python, main.py et `/system_stats`; les modèles sont une vérification séparée |
| Scène 3D | Blender | Vrai blender.exe; version et ping du connecteur 9876 séparés |
| 3D web | Three.js | Paquet et entrée locaux; rendu GPU à contrôler dans le projet |
| Animation de propriétés | GSAP | Paquet local; timeline en pause sous l'horloge maître |
| Animation vectorielle | Lottie | lottie-web local; contrôle par image et médias chargés |
| Composition React | Remotion | Paquet racine ou runtime isolé LocalAppData/MotionStudio/engines/remotion avec son CLI; vérifier séparément navigateur, codecs et licence d'utilisation |
| Composition HTML | HyperFrames | Paquet racine, dans hyperframes, ou sous LocalAppData/MotionStudio/engines/hyperframes; le seul guide du plugin ne suffit pas |
| Détourage d'image | rembg | Python isolé, import et modèle u2netp local vérifiés; sortie PNG alpha |
| Agrandissement d'image | Real-ESRGAN ncnn Vulkan | Exécutable Windows et x4plus; une inférence synthétique valide le pilote |

Le brief énumère 16 noms distincts; la liste du tweet elle-même n'est pas jointe. Conserver ces noms explicites sans inventer une correspondance à quinze dépôts. Motion Playbook ajoute une entrée de guide local. L'inventaire n'affirme pas que tous ces éléments soient installés sur un autre ordinateur.

Les API `toolbox.list`, `toolbox.doctor` et `tool-actions.processMedia` sont des modules locaux à raccorder par l'application principale. Elles ne constituent pas encore de nouveaux outils MCP. Les commandes disponibles du bridge restent celles qu'il annonce réellement.

Les choix explicites de provisionnement `remotion` et `hyperframes` installent respectivement Remotion/CLI 4.0.540 et HyperFrames 0.10.4 dans ces dossiers isolés. Leurs guides restent lisibles sans installation du moteur. `installComponent` et `installPath` indiquent comment combler une absence; ne pas lancer l'installation à la seule lecture de ce tableau. Les vendors Three r187, GSAP 3.15.1 et Lottie 5.13.0 sont détectés dans l'application, même quand les guides résident dans ses ressources externes.

Images fixes PNG/JPEG uniquement pour `processMedia`; sortie PNG dans un nouveau fichier. Pas de vidéo ni de conservation de piste audio par cette API. Pour une évolution vidéo, il faudrait extraction FFmpeg, horodatage cohérent, traitement annulable de chaque image, assemblage, remuxage audio et QA audio/vidéo; aucune de ces étapes n'est revendiquée ici.

Après un traitement autorisé, importer la sortie avec `studio_import_media`, attendre `studio_import_status`, relire projet et révision, puis insérer le média via le montage partagé. Ne jamais substituer le fichier original en place.
