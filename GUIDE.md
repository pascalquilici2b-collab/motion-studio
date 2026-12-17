# Motion Studio 0.12.2

## Projets

Lancez l’éditeur depuis le raccourci **Motion Studio**. Le connecteur des assistants fonctionne séparément, sans ouvrir de fenêtre.

Le studio sauvegarde automatiquement le montage en cours sur ce PC. **Enregistrer** (Ctrl+S) crée un fichier local `.motion` ou actualise le fichier choisi pendant cette session. **Enregistrer sous** (Ctrl+Maj+S) crée une autre copie. Un fichier modifié en dehors du studio est protégé contre l’écrasement par Ctrl+S.

**Nouveau** (Ctrl+N) démarre un projet avec un plan vierge. **Ouvrir** (Ctrl+O) accepte les fichiers `.motion`, `.motionpack` et les anciens projets JSON. Avant de créer ou d’ouvrir un projet, le studio conserve une copie dans le dossier `projets` de son profil, proposé dans Ouvrir. Le fichier local conserve les liens vers la bibliothèque de ce PC et la proposition de scénario sélectionnée. Pour transporter le montage et les sources sur un autre ordinateur, choisir **Partager**.

**Vider** permet de retirer les médias et documents du montage, le contexte, ou les deux. Les plans concernés gardent leur durée et leurs titres. Retirer les médias enlève aussi les pistes audio et les calques image. Les fichiers d’origine et la bibliothèque restent sur le disque. Le scénario précédent reste lié à la version de l’historique. Utiliser **Annuler** ou **Historique** pour la restaurer.

**Préparer** affiche l’étape en cours et le temps écoulé. La génération locale fonctionne dans un processus séparé. Si celui-ci s’arrête, **Régénérer** permet de relancer la demande. Le journal local `studio-events.log` conserve les étapes et les codes d’arrêt sans copier le contenu des projets.

## Mises à jour

Une nouvelle version est signalée dans l’application après sa publication sur GitHub. Ouvrir Mises à jour, choisir Télécharger, puis Enregistrer et redémarrer. Les projets sont sauvegardés avant le redémarrage ; terminer les imports, créations et rendus en cours. Fermer le panneau conserve la proposition.

La vérification s’effectue au démarrage puis toutes les quatre heures, sans compte GitHub. Une vérification manuelle est disponible dans Atelier > Mises à jour. Aucun téléchargement ni redémarrage automatique. En cas d’échec, réessayer depuis ce panneau ou utiliser l’installateur public.

Les versions 0.6 et précédentes doivent installer une première fois la version 0.7 pour disposer de cette fonction. Les outils externes et modèles gardent leur propre installation.

## Démarrer
Installer Motion-Studio-Setup.exe depuis la dernière version GitHub sur Windows x64. L’application inclut les moteurs de lecture, conversion, HEIC et export ; aucun FFmpeg système n’est requis. Ouvrir Motion Studio depuis le bureau.

## Importer et monter
Contexte et Montage disposent chacun de leur bouton Ajouter et acceptent des fichiers, dossiers et ZIP. Contexte conserve les documents, images, vidéos et sons qui guident la création ; ils ne deviennent pas des plans. Montage range les éléments utilisables dans Médias, Documents et Plans. Le glisser-déposer conserve la destination choisie au début de l’import. Les fichiers sans lecteur adapté sont ignorés sans alerte bloquante ; leur nombre reste visible dans Opérations. Les originaux des fichiers retenus sont copiés et conservés. Une annulation garde les éléments déjà importés.

Pendant l’analyse d’un dossier, la barre colorée défile et le compteur indique les éléments examinés. Une fois la liste établie, le studio affiche le pourcentage du lot et le fichier en cours. **Continuer en arrière-plan** ou fermer Opérations permet de poursuivre le montage tant que l’application reste ouverte. Le bouton d’import en haut de la fenêtre indique l’avancement. Cliquez dessus, sur **Ajouter** ou sur **Opérations** pour retrouver le suivi et **Arrêter l’import**. Les éléments déjà importés restent disponibles dans leur destination. Attendez la fin de l’arrêt avant de lancer un autre lot.

Le bouton + d’un média l’insère au montage. Les plans se déplacent par glisser-déposer ou avec Avant/Après. Scinder coupe à la tête de lecture. Entrée, Sortie et Vitesse règlent le segment utilisé sans modifier le fichier original. Images et plans de titre ont une durée libre. Le zoom de la timeline permet de travailler précisément. Les flèches parcourent les images et Espace lance/arrête la lecture lorsque le curseur n’est pas dans un champ.

## Image et motion design
Chaque clip peut recevoir un titre et une légende. Image règle cadrage, zoom, position, rotation, opacité, luminosité, contraste et saturation. Mouvement ajoute un déplacement ou zoom animé et un fondu au fond. Calque ajoute un texte, une forme ou une image de la bibliothèque avec sa position, sa durée et son animation. Les plans de titre conservent les trois styles Éditorial, Papier et Orbites.

## Son
Le son d’origine d’un clip peut être réglé ou coupé. Un média audio ajoute une piste indépendante à la tête de lecture. Position, Entrée, Sortie, Vitesse, Volume et fondus restent réglables. Le film dure aussi longtemps que la séquence de plans ; les pistes dépassant sa fin sont coupées à l’export.

## Connecter son assistant

Le bouton en haut de l’atelier ouvre Claude, ChatGPT et IA locale. Choisissez un assistant, puis Se connecter. Si son client manque, Installer et se connecter télécharge le composant officiel pour Windows x64, puis lance la connexion. La progression suit le téléchargement et la vérification. Aucun compte n’est inclus dans l’installateur.

La connexion Claude ou ChatGPT s’effectue dans votre navigateur, par le client officiel. Motion Studio affiche Connexion réussie seulement après sa confirmation. Ouvrir la connexion permet de revenir à la page ; Annuler arrête la tentative. Si Claude demande un code, un champ apparaît. Aucun mot de passe ni jeton de compte n’est enregistré dans les projets ou par Motion Studio. Les clients officiels conservent leurs propres connexions. Les modes clé API ou passerelle ne sont pas utilisés par ce menu.

IA locale propose Ollama et LM Studio déjà installés et démarrés sur ce PC. Actualiser détecte leurs modèles. Choisissez-en un, puis Appliquer. Le modèle doit prendre en charge les réponses JSON structurées. Seules les adresses locales sont acceptées. Le modèle reçoit du texte et des métadonnées, sans accès direct aux images ni aux fichiers.

Pour les gros dossiers, le studio répartit la place disponible entre les compétences cochées et les extraits de 20 documents au maximum. Il privilégie les documents lisibles dont le nom contient des mots de la demande, des ajustements ou de la reformulation validée. Les médias déjà utilisés dans le montage et dans le scénario sont prioritaires. Opérations indique combien de documents et de médias ont été retenus pour la demande locale. Tous les fichiers et les choix d’outils restent dans le projet.

Si le montage, le scénario ou le code du film est à lui seul trop long, l’application le signale et conserve le projet. Un changement d’assistant reste manuel.

Le choix d’assistant et du modèle local est mémorisé sur ce PC. Changer d’assistant conserve montage, scénario, références et cases d’outils. Une création ou une connexion en cours doit être terminée ou annulée avant ce changement. Les comptes et quotas sont ceux de chaque utilisateur ; Motion Studio ne fournit pas un abonnement. Le bouton ChatGPT utilise Codex pour réaliser les créations locales.

## Créer avec les assistants
Style ouvre huit directions visuelles : Éditorial, Papier découpé, Schéma technique, Typographie cinétique, Personnage, Pixel, Studio produit et Données. Automatique propose un style d’après les mots du brief ; un choix manuel reste prioritaire si la demande change. Consignes visuelles précise les contraintes. Appliquer la palette reste facultatif. Le choix, les notes et les couleurs suivent l’historique et le .motionpack.

Ces directions guident la prochaine création de l’assistant sélectionné. Elles n’appliquent pas un filtre aux clips existants ; les cartes sont des repères graphiques, pas le résultat de votre film. Références ouvre les huit dépôts étudiés chez leurs auteurs. Aucun prompt, film, logiciel ou compte externe n’est téléchargé par cette fenêtre.

Décrire le projet dans Demande : une première sélection est proposée. Après reformulation, les scènes, mouvements, sons et références du scénario affinent cette sélection selon les moteurs vérifiés sur le PC. Les compléments facultatifs apparaissent en ambre avec un libellé et une raison en infobulle. Cocher/décocher librement ; les exceptions manuelles restent prioritaires. Ajouter ouvre le catalogue complet, compétences personnelles comprises. Le recalcul rétablit les choix automatiques. Les informations sont dans les boutons i. Importer une compétence charge un dossier contenant SKILL.md et ses références ; elle est stockée hors de l’application et survit aux mises à jour. Ses scripts ne sont pas exécutés automatiquement.

Créer utilise l’assistant sélectionné : Claude Code avec Opus 5.5 explicite, ChatGPT via Codex avec le modèle par défaut du CLI, ou le modèle local choisi. Auto choisit le film libre pour une demande d’animation sans médias ; Montage et Film libre restent sélectionnables. Essai utilise un effort medium, Final un effort high. Il lit les compétences sélectionnées et les miniatures, puis renvoie un montage structuré contrôlé par l’app. Les comptes et quotas restent personnels. Une erreur, un quota atteint ou une modification concurrente conserve le projet en cours. Le panneau Opérations suit la création et permet l’annulation. Le film libre crée une source HTML, la rend et ajoute le résultat comme nouveau plan ; les plans existants restent présents.

Comptes IA > Configurer un dossier relie le même projet à Claude Code et Codex par le plugin Motion Studio. Chaque personne connecte son propre compte. Le site web ChatGPT n’accède pas directement au programme local ; utiliser Codex ou un client compatible avec les connecteurs MCP locaux. Les assistants peuvent analyser les images des clips, importer des rendus externes et modifier le montage partagé.

## Partager et retrouver
Les changements sont sauvegardés automatiquement et Historique conserve les versions précédentes. Partager crée un .motionpack avec le montage, les originaux et les fichiers de lecture. Ouvrir le charge sur un autre ordinateur sans dépendre des chemins d’origine. Les anciens fichiers .motion version 1 sont migrés. Les conflits sont refusés et le brouillon conservé avant rechargement.

## Exporter
Choisir le format (16:9, 9:16, carré), la résolution (720p, 1080p, 4K) et 24/25/30/50/60 images/s. Exporter crée une vidéo MP4 H.264 avec son AAC quand le montage contient du son. Le rendu utilise les mêmes mouvements et réglages que l’aperçu et attend le décodage de chaque image. L’opération peut être annulée.

## Formats
Vérifiés avec des fichiers réels : MP4 H.264/AAC, MOV HEVC avec rotation, WebM VP9/Opus, AVI MPEG-4/PCM, WAV, MP3, PNG, JPEG, WebP, TIFF, GIF animé et HEIC. Les images HEIC/HEIF passent par libheif. Les vidéos HDR reconnues sont converties en SDR pour le montage.

Le sélecteur accepte aussi M4V, MKV, MTS, M2TS, TS, MPEG/MPG, WMV, FLV, 3GP, MXF, OGV, BMP, AVIF, M4A, AAC, AIFF/AIF, FLAC, OGG, OPUS et WMA. La lecture dépend du codec contenu dans le fichier ; l’extension ne garantit pas à elle seule sa compatibilité. Dans un import de fichiers ou de dossiers, les éléments non exploitables sont ignorés. Une erreur de stockage peut interrompre le lot. Une photo HEIC est importée comme image fixe ; la vidéo d’une Live Photo peut être importée séparément.

Les proxies vidéo sont normalisés en H.264 SDR, jusqu’à 3840 pixels sur le grand côté. Les originaux restent inclus et intacts. Limites actuelles : 500 plans, 100 pistes audio, 500 calques, 4 heures de montage, 100 fichiers par import. Les calques vidéo imbriqués et l’édition universelle du code externe ne sont pas encore des fonctions de cette version.

## Configuration du PC
Atelier > Configuration détecte processeur, mémoire, espace libre, cartes graphiques et moteurs de calcul. Automatique adapte ComfyUI après un essai du moteur installé ; Processeur force son mode CPU au prochain lancement. Les limites et détails restent dans les infobulles. Les compétences proposées tiennent compte des programmes absents et respectent les cases manuelles. Aucun modèle génératif n’est téléchargé par le diagnostic. Les réglages de ce PC restent hors des projets partagés. Voir HARDWARE.md.

## Outils complémentaires
Atelier permet d’ouvrir ou d’installer Blender avec son connecteur, ComfyUI, Excalidraw et Open Design. Les installations préparent les composants manquants depuis leurs éditeurs, avec accès Internet et plusieurs Go libres. Les modèles ComfyUI restent à ajouter. Ces logiciels s’ouvrent séparément. Après une nouvelle installation, relancer Configurer le dossier pour ajouter les connecteurs disponibles.

Les données et médias se trouvent dans %APPDATA%/Motion Studio ; les exports des assistants dans exports. L’installateur est non signé. Tester le déploiement sur le poste d’un collègue avant diffusion générale ; les comptes ne sont jamais inclus.

Les compétences personnelles ajoutées après installation restent locales : les importer également sur le poste du collègue. Le partage .motionpack inclut le montage et les médias, pas les comptes ni ces compétences.

## Films libres et contrôles
Jeu du personnage et Rythme musical complètent les compétences proposées pour les briefs correspondants ; leurs cases restent modifiables. Les films libres disposent de beatPulse, envelope et cue dans MotionMath pour calculer impulsions, enveloppes fournies et progression de textes depuis le temps. Ces aides n’analysent pas la musique et ne transcrivent pas les paroles. Utiliser ses propres médias et des temps vérifiés.

Films conserve chaque source HTML et son timing.json. Rendre refait les images ; Ajouter insère le résultat à la fin du montage. Sources ouvre le dossier du film. Pour modifier un film ajouté, décrire la modification et choisir Film libre : l’assistant reçoit sa source précédente. La dernière source ajoutée et sa partition suivent le .motionpack ; les autres versions restent dans le dossier local productions.

Les réglages de Production fixent durée, BPM, boucle, ressort et largeur minimale du sujet. Three.js r187, GSAP 3.15.1 et Lottie 5.13 sont disponibles localement. Les scènes générées sont isolées : pas d’accès aux fichiers arbitraires ni au réseau. Elles accèdent aux seuls médias de leur projet. Le son synthétisé provient de la partition ; du WebAudio joué dans un HTML ne serait pas enregistré. Les pistes audio du montage restent réglables après ajout du film.

Le rendu vérifie qu’une même image est identique lorsqu’on la demande directement. Il contrôle ensuite le MP4 : nombre d’images, durée, mouvement, gels, raccord si boucle, planche d’images, volume et crête après encodage. La largeur du personnage est mesurée pour les éléments DOM marqués data-hero ou via la fonction measureAt fournie par le film ; les mesures instrumentées sont identifiées. Une mesure absente n’est jamais présentée comme réussie. Regarder la vidéo complète reste nécessaire pour juger cadrage, récit et son.

Exporter > MP4 crée le montage courant. Contrôler le dernier export analyse ce fichier. MP4 · son normalisé rend le montage courant puis mesure le fichier AAC final. GIF utilise également le montage courant ; un film trop long ou trop lourd est refusé avec les limites constatées, sans le couper.

Détourer et Agrandir ×4 sont accessibles sur les images de la bibliothèque, via le bouton de traitement. Les moteurs correspondants s’installent dans Atelier. La génération ComfyUI demande un modèle choisi séparément. Remotion et HyperFrames utilisent leurs outils externes ; les guides du catalogue ne signifient pas que chaque service est démarré.

L’installateur interactif propose « Installer les outils de l’atelier » : il vérifie les composants présents et télécharge les manquants. Une mise à jour silencieuse conserve les installations existantes. Dans Films, « Reprendre la source du projet » recrée une version locale à partir d’un projet partagé.

## Agrandir un clip
Le bouton de traitement d’une vidéo propose Agrandir ×2. Il crée un nouveau média, conserve le son et l’original, et suit la cadence du projet. La source de lecture doit mesurer au plus 1 920 pixels sur son grand côté ; la sortie atteint au plus 3 840 pixels. Le calcul image par image peut être long et peut produire du scintillement. La progression et l’annulation restent accessibles. Les limites détaillées figurent dans VIDEO-PROCESS.md.

## Préparer une vidéo

Décrivez la vidéo, choisissez votre assistant puis cliquez sur Préparer. Le panneau Scénario présente la reformulation complète, la direction visuelle, le son et chaque scène avec sa durée, son mouvement et ses textes. Vous pouvez les modifier avant de créer.

Régénérer produit une nouvelle proposition ; un champ permet de préciser les ajustements souhaités. Les propositions précédentes sont conservées localement. Un échec ou une annulation garde le dernier scénario et la vidéo actuelle. Créer la vidéo lance seulement le scénario affiché et enregistré. Si le projet change entre-temps, régénérez son scénario.

Les scénarios restent dans le profil Windows, séparés du montage et des médias originaux. Les assistants connectés peuvent aussi présenter leur scénario dans ce même panneau.

## Documents de référence

PDF, DOCX, PPTX, XLSX, ODT, TXT, Markdown, CSV, JSON, HTML et RTF disposent d’un lecteur de texte local. La section Contexte montre le texte effectivement extrait et permet de retirer une référence du projet sans supprimer son original de la bibliothèque. Les assistants reçoivent uniquement les références sélectionnées, avec des extraits bornés. Les PDF chiffrés ou scannés sans texte ne sont pas présentés comme lus ; cette version ne réalise pas d’OCR. Les macros, scripts et liens des documents ne sont pas exécutés.

Les documents sélectionnés et leurs originaux suivent le partage .motionpack. Le contenu d’un document sert de référence, pas d’instruction pour installer un programme ou changer de modèle. Les ZIP ordinaires importent des éléments dans le projet courant ; Ouvrir reste réservé aux projets Motion Studio.

## Contexte et éléments du montage

Les documents déjà sélectionnés dans les anciennes versions restent dans Contexte. Les médias déjà importés restent dans Montage. Le même fichier peut avoir les deux rôles, uniquement après un ajout explicite. Ajouter aux médias ou Ajouter aux documents du montage conserve la référence dans Contexte.

Dans Montage > Documents, une page PDF peut être ajoutée comme image avec sa mise en page. Pour les autres documents lisibles, un extrait de texte peut devenir un plan de titre éditable. Le choix de la page ou de l’extrait est explicite. Les pages sont rendues localement avec un grand côté limité à 2160 pixels ; les documents chiffrés ou pages illisibles sont signalés sans modifier le montage. Les PDF sans texte extrait peuvent néanmoins être insérés comme images.

Un dossier ajouté est parcouru et ses fichiers retenus sont copiés : les modifications ultérieures du dossier d’origine ne sont pas synchronisées. Les originaux et leurs rôles suivent le partage .motionpack. Le contenu de contexte guide le sujet et le scénario ; il ne donne pas une autorisation d’insérer ses fichiers dans les plans.
