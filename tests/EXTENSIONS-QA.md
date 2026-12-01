# Extensions — corrections et preuve QA du 30 novembre 2026

**Exécution finale : 54 tests, 54 réussis, 0 échec, aucun ignoré ; sortie 0. Durée : 69,356 s.**
Windows, Node v24.22.3. Les 54 cas initiaux restent actifs ; aucune neutralisation par skip/todo.

~~~powershell
Set-Location -LiteralPath 'C:\Users\Pascal QUILICI\OneDrive - cdinnov.com\MOTION STUDIO\desktop'
node --test --test-reporter=spec tests/catalog.test.cjs tests/assistant.test.cjs
~~~

Extrait exact de la fin de l’exécution :

~~~text
ℹ tests 54
ℹ suites 0
ℹ pass 54
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 69356.2197
~~~

| Fichier | Tests | Réussis | Échecs |
|---|---:|---:|---:|
| catalog.test.cjs | 18 | 18 | 0 |
| assistant.test.cjs, dont 2 contrôles textuels main/UI | 36 | 36 | 0 |

## Analyse des douze échecs initiaux

| Nº | Cas et décision de périmètre | Correction vérifiée |
|---:|---|---|
| 1 | UTF-8 coupé entre blocs : corruption du projet. | Décodage incrémental ; accent et emoji coupés préservés. |
| 2 | Sortie excessive puis sortie processus 0 : rejet indispensable. | Plafond de 10 000 000 **octets**, erreur définitive avant accumulation, arrêt demandé ; aucun résultat tardif sauvegardé. |
| 3 | Exception store.get au démarrage : tâche fantôme. | Finalisation en erreur sans enfant ni sauvegarde. |
| 4 | Exception synchrone de spawn : même obligation. | État d’erreur et libération du verrou sans enfant. |
| 5 | Exception stdin.end : enfant déjà démarré. | État d’erreur, arrêt demandé, enfant suivi jusqu’à sa fermeture. Les erreurs asynchrones des flux suivent aussi ce chemin. |
| 6 | Processus silencieux : durée finie requise, aucun plafond de tokens ajouté. | Échéance de **10 minutes**, SIGTERM puis SIGKILL après **1 seconde** si toujours ouvert. |
| 7 | Annulation avec kill faux ou levant une exception : distinguer annulation et arrêt effectif. | Résultat annulé, aucune sauvegarde ; stopping=true jusqu’à close, arrêt forcé tenté, nouveau lancement refusé tant que l’ancien enfant reste suivi. Événements tardifs sans effet sur le lancement suivant. |
| 8 | Référence modifiée sans modifier SKILL : ancienne référence silencieusement retournée. | Empreinte des chemins et octets réellement copiés, ordre déterministe ; nouvelle version/ID, ancienne copie conservée. |
| 9 | Racine d’import en jonction : refus demandé. | Vérification des liens sur la racine et ses ancêtres avant lecture. |
| 10 | Lecture builtin via jonction : confinement requis. | Contrôle des composants et chemins réels avant de renvoyer le fichier. |
| 11 | Entrée user via jonction : même règle. | Entrée liée ignorée par la liste, lecture refusée ; index et SKILL vérifiés. |
| 12 | Deux imports simultanés identiques : idempotence du doublon, pas une nouvelle fonctionnalité. | Publication par renommage ; résultat concurrent réutilisé après comparaison de l’empreinte complète. Test avec deux instances du catalogue. |

Les tests n’imposent pas de nouvelle fonctionnalité de montage. Le contrôle des notifications d’erreur distingue désormais les deux transitions légitimes « arrêt demandé » puis « fermeture confirmée » ; les doublons de close restent sans effet. Le délai est vérifié à dix minutes avec escalade, plutôt qu’après 24 h virtuelles. Assertions supplémentaires dans les mêmes cas : anciens IDs, conservation des anciennes références, limite en octets, kill levant une exception, nettoyage des temporisateurs et événements tardifs.

## Compatibilité et API

- Signatures conservées : AssistantJob(root, notify), run(project, store, skills, save, pluginRoots), cancel(), Catalog(resources, root), list(), file(entry), add(folder).
- **Ajout compatible : job.stopping**, booléen facultatif. cancelled/error signifie que le résultat ne sera pas sauvegardé ; stopping=true signifie que la fermeture du processus n’est pas encore confirmée. run refuse un nouveau lancement pendant cet état. L’utilisateur adapte séparément l’UI et la fermeture.
- Les exceptions après création de la tâche sont maintenant exposées dans son état error ; l’absence d’exécutable reste une exception avant création de tâche.
- Nouveaux IDs/version fondés sur le dossier entier, références comprises. IDs historiques toujours lisibles et réutilisés au réimport si tout le contenu correspond ; aucun ancien dossier renommé ou écrasé. Collision de préfixe court : suffixe plus long, sans écrasement.
- Bornes préservées : 1 000 000 caractères pour SKILL, 1 000 fichiers, 100 MiB. Lectures effectivement bornées, changement détecté pendant la lecture refusé. Liens également refusés dans les ancêtres. Exclusions de dépendances conservées ; l’index généré ne participe pas à l’identité d’un réimport.

## Isolation, branchements et provenance

Écritures de cette passe limitées à assistant.cjs, catalog.cjs, leurs deux tests et ce rapport. **Aucun vrai Claude, compte, token, réseau, message, Electron/GUI, build ou installation.** opus-real.cjs, lancé séparément par l’utilisateur, n’a été ni exécuté ni modifié ici ; son résultat n’est pas inclus dans les 54 tests.

Assistant évalué dans une VM avec imports explicites, processus/environnement/fichiers de travail/horloges simulés. Catalogue testé sur des dossiers et jonctions Windows réels temporaires, nettoyés. Modules standard Node uniquement.

Validation réelle du projet et des médias avant save(next, snapshot.revision), conflit de révision, erreurs quota/auth/JSON et paramètres CLI toujours couverts : claude-opus-5-5, Read seul, --restricted, --strict-mcp-config, shell:false.

Les modifications concurrentes du wrapper main, de l’UI et des packages ne sont pas écrites par cette passe. Les branchements révision/sauvegarde/catalogue/annulation ont été relus sur le main courant. Contrôles textuels main/UI relancés séparément en fin de travail : **2/2 réussis, sortie 0**, avec le filtre --test-name-pattern='wiring read only'. Aucun démarrage de main/Electron ni validation du rendu revendiqué.

Empreintes SHA-256 des sources et tests de l’exécution finale :

~~~text
assistant.cjs           45A849FA5780BF0395EBD68B2FF4EF616BD8F4B58335D2A3DB287DB4BD9497CD
catalog.cjs             9BBD992330B63031BF8AE5D2CE461B39BCE6C3674B0767888DB9F78990C48BAC
tests/assistant.test.cjs 013D75A584242D78DD305A649A720DAC335DA2CADDC80AD6C66025F0C7D06656
tests/catalog.test.cjs   E26D2D54CA022399B521B300286C8074989733AE4CD59081B7C66ABB6ABB1366
~~~

Limites : signaux et options vérifiés côté adaptateur, sans preuve du comportement d’un vrai CLI ni de l’arrêt de ses éventuels descendants. Le retour d’un chemin par file() ne rend pas atomique l’ouverture ultérieure par son appelant face à une modification simultanée malveillante du système de fichiers.
