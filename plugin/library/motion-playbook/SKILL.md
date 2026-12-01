---
name: motion-playbook
description: Préparer, construire et vérifier un motion design déterministe dans le projet partagé Motion Studio, avec Claude Code ou Codex. Plans chiffrés, horloge en images, révisions et finition.
---

# Motion Playbook · Motion Studio 0.4

Guide local original, commun aux deux assistants. Il ne prouve l'installation d'aucun moteur et n'active aucun service. Le moteur demandé par la personne prime sur les préférences d'un guide externe. Aucun appel de modèle, compte, télémétrie, commande de téléchargement ou service externe n'est nécessaire pour lire et appliquer ce guide.

## 1. Lire le projet commun avant de construire

Appeler `studio_get_project`, conserver le projet et sa révision, puis `studio_plan` pour un nouveau brief. Lire avec `studio_read_skill` uniquement les compétences utiles et autorisées. Conserver `modules`, `moduleOverrides`, les identifiants et les choix manuels. Un guide de style ne remplace ni le contrat du projet ni le brief.

Lire `studio_project_schema` avant une modification du montage. La version 2 stocke les temps en secondes; travailler en images entières dans le plan de production et convertir seulement à la frontière de cette API. Ne pas ajouter de champs au schéma sans prise en charge par Studio.

`toolbox.list(resources)` sépare guides et moteurs. `toolbox.doctor()` vérifie des exécutables et des services locaux existants. Un dossier, un SKILL.md, un script `npx` ou un HTTP 200 arbitraire ne prouvent pas qu'un moteur soit utilisable. Ne pas lancer un service ou installer un paquet simplement pour rendre l'inventaire vert. Voir [raccordement des outils](references/tools.md).

## 2. Écrire un plan chiffré avant les scènes

Relever objectif, public, texte exact, format, durée, fps, éléments fournis, droits, sorties et moteur. Examiner les médias réellement importés avec `studio_media_info` et, pour une vidéo, `studio_media_frames`; ne pas inventer leur contenu. Préparer un tableau de plans avant la construction, sans demander un accord supplémentaire quand la demande autorise déjà l'exécution.

Exemple de plan à 30 fps, 1920 × 1080, 180 images (6 s), intervalles semi-ouverts :

| Plan | Début inclus | Fin exclue | Action et critère visible |
|---|---:|---:|---|
| Ouverture | 0 | 30 | Titre de 72 px, marge 96 px; entrée de y=48 px à y=0 en 18 images, maintien 12 images |
| Démonstration | 30 | 138 | Objet à x=960, y=540; cadrage final défini; temps de lecture mesuré sur le texte réel |
| Signature | 138 | 180 | Logo contenu dans 320 × 180 px; fondu de 10 images; maintien final 32 images |

Ces valeurs constituent un exemple, pas un style universel. Écrire les unités, couleurs, courbes, distances, points d'ancrage et durées retenus pour ce projet. Éviter « un peu plus dynamique » sans préciser ce qui change. Les pistes audio ont leur propre début; la longueur du film reste celle des plans selon le schéma Studio.

## 3. Une horloge maître en images

Utiliser `frame` entier dans `[0, N)`, `N` entier et un seul `fps`. Le temps d'une image est `frame / fps`. Définir les débuts, durées et transitions une fois, en images. Pour convertir une annotation en secondes, documenter son arrondi : `Math.round(seconds * fps)`; contrôler les frontières après conversion. Ne pas cumuler des durées arrondies indépendamment jusqu'à créer un trou.

Le contrat de calcul est `renderAt(frame, spec, assets) -> état visuel`. C'est une fonction pure : mêmes entrées, même état, quel que soit l'ordre d'évaluation. Calculer toutes les propriétés depuis les données et le temps absolu; le rendu DOM/Canvas/Three est une étape séparée qui applique cet état. Pas d'horloge murale, de `Date.now()`, de hasard non fixé, de compteur cumulatif, de minuterie, d'autoplay ni de simulation qui dépend de l'image précédente. Précalculer les simulations et fixer leur graine. Charger polices et médias avant la capture.

```js
function renderAt(frame, spec) {
  const u = Math.max(0, Math.min(1, (frame - spec.enterFrame) / spec.enterDuration));
  const eased = 1 - (1 - u) ** 3;
  return {x: spec.x, y: spec.y + spec.offsetY * (1 - eased), opacity: eased};
}
```

Vérifier notamment l'ordre `0, 90, 12, 90` : les deux états à 90 doivent être identiques. Remotion reçoit `useCurrentFrame()`; GSAP utilise une timeline en pause et un seek absolu; Lottie utilise un saut à l'image en pause; Three calcule caméra, objets et uniforms depuis cette horloge. Les adaptateurs peuvent muter la scène de rendu, mais ne doivent pas accumuler d'état temporel. Un seek ne rend pas automatiquement déterministes les callbacks, simulations ou médias : les vérifier. Un rendu Blender ou HyperFrames externe revient comme média importé dans le même Studio.

## 4. Ressorts : mesurer, ne pas promettre un nombre de rebonds

Pour un modèle masse-ressort linéaire : `ωn = sqrt(k/m)` et `ζ = c/(2*sqrt(k*m))`, avec `m > 0`, `k > 0`, `c >= 0`. Avec `m=1` et `k=100`, `c=10` donne `ζ=0,5`; `c=20` donne `ζ=1`. Sous-amorti (`0 < ζ < 1`), critique (`ζ=1`) et sur-amorti (`ζ>1`) décrivent une réponse, pas un nombre fixe de rebonds visibles. Durée, vitesse initiale, amplitude, échantillonnage, seuil perceptif et éventuel clamp changent ce qui apparaît.

Consigner les paramètres réellement utilisés, le dépassement mesuré et le temps de stabilisation. Exemple de critère de projet : résidu inférieur à 1 px et vitesse inférieure à 0,25 px/image pendant les 8 dernières images. Ajuster ce seuil à la taille et à la lisibilité. Une API de ressort peut normaliser sa durée ou utiliser une convention différente : vérifier son résultat échantillonné plutôt que déduire une garantie des seuls paramètres. Utiliser une courbe ou des keyframes explicites lorsqu'un nombre exact d'impacts est requis.

## 5. Son et raccord de boucle

Placer les événements audibles à partir des gestes visibles et de la forme d'onde. Aucun retard universel d'une image ne s'applique au son. À 30 fps, une image vaut 33,33 ms; un décalage intentionnel doit être motivé et contrôlé à l'écoute. Vérifier la synchro après export et encodage, les niveaux, le clipping et les fondus. Ne pas ajouter automatiquement voix, musique ou sous-titres que le brief n'autorise pas.

Pour une boucle de N images, ne rendre que `0..N-1`. Évaluer aussi l'état théorique à `N` pour vérifier sa correspondance avec `0`; ajouter cette image à l'export dupliquerait le raccord. Contrôler position, opacité, lumière, vitesse et accélération au passage de `N-1` à `0`, pas seulement l'égalité de deux images. Examiner les dernières et premières images dans une lecture répétée. Mesurer l'écart de pixels en tenant compte du mouvement normal entre deux images. Vérifier aussi la continuité audio et l'absence de clic : une boucle visuelle propre ne garantit pas une boucle sonore propre.

## 6. QA mesurée et finition

Conserver avec la livraison un relevé de mesures, pas une appréciation générale :

- Dimensions, fps, nombre exact d'images, durée `N/fps`, décalage audio/vidéo observé et résultat d'un décodage complet.
- Images avant/après chaque frontière, extrêmes de mouvement, maintien final et raccord de boucle; contrôle des débordements de texte, marges, contraste et recadrage.
- Deux évaluations d'une image dans un ordre différent; comparer les états, puis les pixels dans un environnement de rendu identique. Noter les écarts éventuels de GPU, police ou codec.
- Valeurs observées des ressorts, niveau audio maximal et synchronisation des événements clés, avec les tolérances choisies avant le rendu.
- Liste des défauts corrigés et des limites restantes. Une miniature démontre le fonctionnement d'un outil; elle ne valide pas sa qualité sur tous les médias.

Relire, corriger la hiérarchie et l'espacement, revoir les courbes et les maintiens, supprimer les effets qui nuisent au message, puis rendre et contrôler de nouveau les passages affectés. Pour un film court, regarder la version finale entière avec son. Conserver les sources externes et importer le rendu dans Studio; ne pas prétendre qu'il est transformé automatiquement en calques éditables.

## 7. Révisions et deux assistants

Claude Code et Codex suivent le même plan, les mêmes fichiers et les mêmes mesures. Ne pas changer leur compte, modèle ou configuration globale. L'effort peut être choisi explicitement dans le client compatible : `medium` pour une itération bornée, `high` pour une composition ou une revue plus complexe. Ce sont des choix de travail configurables, sans promesse de score, de vitesse ou de qualité supérieure. Si le client n'expose pas ces valeurs, conserver son réglage; le mot « high » dans un prompt ne configure pas son moteur. Ne jamais appeler un autre modèle pour évaluer ce guide sans demande.

Avant `studio_update_project`, relire le projet si du temps a passé, puis envoyer le changement avec la révision effectivement lue. En cas de conflit, relire et fusionner les choix récents de l'interface; ne jamais réétiqueter un ancien instantané avec la nouvelle révision. Conserver les nouveaux médias, les identifiants et les exceptions manuelles. Vérifier après sauvegarde. Attendre `job.done` ou `job.error` après `studio_render`, puis contrôler le fichier; un travail lancé n'est pas un export livré.

Ce dossier doit être ajouté au catalogue par l'intégration principale sous `motion-playbook`, avec `file: library/motion-playbook/SKILL.md`. Sa présence dans `toolbox.list` ne l'ajoute ni au catalogue MCP ni aux modules actifs.
