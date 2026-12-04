# Revue 0.9

Import unifié des dossiers, ZIP, médias et documents de référence. Les formats non exploitables et fichiers de configuration connus sont ignorés sans notification d’erreur ; les incidents de stockage restent distingués. Les originaux, extractions et sélections sont conservés séparément des plans. Les documents sélectionnés accompagnent le .motionpack.

Les recommandations exploitent le scénario détaillé et les moteurs détectés, avec compléments facultatifs distincts et priorité aux choix manuels. Les empreintes des scénarios ignorent les seules révisions et sélections de compétences, normalisent l’ordre des clés JSON et continuent à couvrir les paramètres créatifs et les références. Les anciennes propositions migrent seulement si leur projet correspond exactement à leur ancienne empreinte.

Vérifications locales : extraction PDF réelle, documents Office et texte, lots mixtes, archives mal formées, annulation, dossiers techniques ignorés, partage vérifié, sélection selon matériel, maintien des choix manuels et protection contre les réponses périmées. La restauration documentaire rétablit les fichiers et le registre en cas de manque d’espace. Les lectures sans texte extrait et les extraits tronqués restent identifiés. Aucun OCR ni modèle génératif n’est ajouté implicitement.

Essai réel : Opus 5.5 et Codex ont chacun préparé un scénario à partir d’un brief synthétique joint en TXT. Les deux propositions reprennent les informations du document (événement Les Docks et ville de Bastia) absentes du prompt principal. Le montage reste inchangé pendant la préparation.

La publication est conditionnée aux tests et aux parcours dans l’application Windows compilée, dont l’import d’un vrai PDF, d’un ZIP et d’une image, l’aperçu documentaire, les recommandations du scénario, les choix manuels et la détection des modifications créatives.

Le parcours local sur la version Windows compilée a réussi : dix contrôles, dont extraction du marqueur du PDF, import mixte, aperçu, sélection documentaire, recommandations, compléments facultatifs et maintien du scénario après choix manuel. Les corrections finales de restauration et d’empreinte ont leurs tests de régression dédiés ; la CI reconstruit toutes les sources avant publication.

Le contrôle Windows a révélé une disponibilité transitoire du bouton de création après régénération et sauvegarde des outils. Le panneau attend désormais la validation de cette révision et réutilise ce contrôle lors de son événement tardif. Deux régressions vérifient la stabilité du bouton et le rejet d’une modification créative ultérieure. Les parcours locaux complets de scénario et d’import/recommandations passent après correction ; la fin tardive simulée est déclenchée explicitement, sans dépendre d’un délai arbitraire.
