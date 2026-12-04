# Projet Motion Studio v2

Le projet partagé est JSON. Lire la révision avant toute mutation ; l’envoyer comme expected revision. Les tâches longues utilisent un instantané et ne remplacent pas les modifications concurrentes.

## Temps et médias
Les durées et positions sont en secondes. Les plans sont alignés sur les images du projet. La sortie source est dérivée : in + duration × speed. Ne pas stocker un second champ out. Les scènes se suivent dans l’ordre du tableau ; leurs positions sont la somme des durées précédentes. Les pistes et calques possèdent start. La durée finale est celle des plans.

Chaque média est identifié par le SHA-256 de son original. Le registre contient le type, la durée, les dimensions normalisées et les chemins internes. Un projet ne stocke que les identifiants dans media et les références sourceId. Les originaux sont copiés ; le montage est non destructif. Les proxies vidéo vont jusqu’à 3840 pixels sur le grand côté. Les formats protégés ou non décodables échouent explicitement.

## Champs
- version:2, revision entier, name, format 16:9 / 9:16 / 1:1, resolution 720 / 1080 / 2160, fps 24 / 25 / 30 / 50 / 60, accent/background hex.
- brief, modules, moduleOverrides : choix automatiques et exceptions manuelles. Ne pas réactiver une compétence retirée manuellement.
- creativeDirection : {styleId, notes}. styleId vaut auto, editorial, paper, blueprint, kinetic, cartoon, pixel, product ou data ; notes est une chaîne de 0 à 3000 caractères. Absent sur les anciens projets : auto et notes vides. Un choix manuel reste prioritaire sur les suggestions du brief. Le guide résolu est disponible via studio_creative_direction et inclus dans le contrat des films et le contexte des deux assistants. Il ne modifie pas les médias ni les compétences.
- scenes : id, kind title/media, sourceId si média, style editorial/paper/orbit/media, title/subtitle, duration, in, speed.
- transform : fit cover/contain, x/y en pourcentage, scale, rotation degrés, opacity, brightness, contrast, saturation.
- text : position bottom-left/bottom-center/center/top-left, size fraction du petit côté, color, animation none/fade/rise/type, box.
- motion : none/zoom-in/zoom-out/pan-left/pan-right ; transition cut/fade (fondu au fond).
- son du plan : volume 0–4, muted, fadeIn/fadeOut.
- audio : id, sourceId, start, in, duration, speed, volume, muted, fadeIn/fadeOut.
- layers : id, type text/image/shape, start, duration, x/y en pourcentage, size fraction, opacity, animation none/fade/rise/pop/type. Textes : text/color/box ; images : sourceId ; formes : shape rectangle/circle, color.

## Organisation
core.cjs valide et migre. media.cjs convertit et enregistre. composition.js dessine une image de façon déterministe, media-player.js gère les décodeurs. audio-render.cjs applique le même temps au mix final. archive.cjs gère les projets transportables. catalog.cjs ajoute les compétences locales sans exécuter leurs scripts. assistant.cjs utilise Claude Code avec Opus 5.5, lecture seule et sortie structurée. main.cjs expose les actions validées via IPC/MCP.

Pour ajouter un moteur visuel : créer un module de composition avec une fonction du temps, l’intégrer à composition.js et à la validation core.cjs, puis tester la correspondance aperçu/export. Les rendus d’outils externes (Blender, Remotion, HyperFrames) peuvent être importés comme clips via le pont. Les compétences ajoutées par l’utilisateur résident hors du paquet logiciel et survivent aux mises à jour.

## Production 0.4
production : seconds 0.5–180, bpm 20–400, loop booléen, damping 0.05–3, omega 1–100 rad/s, soundOffsetFrames entier −30–30 (0 par défaut), heroMinWidth 0–1920 pixels à 1080p. timing.json est dérivé du projet ; les événements sont exprimés en images.
productionDocument transporte le HTML, les réglages et la partition du dernier film ajouté ; il n’est pas exécuté lors de l’ouverture du projet. productionSource identifie une source locale et peut être absent sur un autre ordinateur. Le rendu HTML utilise ses propres dimensions, ressources locales et renderAt(t) déterministe. Une nouvelle source crée une version distincte.

## Scénarios avant création (0.8)

Les scénarios sont conservés à part dans `storyboards.json` du profil utilisateur. Ils ne remplacent ni `project.brief`, ni les plans, ni les médias. `studio_propose_storyboard` attend la révision actuelle, `content` et `options` (provider, mode, effort, settings). `studio_storyboard` relit la dernière proposition ; `studio_edit_storyboard` attend id, version, revision et content. Une proposition doit correspondre au projet courant et à sa révision avant création.

`content` contient `reformulation`, `direction`, `audio` et `scenes`. Chaque scène contient `title`, `description`, `motion`, `duration` en secondes, `screenText`, `audio`, `sourceIds`. Les textes sont des chaînes ; une chaîne vide indique aucun texte ou son. `sourceIds` ne peut référencer que des médias du projet. Une proposition contient 1 à 40 scènes, de 0,1 à 180 secondes chacune, avec un total de 0,5 à 180 secondes. Les durées sont alignées sur la cadence du projet.

La validation ne déclenche aucun rendu. Depuis le panneau Scénario, Créer la vidéo relit la version enregistrée et utilise la somme des durées approuvées. Régénérer conserve les anciennes propositions et prend en compte les ajustements saisis. Une annulation ou une erreur conserve le montage et le dernier scénario. Les 20 dernières propositions sont conservées localement.

## Références et choix d’outils (0.9)

`documents` est une liste distincte de 0 à 1000 identifiants SHA-256 d’originaux de référence. Un ancien projet sans ce champ équivaut à une liste vide. Les documents ne sont ni des plans ni des médias de rendu ; leurs extraits bornés sont transmis aux assistants. `studio_documents`, `studio_document` et `studio_document_context` permettent de les lire. L’import unifié renvoie `completed` pour les médias et `documents` pour les références, ainsi que `skipped` pour les éléments ignorés.

Un .motionpack contenant des références utilise un manifeste version 2 ; la lecture des manifestes version 1 reste prise en charge. Originaux et extraits sont contrôlés avant publication dans la bibliothèque locale.

`studio_plan` retourne required, optional, reasons, source et toolSuggestions à partir du scénario courant, du brief et du diagnostic matériel. La méthode est un classement déterministe du catalogue, pas une mesure de confiance d’un modèle. Le matériel reste hors du projet partagé. Les exceptions moduleOverrides continuent à primer. Un changement de compétences ne périme plus un scénario ; toute modification de contenu, médias ou références garde la protection contre un scénario devenu obsolète. La révision actuelle reste obligatoire pour enregistrer ou créer.

## Comptes et modèles (0.10)

Les préférences du poste sont conservées dans assistant-settings.json, hors du projet : version 1, selected (claude/codex/local), local (engine ollama/lmstudio, url de boucle locale, model). Aucun identifiant de connexion n’y figure. assistant-accounts.cjs délègue la connexion aux CLI officiels ; connections.cjs contrôle le choix, le statut et les opérations concurrentes. Ces actions sont réservées à l’interface locale, pas au pont des assistants.

L’option provider des scénarios accepte local. Un assistant-run explicite peut choisir un autre fournisseur que celui du scénario enregistré tout en conservant exactement le contenu approuvé. Sans provider explicite, un scénario conserve son fournisseur enregistré. Le modèle local est figé au démarrage de la création. Tous les fournisseurs passent par la même validation du montage, des scénarios et des films libres. Le client local ne lance aucun outil et ne lit aucun chemin fourni par le modèle.

## Contexte et montage (0.11)

Deux listes facultatives supplémentaires (0 à 1000 SHA-256, [] par défaut) séparent les rôles : contextMedia pour les médias de contexte, compositionDocuments pour les documents visuels du montage. documents reste la sélection des références de contexte ; media reste la sélection des sources utilisables dans les plans, pistes et calques. Un même identifiant peut appartenir explicitement aux deux rôles. validateMedia interdit d’utiliser un média uniquement de contexte comme source de rendu.

Les imports explicites portent destination=context ou composition. Le résultat conserve completed (médias) et documents (documents textuels) : l’interface les joint aux listes correspondant à la destination capturée. Les anciens appels sans destination gardent le comportement antérieur. Les .motionpack incluent les unions dédupliquées des deux rôles sans les fusionner dans le projet. Un changement de contexte périme le scénario ; les listes nouvelles vides restent compatibles avec les anciennes empreintes.

L’action locale document-page exige un document de compositionDocuments et expectedRevision. Une page PDF rendue puis importée devient un média et un plan ; le projet est revérifié avant l’ajout. Une annulation ou modification concurrente ne remplace jamais le montage. Cette conversion est réservée à l’interface, pas au pont des assistants.
