# Comptes et assistants — version 0.10

## Livré

Menu des comptes dans l’atelier : Claude, ChatGPT via Codex, Ollama et LM Studio. Connexion navigateur confiée aux clients officiels ; installation native Windows x64 proposée si le client est absent. Le statut connecté exige une confirmation, pas seulement l’ouverture du navigateur. Les comptes restent personnels et hors des projets partagés.

Le choix d’assistant conserve les médias, les références, le scénario validé et les choix manuels. Les modèles locaux passent par les mêmes validations et contrôles de concurrence que les assistants cloud. Les appels locaux sont limités à la boucle locale, sans redirection réseau, sans exécution d’outil et sans téléchargement de modèle.

## Vérifications locales

- Comptes Claude et ChatGPT existants reconnus par leurs clients officiels en lecture seule. Aucun login/logout réel imposé pour les tests.
- Interface : connexion simulée, code masqué, progression mesurée, annulation, sélection locale, persistance, conservation du projet et navigation au clavier.
- Essai réel avec Ollama et qwen3.5:9b : reformulation, deux scènes approuvées, création du montage et export MP4 de deux secondes.
- Relecture indépendante : correction de deux courses entre actualisation locale, démarrage de création et redémarrage pour mise à jour ; correction de l’annulation des installateurs.
- Installation : paquets natifs officiels figés, SHA512 vérifié, extraction contrôlée, publication atomique du reçu ; aucun script npm ni login lancé par le téléchargement.

Les tests de publication utilisent des comptes et serveurs simulés. Ils ne connectent aucun compte et ne téléchargent aucun modèle. Les connexions navigateur réelles restent à effectuer par chaque utilisateur. Le client local transmet du texte structuré ; il ne fournit pas directement les images à un modèle de vision.

## Références

- [Authentification Codex](https://developers.openai.com/codex/auth/)
- [Authentification Claude Code](https://code.claude.com/docs/en/authentication)

Les installateurs ne contiennent ni mot de passe, ni jeton de compte, ni profil utilisateur.
