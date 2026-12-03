# Références Motion Studio 0.5

Vérification des sources : 3 décembre 2026. Cette note couvre les huit dépôts du [tweet de Theo Özgür Atillay](https://x.com/theozguratillay/status/2128038962790854780), récupéré via son miroir public FxTwitter. Les constats ci-dessous reposent sur les dépôts officiels aux commits indiqués. Une licence de dépôt ne vaut pas autorisation générale pour les œuvres de tiers qu'il référence.

## Corpus et traitement retenu

Les liens de commit figent les versions examinées. « Référence externe » signifie un lien consultable : aucun téléchargement, installation, moteur ou contenu de ce dépôt n'est ajouté au produit par cette note.

| Dépôt et commit | Nature | Licence constatée et traitement Motion Studio |
|---|---|---|
| [lemomo-ai/lemo-opuscar · 439b98af08b0](https://github.com/lemomo-ai/lemo-opuscar/commit/439b98af08b04400f8fd8a8dd19cd773c0c96532) | Bibliothèque de directions de films, guides, code et démonstrations. | [Licence par catégorie de fichiers](https://github.com/lemomo-ai/lemo-opuscar/blob/439b98af08b04400f8fd8a8dd19cd773c0c96532/LICENSE) : code propre MIT ; documents et prompts concernés CC BY-NC 4.0, avec permission supplémentaire limitée à la production de films ; contributions propres aux films de démonstration CC BY 4.0, avec exclusions. **Lien externe uniquement**, sans guides, prompts, films ni outils Lemo embarqués. |
| [yihui-dev/awesome-opus5-5-videos · 92aee2f586ac](https://github.com/yihui-dev/awesome-opus5-5-videos/commit/92aee2f586ac0715cb3cbcb6384834f98a33383d) | Archive de 703 entrées, prompts publiés ou textes de posts, sources et liens de démonstration. | [Licence racine MIT](https://github.com/yihui-dev/awesome-opus5-5-videos/blob/92aee2f586ac0715cb3cbcb6384834f98a33383d/LICENSE), mais les [crédits](https://github.com/yihui-dev/awesome-opus5-5-videos/blob/92aee2f586ac0715cb3cbcb6384834f98a33383d/README.md#credits) réservent les vidéos et prompts à leurs créateurs. Lien externe ; aucune copie du corpus ou des aperçus tiers. |
| [athemeroy/awesome-claude-5-5-videos · cf970396622e](https://github.com/athemeroy/awesome-claude-5-5-videos/commit/cf970396622ebe3e0338f5db5678c0614fc99a76) | Catalogue sourcé, analyses de workflows et documentation de production. | [CC BY 4.0](https://github.com/athemeroy/awesome-claude-5-5-videos/blob/cf970396622ebe3e0338f5db5678c0614fc99a76/LICENSE) pour ses contributions originales ; [THIRD_PARTY.md](https://github.com/athemeroy/awesome-claude-5-5-videos/blob/cf970396622ebe3e0338f5db5678c0614fc99a76/THIRD_PARTY.md) exclut notamment les prompts des créateurs, posts, captures, films, musiques et marques. Liens documentaires externes, sans import du corpus. |
| [joeseesun/opus-video-prompts · 7977c807781d](https://github.com/joeseesun/opus-video-prompts/commit/7977c807781d4ba7c235247b8899a72575a30d00) | Collection de 18 prompts et 54 cas ; neuf familles de techniques annoncées. | Aucun fichier de licence dans l'arbre examiné. Le [README](https://github.com/joeseesun/opus-video-prompts/blob/7977c807781d4ba7c235247b8899a72575a30d00/README.md) attribue les droits des prompts et œuvres aux auteurs. Lien externe uniquement ; visibilité publique et invitation à essayer un prompt ne suffisent pas à établir un droit de redistribution dans le produit. |
| [Vincentwei1021/mg-styles-15 · 96dbd78980df](https://github.com/Vincentwei1021/mg-styles-15/commit/96dbd78980df351f416f2940513c3cb32dfff504) | Quinze styles, prompts, sources de démonstration, grille de revue et modèle de brief. | [MIT](https://github.com/Vincentwei1021/mg-styles-15/blob/96dbd78980df351f416f2940513c3cb32dfff504/LICENSE), explicitement applicable aux créations propres, dont les prompts et documents ; les [éléments tiers](https://github.com/Vincentwei1021/mg-styles-15/blob/96dbd78980df351f416f2940513c3cb32dfff504/README.md#license) conservent leurs licences. Intégration textuelle déjà présente, détaillée ci-dessous ; aucune nouvelle copie. |
| [JohnHeibel/PDoomVideo · fa546a38092e](https://github.com/JohnHeibel/PDoomVideo/commit/fa546a38092e75f2b079e6a86d6abc54dd525d17) | Sources d'un clip précis, chapitres p5.js/p5.brush et rendu hors ligne. | Aucun fichier LICENSE dans l'arbre examiné ; [package.json](https://github.com/JohnHeibel/PDoomVideo/blob/fa546a38092e75f2b079e6a86d6abc54dd525d17/package.json) indique ISC sans texte de licence ni clarification de portée. Les [crédits](https://github.com/JohnHeibel/PDoomVideo/blob/fa546a38092e75f2b079e6a86d6abc54dd525d17/README.md#credits) identifient des sources tierces pour la chanson et les paroles. Sources externes à consulter ; code, guide, personnage et musique non repris. |
| [JohnHeibel/ClaudeAnimationBase · 0ac8bf2b3194](https://github.com/JohnHeibel/ClaudeAnimationBase/commit/0ac8bf2b31942376cb6b8c4074715595d512acd2) | Base d'animation de personnage en p5.js/p5.brush, dérivée du projet précédent. | [MIT, John Heibel](https://github.com/JohnHeibel/ClaudeAnimationBase/blob/0ac8bf2b31942376cb6b8c4074715595d512acd2/LICENSE). Référence externe ; aucun code, dessin, guide ou catalogue d'expressions importé. La présence de Clawd dans cette base ne fait pas de lui le personnage par défaut du studio et n'établit pas de droits sur les marques tierces. |
| [mexicat/pdoom-video · fa164b74fd0b](https://github.com/mexicat/pdoom-video/commit/fa164b74fd0b26a99375715b619c55b4a0fb3d05) | Sources d'un autre clip P(doom), rendu Three.js et typographie synchronisée aux paroles. | [MIT pour le code](https://github.com/mexicat/pdoom-video/blob/fa164b74fd0b26a99375715b619c55b4a0fb3d05/LICENSE). Le [README](https://github.com/mexicat/pdoom-video/blob/fa164b74fd0b26a99375715b619c55b4a0fb3d05/README.md#license) exclut chanson et paroles ; les polices gardent leurs propres licences. Source externe uniquement, sans reprise de code ou de bande-son. |

## Limite particulière de Lemo

La permission supplémentaire permet aux participants d'un film, client compris, d'utiliser et d'adapter les documents pour ce film, même commercial, et de les joindre à ses fichiers de projet. Elle n'autorise pas leur diffusion générale dans Motion Studio. Incorporer tout ou partie de ces documents, même adaptés, dans un produit exploité commercialement nécessite une licence commerciale distincte selon le texte amont.

Les contributions propres aux démonstrations sont annoncées sous CC BY 4.0 ; les matériaux tiers restent soumis à leurs conditions. La licence exclut notamment six pistes de narration, Clawd et les interfaces, noms, logos ou autres œuvres de tiers concernés. La décision pour 0.5 reste le lien externe, sans incorporation des démonstrations. Les versions antérieures conservent leurs licences de publication ; cette note documente le commit examiné et ne suppose aucun droit sur une autre version.

## mg-styles déjà intégré

Le dossier [mg-styles-15](../plugin/library/mg-styles-15/SKILL.md) contient les quinze prompts, la grille `rubric.md`, le modèle `template.md` et la notice `LICENSE`, plus le guide de raccordement original du studio.

Comparaison avec `96dbd78980df351f416f2940513c3cb32dfff504` : **18 fichiers amont sur 18 identiques**, après normalisation des fins de ligne CRLF en LF et comparaison des empreintes Git de contenu. Ce contrôle porte sur les quinze prompts et les trois documents annexes ; le `SKILL.md` local n'est pas présenté comme un fichier amont.

La notice MIT est conservée. Les films, la bibliothèque audio, les samples, les textures et les polices amont ne sont pas inclus dans cette intégration. Le [catalogue](../plugin/catalog.json) référence `mg-styles` comme guide ; il ne promet pas quinze moteurs installés. Aucun doublon des prompts n'est nécessaire pour 0.5.

## Contributions originales de Motion Studio 0.5

Les huit directions ci-dessous et les aides à la composition musicale sont des contributions originales de Motion Studio. Ces nouveaux ajouts ne copient aucun code tiers des huit dépôts. Les descriptions de cette note et le guide [character-direction](../plugin/library/character-direction/SKILL.md) sont rédigés pour Motion Studio ; ils ne sont ni une traduction ni une adaptation d'un guide Lemo ou AnimationBase.

| Direction | Intention visuelle propre au studio |
|---|---|
| `editorial` | Organiser le propos par une hiérarchie nette, des cadres stables et des apparitions qui laissent lire chaque information. |
| `paper` | Construire des volumes simples par superposition de formes découpées ; garder des ombres et des contacts cohérents entre les couches. |
| `blueprint` | Expliquer la structure d'un objet par des contours, repères et annotations ; distinguer les cotes établies des indications illustratives. |
| `kinetic` | Donner le rythme par les mots et les formes ; ménager les temps de lecture avant chaque changement de sens ou de cadrage. |
| `cartoon` | Faire comprendre une intention par les poses, les appuis et les réactions du personnage choisi, avec une déformation adaptée à son dessin. |
| `pixel` | Composer sur une grille cohérente, limiter la palette et rendre les poses lisibles sans faire varier arbitrairement la taille des pixels. |
| `product` | Mettre en évidence la forme et l'usage du produit fourni ; préserver ses proportions, ses détails distinctifs et les textes exacts. |
| `data` | Guider la lecture de valeurs, comparaisons et évolutions ; conserver unités, échelles et sources, sans inventer des mesures. |

Ces directions complètent le brief ; elles ne remplacent ni les choix manuels ni les médias de la personne. Elles n'annoncent pas la reproduction des films de référence. Les aides musicales originales ne confèrent aucun droit sur une chanson ou des samples externes ; les pistes fournies par la personne conservent leur provenance et leurs conditions d'usage.

## Références documentaires complémentaires

Trois liens du catalogue athemeroy sont utiles pour préparer et relire une production, sans copier leurs textes ou leurs images :

- [Brief de production](https://github.com/athemeroy/awesome-claude-5-5-videos/blob/cf970396622ebe3e0338f5db5678c0614fc99a76/docs/production-brief.md) : entrées, droits, critères de livraison et résultats constatés.
- [Analyse des workflows](https://github.com/athemeroy/awesome-claude-5-5-videos/blob/cf970396622ebe3e0338f5db5678c0614fc99a76/docs/workflow-analysis.md) : rôles des outils, révisions et travail réellement effectué.
- [Exemples et limites des preuves](https://github.com/athemeroy/awesome-claude-5-5-videos/blob/cf970396622ebe3e0338f5db5678c0614fc99a76/docs/evidence-examples.md) : distinguer déclaration du créateur, source inspectable et observation d'un aperçu.

Aucun benchmark de modèle, coût universel, qualité garantie ou installation implicite n'est déduit de ces références.
