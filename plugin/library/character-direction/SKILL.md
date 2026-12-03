---
name: character-direction
description: Diriger un personnage dans Motion Studio avec des actions lisibles, des poses cohérentes, des contacts crédibles et un rendu déterministe, en respectant le style choisi.
---

# Direction des personnages

Guide original en français pour Motion Studio. Il s'applique au personnage et au style du projet : personnage dessiné, silhouette, objet personnifié, image fournie ou sujet filmé. Il ne fournit pas de moteur ni de collection de personnages ou d'émotions. Aucun Clawd ni autre mascotte n'est imposé.

## Partir du projet et de ses médias

Lire le projet partagé et sa révision avec `studio_get_project`. Pour un nouveau brief, utiliser `studio_plan`, puis lire uniquement les compétences utiles et autorisées avec `studio_read_skill`. Conserver les choix manuels de compétences, le moteur demandé, le format et la cadence. Si ce guide a été retiré manuellement, ne pas le réactiver.

Identifier ce que le public doit comprendre du personnage : ce qu'il veut, ce qu'il regarde, ce qu'il fait et ce qui change après son action. S'appuyer sur les médias réellement inspectés. Préserver le visage, les proportions, les vêtements, les marques distinctives et les accessoires demandés ; ne pas remplacer un média fourni par une mascotte ou un dessin générique.

Une vidéo importée conserve le jeu de son sujet. Le cadrage, le montage et les calques disponibles peuvent le mettre en valeur ; ne pas promettre de modifier ses poses internes sans outil qui le permette. Conserver les originaux et leurs identifiants. Lire le schéma avant toute modification du montage, puis transmettre la révision effectivement lue ; résoudre un conflit par relecture et fusion des choix récents.

## Donner une cause et un résultat à l'action

Écrire chaque moment important en trois temps : **préparation, action, réaction**.

- La préparation indique l'intention : regard vers une cible, déplacement du poids, main qui s'approche, place laissée dans le cadre.
- L'action produit le changement : saisir, poser, pousser, éviter, montrer ou se déplacer. Choisir un geste principal que l'on peut décrire sans commentaire.
- La réaction montre la conséquence : stabilisation, surprise, effort, retour du regard ou observation du résultat. Elle ne se réduit pas à un effet décoratif.

Un exemple original : un personnage veut déplacer une boîte qui masque une étiquette.

| Moment | Ce qui doit être visible | Point à vérifier |
|---|---|---|
| Préparation | Regard vers l'étiquette puis la boîte ; pieds placés pour pousser. | Le spectateur comprend la cible avant le déplacement. |
| Action | Les mains touchent la boîte ; le corps accompagne sa translation. | Les mains restent sur leur prise et les pieds ont des phases d'appui définies. |
| Réaction | La boîte s'arrête ; le personnage relâche les mains et regarde l'étiquette découverte. | Le résultat reste assez longtemps à l'écran pour être lu. |

Définir les débuts, contacts, changements d'appui et fins en images à la cadence du projet. Les durées dépendent du geste et du texte à lire ; aucun pourcentage fixe de préparation ni rebond systématique n'est requis. Une pause intentionnelle peut servir le jeu.

## Construire les poses avant les détails

Choisir quelques poses clés : intention, contact, effort maximal, relâchement et résultat lorsque ces étapes existent. Pour chacune, préciser orientation du torse, inclinaison de la tête, direction du regard, appuis et position de l'objet manipulé.

Tester d'abord les poses avec peu de détails. La silhouette doit permettre de distinguer bras, jambes, accessoire et direction de l'action. Éviter qu'une main importante disparaisse derrière le corps ou qu'un objet se confonde avec le fond. Un cadrage rapproché peut rendre un petit geste plus clair qu'une agitation du corps entier.

Garder une continuité de taille, de proportions et de points d'articulation entre les plans. Une déformation volontaire doit suivre le style choisi : amplitude discrète pour un produit, articulation découpée pour du papier, poses nettes sur grille pour du pixel, souplesse éventuelle pour du cartoon. Ne pas ajouter des textures, tremblements, grimaces ou effets de dessin qui contredisent la direction retenue.

## Rendre les contacts cohérents

Définir les instants de prise et de lâcher ainsi que les points de contact dans un repère commun. Tant qu'un objet est tenu, calculer sa position depuis la prise et la pose à l'instant demandé. Au lâcher, définir sa trajectoire et sa pose de départ explicitement.

Pour un pied en appui, fixer sa position sur le sol pendant la phase où il porte le poids. Le corps peut se déplacer autour de cet appui ; un pied ne doit pas glisser parce que le personnage entier reçoit la même translation. Adapter cette règle aux mouvements volontairement glissés du brief.

Vérifier les images juste avant, pendant et après chaque contact : pénétration d'un membre dans un objet, prise manquée, objet qui flotte, ombre décalée, changement d'échelle ou saut d'ancrage. Un bruit d'impact se cale sur le contact réellement visible ; il n'existe pas de retard audio universel.

## Organiser le regard du spectateur

Faire ressortir le geste important par le cadrage, les espaces libres et le contraste. Réserver une zone de lecture aux textes et aux données ; ne pas les masquer avec le personnage, les accessoires ou des sous-titres.

Examiner le plan à sa taille de diffusion, notamment sur petit écran. Le visage n'a pas besoin d'occuper une fraction universelle du cadre : sa taille doit permettre de comprendre le rôle qu'il joue dans ce plan. Lorsque le visage n'est pas visible, le regard peut être remplacé par l'orientation de la tête, du torse ou de l'objet.

Limiter les mouvements secondaires qui concurrencent l'action principale. Garder les respirations, décalages et oscillations utiles au style ; un maintien peut rester immobile si l'intention est claire. Une mesure de largeur du sujet ne prouve ni la lisibilité de son expression ni la qualité du jeu.

## Garantir le retour au même instant

Dans un film HTML, respecter le contrat `renderAt(t)` du studio. Toutes les poses, trajectoires, contacts, déformations, ombres et états visibles doivent être calculés à partir du temps absolu et des données du projet. Dans un autre moteur, respecter son contrat équivalent de rendu par image.

Ne pas accumuler un déplacement à chaque appel, déclencher une pose seulement au passage d'un événement, ni utiliser une minuterie ou une lecture automatique pour faire avancer le personnage. Le hasard éventuel est fixé et reproductible ; une simulation est précalculée ou évaluée indépendamment de l'ordre des images. Au seek, rétablir aussi les propriétés devenues invisibles et les objets relâchés, pas seulement la pose principale.

Après chargement des médias et polices, choisir deux instants A et B, notamment autour d'un contact. Comparer A obtenu directement, A après B, puis A après une progression depuis le début. La pose, l'objet, les ombres et les pixels doivent rester cohérents dans le même environnement de rendu. Consigner ce qui a réellement été comparé.

Si une boucle est demandée, regarder plusieurs passages du raccord : appuis, direction du regard, accessoires, mouvement et audio. Une pose de départ retrouvée ne suffit pas si la vitesse change brutalement au raccord. Respecter le nombre d'images prévu sans ajouter une image finale dupliquée.

## Relire le jeu et les mesures séparément

Préparer une planche des poses clés et des images voisines des contacts, puis regarder le passage à vitesse normale. Pour un film court, regarder et écouter l'export complet. Contrôler particulièrement les recadrages, les transitions et le temps laissé pour comprendre la réaction.

Dans le compte rendu, séparer :

- les observations visuelles : intention comprise, silhouette, continuité, contacts, lecture et conséquence de l'action ;
- les contrôles réellement mesurés : seek, mouvement, durée, cadrage instrumenté si disponible, synchronisation ou raccord ;
- les défauts restants, les mesures absentes et les contrôles non applicables.

Déclarer les maintiens voulus avec `expectedStill` lorsque le contrôle qualité les accepte, en précisant leurs intervalles et leur intention. Ne pas utiliser cette déclaration pour masquer un mouvement manquant ou un gel inattendu. Un contrôle absent ou non applicable n'est pas réussi.

Conserver le plan des actions, les sources et les résultats de revue avec le film. Corriger le passage concerné, refaire ses contrôles puis vérifier la continuité avec les plans voisins.
