# Refonte visuelle « menus de Celeste »

Branche de travail : `ui-celeste` (partie de `main`).
Récupérer main régulièrement : `git fetch origin && git merge origin/main`.

## État : v1 du menu faite

| Fichier | Rôle |
|---|---|
| `public/celeste-ui.css` | Style **commun** : police, couleurs, ciel, lune, montagne et drapeau du sommet, texte à contour, `.hl` qui clignote, `.paper` |
| `public/menu.css` | Style de la page de menu : écrans, endroit de la montagne par jeu (`body[data-game]`), journal |
| `public/index.html` | Page d'accueil : le menu (ex-`menu.html`, qui redirige maintenant ici) ; le jeu est sur `celestedle.html` |
| `public/js/menu.js` | Tout le menu : profil, jeux, options, journal, clavier, neige |

**Règle :** `menu.js` affiche et ne réinvente rien : il passe par `api.js`, `player.js`, `storage.js` et `profile.js`.

Déjà en place :
- **Titre** : lune en croissant entourée d'étoiles, drapeau rectangulaire qui flotte au sommet, neige, touche « C » qui clignote en bas à droite.
- **Fichier** : tickets dans le style du jeu, entièrement en CSS (aucune image du jeu) : papier à encoches et contour à l'encre, portrait tenu par du scotch, nom, dernier jeu choisi, fraises = victoires. Le ticket choisi glisse à gauche et son talon perforé sort : un cœur par partie gagnée aujourd'hui (colonnes = jeux, bleu = A-Side, rouge = B-Side), crâne = défaites, série, meilleur temps. Entrée ouvre le ticket (Begin, Rename, Recovery code ; le code s'affiche dans le talon).
- **Tampons = achievements** : calculés par le serveur à partir des parties déjà jouées (`src/services/achievements.js`, `GET /players/me/achievements`, rétroactifs, sans table). Chaque tampon est dessiné en SVG par `js/stamps.js` (`stampSvg`) façon tampon postal : double cercle, nom en arc en haut, détail en arc en bas, image du jeu au centre, passée à l'encre par un filtre SVG (une couleur, zones claires = papier) avec une usure aléatoire (`public/assets/stamps/`, tirées du graphics dump de Celeste ; Assist Mode = le logo du site). Le ticket a un emplacement par tampon (`TICKET_SLOTS`, les plus rares aux plus grandes places) et montre une version compacte, sans texte, avec un gros symbole ; au survol, la version complète avec le nom. Le journal montre la version complète. Page « Stamps » du journal (progression), notification quand un tampon est gagné depuis la dernière visite. `index.html?stamps=all` les montre tous. Tous les tampons gagnés : le ticket devient doré (classe `golden`, avec un reflet qui passe). Pour en ajouter un : une entrée dans `ACHIEVEMENTS` (serveur) et une dans `STAMPS` (client).
- **Modes** : un endroit de la montagne par jeu (Celestedle, le jeu principal, au sommet avec le grand drapeau rouge ; Techs sur le pic de devant, Connections sur le pic du fond), A-Side et B-Side, règles du mode, état de la partie du jour, record perso (Celestedle) ou chiffres du jour (Connections, Techs). Connections et Techs n'apparaissent qu'avec l'accès.
- **Report a bug** (B) : bouton à côté de Journal et Options, ouvre le signalement dans le menu (aussi dans les options).
- **Journal** (J) : un carnet comme celui du jeu (`js/journal.js`), papier crème ligné, onglets marque-page, pages tournées avec ← →. Pages : Progress (stats perso), Today (classement du jour d'un jeu et d'un côté), This week et All time (tous modes).
- **Options** : mêmes préférences que les pages de jeu, mode performance (`body.perf` : sans neige ni scintillements, contours allégés, cadrage sans zoom), Credits, Legal notice. Tant que le joueur n'a pas choisi, il s'active tout seul si les premiers changements d'écran tournent sous 30 images/s.
- Clavier partout, aide en bas à droite, mobile, `prefers-reduced-motion`.

## Montagne

`public/assets/menu/mountain.svg` est la source (polygones modifiables) ;
la page affiche `mountain.png`, son export en 4000 × 1750 px. Après une
modification du SVG, réexporter le PNG (Inkscape, ou ouvrir le SVG dans le
navigateur et l'exporter à cette taille). Le PNG est là pour Firefox, qui
redessine les images SVG à chaque étape d'un zoom.

## Idées pour la suite

- [x] Stats perso de Connections et Techs dans le journal (`/connections/me/stats`, `/techs/me/stats`).
- [x] Classement directement dans le journal (pages Today, This week, All time).
- [x] Ciel selon l'heure locale (nuit, aube, jour, crépuscule) : `js/sky.js`, couleurs dans `modern.css`, option « Sky » (Auto, ou un ciel fixe : Dawn, Day, Dusk, Night).
- [x] Un drapeau par jeu sur la montagne (Celestedle bleu, Connections doré si accessible, Techs = drapeau du sommet) ; celui du jeu choisi grandit.
- [x] Supprimer son fichier depuis le ticket (Delete, avec confirmation).

### 7. Bascule (≈ 1 h)
- [x] `index.html` → `celestedle.html` (liens mis à jour : `game-tabs`, `menu.js`, `credits`, admin, duels…).
- [x] `menu.html` → `index.html` (`menu.html` reste, il redirige vers l'accueil en gardant `?…` et `#…`).
- [ ] Tester sur la beta avant main.

### 8. Rhabiller les pages de jeu, une par une (≈ 10-20 h)
- [ ] Charger `celeste-ui.css` sur `celestedle.html`, `connections.html` et `techs.html`.
- [ ] Changer surtout le HTML et le CSS, pas la logique (`game.js`, `connections.js`, `techs-app.js`).
- [ ] Ajouter un bouton « retour au menu » sur chaque page.
- [ ] À terme, retirer `theme-celeste.css` si le nouveau style le remplace.

## Tester en local

```bash
npm install
npm start          # puis http://localhost:3000/
npm run lint
npm test
```

## Pages de jeu : interface Modern

Option « Modern Interface (beta) » (options de la page de jeu) ou « Modern game pages » (options du menu), clé `celestedle_modern_ui`, éteinte par défaut tant que la refonte n'est pas finie. La Classic reste la page complète d'avant.

**En Modern, la page ne garde que le jeu ; tout le reste vit dans le menu :**

| Sur la page Classic | En Modern |
|---|---|
| Profil | ticket du menu (Rename, Edit profile) |
| Rankings | bouton en haut de la page, menu pause, pages du journal du menu |
| Règles | bouton en haut de la page, menu pause (fiches par rubrique en Modern) |
| Options | menu pause (Échap ou ❚❚) |
| Normal / Hard | menu pause (« Switch to B-Side ») ou le livre du menu |
| Community Stats, Next Word in | livre du menu (« Today on the mountain », « Next climb in ») |
| Found a bug?, Discord, GitHub, Ko-fi, Credits | options du menu |
| Onglets des jeux | icônes du menu |

- `modern.css` : tout est rangé sous `html.ui-modern`. Sans la classe, la page reste exactement la Classic.
- La classe est posée dès le `<head>` par un petit script (pas d'éclair au chargement). `js/interface.js` l'ajoute ou la retire quand l'option change, et construit le décor, « ◂ Menu  ❚❚ Pause », le côté joué sous le titre et le menu pause (Resume, Rules, Options, Switch side, Return to menu).
- Style : HUD sobre comme le jeu en partie (bandeaux et panneaux noirs translucides, sans contour coloré) ; seules les couleurs du jeu ressortent. Le drapeau du sommet flotte aussi dans le décor.
- Le menu ouvre lui-même profil, classements et signalement (`js/menu-panels.js`) : il va chercher leur HTML dans `celestedle.html` au premier besoin (une seule source) et branche les mêmes modules que la page de jeu. Pour leur style, le menu (`index.html`) charge `style.css` et `modern.css` (classe `ui-modern` sur `<html>`).
- Fait : Celestedle, Connections, Techs. `interface.js` ne propose que ce que la page a (Connections : pas d'Options, Rankings fait défiler jusqu'au classement de la page). Le titre devient le nom du jeu. Lien Admin dans la barre du haut pour l'équipe (et dans les options du menu).
- Écran de fin façon « chapitre terminé » : les jeux annoncent la fin d'une partie jouée pendant la visite (`js/game-end.js`, événement `game-end`) ; `interface.js` affiche le bilan (titre, réponse, essais / indices / temps qui défilent, prochaine partie, Share / Rankings / Menu / Close). Pas d'écran quand on recharge une partie déjà finie.

## Ajouts récents

- **Aperçu de lien** : `src/app.js` ajoute `og:image` (adresse complète, d'après la requête) au `<head>` des pages ; l'image est `public/assets/og.png` (capture de l'écran titre, 1200 × 630).
- **Tampon tout juste gagné** : il s'abat sur le ticket à la première vue des fichiers (`.stamp.fresh`, `menu.css`).
- **Fiche d'un joueur** : `GET /players/:id/card` (profils cachés ou anonymes : 404). Dans le journal, un clic sur une ligne de classement montre son ticket ; depuis une page de jeu, le nom mène à `index.html?player=<id>`.
- **Sons** : `js/sound.js` (Web Audio, aucun fichier), option « Sounds », coupée par défaut.
- **Chapitres** (sentier visible seulement sur la carte et pendant l'annonce d'un chapitre) : `src/services/chapters.js` (seuils en fraises, fraises et morts par chapitre, calculés depuis les parties), envoyés avec les achievements (`climb`). `public/js/chapters.js` place les sept repères et dessine le sentier et le repère de la carte du jeu (chapitre en cours) ; le livre affiche le chapitre en cours ; page « Climb » du journal. Aperçu d'un autre état : `index.html?chapter=3&berries=14`.
  - Les fraises et les morts du ticket (et de la fiche publique) sont celles des chapitres : une victoire ou une défaite sur n'importe quel jeu.
  - Récompenses : chaque chapitre débloque un personnage et une couleur (`family` / `color` dans `CHAPTERS`, côté serveur). Les personnages sont dans `src/services/avatars.js` (Madeline et la fraise à Forsaken City, Granny et l'oiseau à Farewell) : une image ouverte à tous (`AVATARS`), les autres (expressions des dialogues, sprite en jeu, variantes, tirées du graphics dump) dans `public/assets/avatars/<famille>/`, identifiant `famille/nom`. `/players/options` envoie `families` et `rewards` ; la fenêtre de profil montre une case par personnage (badge « +N » ou cadenas) et ouvre ses images dans une bande sous la grille ; `PATCH /players/me` refuse ce qui est encore verrouillé.
  - 8e chapitre, Farewell (150 fraises), sur la Lune : le sentier part du sommet vers le ciel, le repère du chapitre et celui de la carte sont posés sur la lune (`.moon-camp`).
  - Annonce : le dernier chapitre vu est gardé dans le navigateur (`celestedle_seen_chapter_<id>`). Au-delà, carte postale (chapitre, récompenses, prochain camp), puis la caméra montre la montagne, le sentier se trace et le repère monte. Pour la voir : `index.html?chapter=3&from=2`.
  - Carte : bouton « Map » ou touche M sur l'écran des jeux. Toute la montagne, les noms des chapitres, et la fiche du chapitre choisi (←→) : fraises, morts, date d'arrivée ou fraises manquantes, récompense.
  - Fiche publique : chapitre sous le nom, petit drapeau rouge au sommet, baie lunaire sur la Lune.
- **Tampons secrets** : dans le journal, un tampon pas encore gagné n'a ni nom, ni image, ni description.
- **Trophées** (`src/services/trophies.js`, calculés depuis les parties, gardés en mémoire pour la journée) : *Winner* = premier du classement d'un jour terminé, par mode ; *Champion* = premier du classement d'une semaine terminée. Ce sont des stats (page Progress du journal, fenêtre de profil, fiche publique), pas des tampons. Dans les classements : 🏆 à côté du champion en titre, baie lunaire à côté du record de trophées (jours gagnés dans ce mode pour un classement du jour, tous les trophées pour la semaine et le général).
- **Duels** (`src/services/duels.js`, `/api/duels`, migration 016, `public/js/duel.js`) : deux joueurs cherchent le même élément tiré au hasard, avec les règles A-Side ou B-Side. Un salon est public (listé dans la fenêtre « Duel » du menu, touche D) ou privé (rejoint par son lien `celestedle.html?duel=<id>`). Le duel commence à l'arrivée du second joueur ; la page de jeu joue alors la partie du salon et un panneau montre l'adversaire (ses lignes en couleurs, les noms seulement une fois sa propre partie finie), relu toutes les 2,5 s. Résultat : victoire > défaite, puis le moins d'essais (indice = essai), puis le plus rapide depuis le début du duel. Revanche : un salon privé, rejoint par l'autre. Un salon attend 30 min ; un duel dure au plus 30 min (partie pas finie = abandon). Parties dans leurs propres tables (`duel_*`) : ni stats, ni fraises, ni classements.
- **Admin, onglet Insights** (`src/repositories/insights.js`, `/api/admin/insights?days=7|30`) : openers par côté (avec le taux de victoire et les essais moyens des parties qui commencent ainsi), mots les plus essayés, victoires par nombre d'essais et issues, indices utilisés, heures de fin des parties (heure de Paris), duels, et l'activité jour par jour (joueurs distincts tous jeux confondus).
- **Techs retirées** : code supprimé (pages, routes, services, onglet admin, drapeau). Les tables restent : les parties jouées comptent toujours (fraises, tampons, trophées, semaine, All time). `techs.html` renvoie au choix des jeux.
- **Connections, variété** (`connections-generator.js`, `recentFor` dans `services/connections.js`) : les 4 catégories du jour d'abord, en rotation (mémoire des grilles des 30 derniers jours, les deux modes, poids 0,85 par jour ; une catégorie récente passe son tour), puis une vraie recherche d'éléments pour ces catégories (150 tirages, éléments récents évités, éléments « à tout faire » favorisés, la moins répétitive de 6 combinaisons) ; on ne change de catégories que si elles sont impossibles à remplir. Tag imposé une grille sur deux, un seul groupe « Found in … » en A-Side. Avant, 10 tirages ratés faisaient changer de catégories : les catégories faciles à remplir gagnaient toujours, avec leurs mêmes éléments.
- **Connections, génération hors du fil principal** : l'admin qui générait 14 grilles d'un coup bloquait le serveur (healthcheck Docker raté, Traefik répondait 404 à tout le monde). Ancien générateur rapide remis (en gardant « un tag une grille sur deux » et « un seul groupe Found in … » en A-Side), grilles tirées dans un worker thread (`services/connections-worker.js`), en avance pour aujourd'hui et les 2 jours suivants (au démarrage puis toutes les heures) ; l'admin n'en montre plus que 3 jours.
- **Connections, règle des faux groupes unifiée** : en A-Side, seul le faux groupe parfait est refusé (exactement 4 cases qui partagent une catégorie sans être un groupe), types et tags compris ; 5 cases ou plus d'un même type sont une fausse piste permise, comme pour les couleurs. Un tirage avec un faux groupe est réparé (une case échangée contre un autre membre de son groupe) au lieu d'être jeté : avec 400 tags d'essai, 20 grilles strictes sur 20 en 58 ms (avant : 7 sur 20, 656 ms).
- **Connections, diversité gardée** (rotation des catégories, éléments récents évités) avec, par ordre de priorité : grille sans faux groupe, puis plafond des éléments (sorti plus de 1,5 × la moyenne + 1 sur 30 jours : plus pioché), puis catégories de la veille écartées. Trois recherches successives (sans élément trop sorti ni catégorie de la veille, puis sans élément trop sorti, puis sans restriction) ; une catégorie qui échoue perd du poids pour la grille en cours. Simulé sur 60 jours avec 100 tags : 60 grilles strictes sur 60, élément le plus fréquent 1,8 × la moyenne (avant : 2,9 ×).

### Fiche d'un élément (admin, onglet Elements)

Cliquer un élément ouvre un panneau à deux vues, « Insights » (par défaut) et
« Edit » (le formulaire d'avant). Insights, toutes périodes, jusqu'à aujourd'hui
(rien sur les réponses ou grilles à venir) : jours où il était la réponse (joueurs,
réussite, essais moyens), fois essayé et en premier essai, duels, grilles
Connections où il était (groupe, part des joueurs qui l'ont trouvé), fois mis
dans un mauvais groupe de 4, tags. Route `GET /api/admin/elements/:id/insights`
(équipe seulement), requêtes dans `src/repositories/insights.js`.

### Navigation de l'admin

Six groupes en haut : Today · Stats (Insights, History, Words) · Connections
(Grids, Tags, Diagnostics, Access) · Elements · Community (Players, Reports,
Team) · Settings. Les pages d'un groupe sont des sous-onglets en dessous. La
page ouverte est dans l'adresse (`admin.html#connections/tags`) : un
rechargement y revient, Retour du navigateur revient à la page d'avant, et on
peut garder un lien en favori. Liste dans `NAV` (js/admin/main.js). L'ancien
onglet Connections est découpé en parties `data-cx` ; passer d'une partie à
l'autre ne recharge rien.

`/admin` redirige vers `admin.html` : l'administration s'ouvre sans passer par
le jeu (connexion par le code de récupération du profil si besoin).

### Accès à l'admin depuis le menu (équipe seulement)

Pour un profil propriétaire ou administrateur, et lui seul : action « Admin »
dans le ticket de l'écran des fichiers, bouton « Admin » en bas de l'écran des
jeux, et un petit drapeau violet planté sur la lune de l'écran titre (clic =
admin). Le drapeau est hors de `#scene` (les écrans, devant, bloqueraient le
clic) et recalé sur la lune par `placeMoonFlag` (menu.js), à chaque
mouvement de la lune ; il n'est montré que sur l'écran titre, où rien ne le
recouvre. L'accès reste vérifié par le serveur : ces liens ne donnent aucun
droit.

### Bot Discord : récap de minuit et champion de la semaine

Chaque nuit à 00:01 (Paris), le bot poste « A new climb is up! » dans le salon
choisi avec `/setup-daily` : pour chaque côté de Celestedle, la réponse de la
veille sous spoiler, le nombre de grimpeurs, la réussite, les essais moyens et
le podium ; pour Connections (seulement s'il est ouvert à tous), la réussite,
le groupe le moins trouvé (sous spoiler) et le podium. Le lundi, un second
message donne le champion et le podium de la semaine terminée (mêmes règles
que le classement de la semaine). `/recap-preview` montre les deux messages,
à soi seul, à tout moment. Tant qu'aucun salon n'est choisi, rien n'est posté.

Un post manqué (serveur arrêté à minuit) est rattrapé au redémarrage avant
6 h, pas après. Le jour posté est noté dans `settings`
(`discord_daily_posted`) : jamais deux fois le même jour. Personne n'est
mentionné, sauf le rôle « ping word reset » (1535840476068974622, ou
`DISCORD_RESET_ROLE_ID`), en tête du message de minuit ; `/setup-daily`
accepte `role` pour en choisir un autre et `no-ping` pour ne mentionner
personne. Données : `src/services/recap.js` ;
messages : `src/discord/recap-embeds.js` ; minuit : `src/discord/recap-poster.js`.
Adresse du site dans les liens : `SITE_URL` (par défaut celestedle.mizkyosia.fr). Le front est servi par le même serveur que l'API (Traefik : celestedle.mizkyosia.fr et celestedle-api.mizkyosia.fr). L'ancienne adresse celestedle.vercel.app ne sert plus que `public/moving.html` (vercel.json), qui emporte le profil et les réglages du navigateur (localStorage) dans `#move=…` ; `js/storage.js` les range à l'arrivée.

### Boîte aux lettres (étape 1 : annonces)

Bouton « Mailbox » (touche L) sur l'écran des jeux, avec le nombre de lettres
non lues. La boîte s'ouvre en carte postale : la liste à gauche (en bandeau
sur téléphone), la lettre ouverte à droite ; ↑↓ changent de lettre, Échap
ferme. En quittant l'écran titre, une annonce de moins de 14 jours pas encore
lue s'ouvre seule (elle remplace l'ancienne carte postale d'accueil, devenue
la première lettre, `welcome-v4`, migration 018 ; déjà vue = déjà lue).
Une lettre est lue dès qu'on l'ouvre : côté serveur avec un profil
(`mail_reads`), dans le navigateur sans profil.

Admin, Community → Mailbox : titre, lettre (même Markdown que Discord :
paragraphes, listes « - », **gras**, *italique*, [lien](https://…)), aperçu
en direct comme dans le jeu, case « Also post it on Discord ». Les lettres
envoyées : nombre de lecteurs, Edit (met aussi à jour le message Discord),
Delete (le supprime aussi). Le salon et le rôle Discord se règlent dans
Settings (ou `DISCORD_MAIL_CHANNEL_ID` / `DISCORD_MAIL_ROLE_ID`) ; sans salon,
les lettres restent sur le site. La lettre n'est jamais interprétée comme du
HTML (js/letter-format.js construit le DOM).

Préparé pour la suite : `kind` 'poll' et 'reply', `player_id` pour une lettre
à un seul joueur (déjà visible de lui seul).

### Boîte aux lettres (étape 2 : sondages)

Admin, Mailbox → « Poll » : la question, la lettre, 2 à 10 réponses, « several
answers » (cases à cocher) ou non (une seule), une date de fin facultative.
Les réponses ne changent plus une fois envoyé (le titre et le texte, si).
Dans la liste : votants, voix et part de chaque réponse, « Close now ».

Dans le jeu, le sondage est une lettre : on coche, « Vote » (le profil est
créé au premier vote), puis on voit les résultats ; « Change my vote » tant
qu'il est ouvert. Les voix ne se voient qu'après avoir voté, ou une fois
fermé. Part d'une réponse = votants qui l'ont cochée / votants.

Sur Discord, un bouton par réponse. Plusieurs cases : un clic coche ou
décoche ; une seule : un clic choisit. La réponse au clic (visible de soi
seul) donne ses choix et les résultats ; le message public ne montre que le
nombre de votants (mis à jour 5 s après un vote au plus), puis les résultats
finaux à la fermeture (« Close now », ou la date de fin : le bot vérifie
toutes les 5 minutes). Un compte Discord dont le tag est celui d'un seul
profil vote comme ce profil : jamais deux voix pour la même personne.
Tables `poll_options` et `poll_votes` (migration 019).

Menu : sur écran large, les boutons du bas s'arrêtent avant le livre et
passent à la ligne vers le haut (ils recouvraient « Climb » à 8 boutons).

### Connections ouvert à tous par défaut

Sans réglage enregistré dans l'admin (Connections → Access) ni variable
`CONNECTIONS_ACCESS`, Connections est maintenant ouvert à tous (avant :
playtest). Un réglage déjà choisi dans l'admin reste ce qu'il est. Les tests
partent toujours du playtest (test/support/env.js), sauf
connections-default.test.js qui vérifie le nouveau défaut.

### Bot Discord : rappel de série, /profile, rôles de chapitre

Les trois passent par le tag Discord du profil (Profile → Discord username) :
un compte Discord est lié aux profils qui portent son nom d'utilisateur.

- `/reminder on [hour]` (0-23, heure de Paris, 20 par défaut) : chaque jour à
  cette heure, si aucun de ses profils n'a fini de partie de Celestedle
  aujourd'hui, un message privé (« Your 5-day streak is still waiting… », ou
  « Today's climb is waiting… » sans série). `/reminder off` l'arrête. Le bot
  regarde toutes les 5 minutes ; un jour n'est traité qu'une fois
  (`discord_reminders.last_sent`, migration 020).
- `/profile [@climber]` : la fiche publique, comme dans les classements du
  site (src/services/player-card.js, partagé avec /api/players/:id/card) :
  chapitre et fraises qui manquent pour le suivant, morts, série, meilleur
  temps, tampons, trophées. Rien pour un profil caché ou anonyme.
- `/setup-chapter-roles` (admins du serveur) : un rôle par chapitre, trouvé
  par son nom (« Forsaken City »…) ou créé à la couleur du chapitre. Chaque
  joueur lié reçoit le rôle de son chapitre actuel, et perd les autres
  (vérifié toutes les heures, et pour soi-même à chaque /profile). Un joueur
  caché des classements (case du profil) n'a ni fiche /profile ni rôle de
  chapitre : ceux qu'il avait lui sont retirés. Le bot a
  besoin de « Manage Roles », et son rôle doit être au-dessus de ceux-là.

### Insights : n'importe quel élément

Onglet Insights : une recherche « Stats of any entity… » ouvre en haut la
fiche de l'élément (la même que dans l'éditeur d'éléments), sur la période
choisie (7 jours, 30 jours, tout). Les noms des cartes (Openers, Most
guessed, Connections decoys) sont cliquables et ouvrent aussi leur fiche.
`GET /api/admin/elements/:id/insights?days=7|30` ; rendu partagé dans
js/admin/element-insights.js.

### Insights : openers les plus efficaces

Carte « Most effective openers » (A-Side et B-Side), sur la période choisie :
les premiers essais joués dans 3 parties finies ou plus, classés par essais
moyens pour gagner (indices compris, comme au classement), puis par taux de
victoire. Greens / Clues : ce que le premier essai apprend en moyenne, sur 4
catégories (vertes ; vertes ou jaunes), calculé avec la même comparaison que
le jeu contre la réponse du jour (src/repositories/insights.js,
openerEfficiency). La réponse compte à sa version : une partie d'un mot
changé par l'admin est laissée de côté.

### Boîte aux lettres : annonces, notes de mise à jour, sondages

Trois sortes de courrier pour tous, chacune avec son salon Discord et son
rôle à mentionner : Announcement, Patch notes, Poll (choix en haut du
formulaire de l'admin ; la sorte ne change plus après l'envoi). Réglés sur
Discord par les admins du serveur : `/setup-mail kind channel [role]` (sans
rôle : personne n'est mentionné) ; plus rien dans Settings de l'admin. Sans
salon à elles, les notes de mise à jour et les sondages vont dans celui des
annonces. Variables d'environnement en secours : `DISCORD_MAIL_*`,
`DISCORD_PATCH_*`, `DISCORD_POLL_*` (`_CHANNEL_ID`, `_ROLE_ID`).
Dans le jeu, la lettre dit sa sorte au-dessus du titre ; sur Discord, 🛠️
pour les notes de mise à jour, 📮 pour les annonces, 🗳️ pour les sondages.
Colonne `mail.topic` (migration 021) ; la carte postale de la mise à jour
devient des notes de mise à jour.

### Connections : groupes de chapitre « First appears in » et « Appears in »

« Found in X » comptait tout ce qui passe au moins une fois par X : 34
éléments pour Golden Ridge, surtout des éléments présents partout (madeline,
tiles, spikes…). Une grille avec snowball, wind, move block et green booster
(typiques de 4A) n'était pas refusée, parce que spinners, aussi dans 4A,
faisait 5 cases : une « fausse piste permise » que personne ne voyait.

Deux familles, même sorte `chapter` (donc un seul groupe chapitre par grille
en A-Side), calculées depuis `lieu` dans `buildCategories` :
- **First appears in X** (`chapter:first:x`) : premier chapitre de l'élément
  dans l'ordre des A-Sides (`CHAPTER_ORDER`). Les B-Sides ne sont pas
  distinguées : un élément vu en 1B compte pour City.
- **Appears only in X, Y…** (`chapter:in:x+y`) : exactement ces chapitres, sans
  limite de nombre. Au-delà de 3 chapitres, s'il n'en manque qu'un ou deux :
  « every chapter except Prologue and Epilogue » (l'épilogue n'est pas dans `lieu`).
- Deux catégories aux mêmes membres (« First appears in Farewell » et
  « Appears in Farewell ») : seule « Appears in » reste.

Les grilles déjà tirées gardent leurs libellés « Found in ». Simulé sur 60
jours avec les 18 tags du 23/11 : 60 grilles A-Side sans faux groupe sur 60,
0,03 s par grille (0,9 s avant), les 99 éléments sortis, élément le plus
fréquent 1,9 × la moyenne (2,3 × avant). Tests : `test/connections-chapters.test.js`.

### Boîte aux lettres (étape 3 : réponses personnelles)

Une lettre « Just for you » (kind « reply », `player_id`) ne se voit que dans
la boîte de son destinataire, et rien n'en part sur Discord.

- Admin, Reports : bouton « Reply » sous l'auteur d'un report (s'il avait un
  profil) ; fenêtre avec titre, lettre et aperçu. Sous l'auteur, ce qui lui a
  été envoyé et s'il l'a lu.
- Report passé à « Fixed » (depuis l'admin ou les boutons Discord) : lettre
  automatique « Your bug report is fixed! » qui rappelle ce qu'il avait écrit,
  une seule fois par report.
- Admin, Connections → Tags, suggestions : « Reply » ; et quand un tag est
  créé à partir d'une suggestion, lettre automatique « Your tag idea is in
  the game! » (avec le nom du tag s'il a changé). Une suggestion écartée
  (« Dismiss ») n'envoie rien.
- Dans le jeu, une réponse personnelle pas encore lue s'ouvre seule en
  quittant l'écran titre (avant une annonce récente).
Colonne `mail.about` (« report:<id> », « report:<id>:fixed »,
« suggestion:<id> », « suggestion:<id>:added », migration 022).

## Sondages : réponse « Autre » et commentaires

- Deux cases à la création d'un sondage : `allowOther` (option « Other » avec un texte libre, position `-1`) et `allowComments` (commentaire facultatif pour l'équipe).
- Les textes sont rangés dans `poll_texts` (migration 023, genres `other` / `comment`), un par votant ; ils ne sont jamais montrés aux autres joueurs.
- Sur Discord, boutons « Other… » et « Comment » qui ouvrent une fenêtre de saisie.
- Côté admin, la ligne du sondage affiche les réponses « Other » et les commentaires dans deux blocs dépliables.

## Admin : page Progression (Stats)

- `GET /api/admin/progression?days=` (services/progression.js) : recalculé à partir des parties, comme les tampons. `days` garde les joueurs dont la dernière partie est récente (7 ou 30 jours), sinon tous ceux qui ont fini une partie.
- Seuls les profils enregistrés comptent : les anonymes (jamais enregistrés) faisaient des doublons.
- Résumé (joueurs, fraises moyennes, chapitre médian, tampons moyens, taux de victoire), répartition par chapitre actuel, chapitres atteints avec le temps médian pour y arriver, tampons du plus facile au plus dur (et, pour ceux à paliers, où en sont les autres), tampons par joueur, et les 15 joueurs les plus avancés (profils cachés compris, marqués).

## Admin : tri des tableaux et Insights en trois pages

- Tous les tableaux de l'admin se trient d'un clic sur l'intitulé d'une colonne (js/admin/table-sort.js, un seul écouteur pour la page). Nombres, durées et dates d'abord du plus grand / plus récent, texte de A à Z ; un second clic inverse ; cellules vides toujours en bas. Une cellule peut donner sa valeur de tri dans `data-sort`. Words et Reports gardent leur propre tri.
- Stats → Insights devient trois pages d'un même panneau (une seule requête) : Activity (heures, duels, jour par jour), Celestedle (essais, indices, openers, mots les plus essayés), Connections (issues, indices, groupes les plus durs, pièges).
- Openers : les deux tableaux (« les plus joués », top 15 par nombre de parties, et « les plus efficaces », top 15 par essais pour gagner) n'en font plus qu'un par side, avec **tous** les openers et toutes les colonnes, les plus joués d'abord ; le tri par colonne remplace les deux classements. Les openers de moins de 3 parties sont grisés. Greens et Clues affichent 0.0 au lieu de « - ».

## Admin : chiffres des profils, images de Connections

- Les chiffres des profils quittent Today pour le haut de Community → Players (`GET /api/admin/players/counts`) : « Active · 30 days » (profils vus sur le site ces 30 jours, enregistrés / anonymes), « Registered profiles » et « Profiles created » (anonymes compris : un profil naît au premier essai).
- Connections : l'image de chaque case prend 58 % de sa largeur (62 % sur téléphone) au lieu de 48 px fixes, en pixel art net.
- Community → Players : la liste n'est plus limitée aux 50 derniers vus. Sans recherche, tous les profils enregistrés ; la case « Show anonymous profiles » ajoute les anonymes ; une recherche (nom, ID, tag Discord) porte sur tout le monde. « Games » compte aussi les grilles du jour de Connections ; nouvelles colonne « Created » et étiquettes « anonymous » / « hidden ».

## Connections : difficulté des tags, au moins un tag en A-Side

- Chaque tag a une difficulté (migration 024, `connection_tags.difficulty` : 1 facile, 2 moyen par défaut, 3 difficile), réglée dans le formulaire du tag (admin, Connections → Tags) et affichée dans le tableau. Modifier un tag sans la renvoyer la garde ; l'export et `scripts/import-tags.js` la reprennent.
- Le générateur pèse les tags selon leur difficulté et le mode (`TAG_WEIGHTS` dans services/connections.js) : A-Side ×2 facile, ×1 moyen, ×0,35 difficile ; B-Side ×0,5 / ×1 / ×2.
- A-Side : plus de limite d'un tag par grille ; au moins un groupe tag (`minTags`), deux au plus comme en B-Side. Si aucune grille n'est possible avec un tag, le générateur en tire une sans plutôt que rien. Avec ~30 tags, la plupart des grilles A-Side ont deux groupes tag.

## Connections : plus de limite de tags, C-Side en playtest

- Plus aucune limite de tags par grille, dans tous les modes (`maxTags` vaut 4 par défaut). L'A-Side garde son minimum d'un groupe tag.
- **C-Side** (mode `custom`) : une troisième grille par jour (clé `custom:date`, entraînement `practice-custom:id`), faite seulement de tags. Les types, couleurs, formes et chapitres ne comptent plus du tout, ni comme groupes ni comme faux groupes (`customOnly` dans le générateur). Pas de faux groupe entre tags. Toutes difficultés au même poids. 2 indices à choisir parmi Split, Category et Pair : « Split » (une case de chaque groupe pas encore trouvé, migration 025) remplace « Kinds », qui dirait 4 fois « Tag ».
- Accès à part (`staff.js`, réglage `connections_cside_access`, variable `CONNECTIONS_CSIDE_ACCESS`) : playtest par défaut, en plus de l'accès à Connections ; réglable dans l'admin, Connections → Access. Le bouton « C-Side » de la page n'apparaît qu'aux joueurs qui y ont accès ; le choix est gardé dans `celestedle_cx_cside` (le mode commun aux jeux reste normal ou hard).
- Variété : la C-Side ne compte que son propre historique, plus les grilles A et B du jour (pour ne pas reprendre leurs tags le même jour) ; A et B ne voient pas la C-Side.
- Hors classements, trophées, fraises et tampons pendant le test (les jeux de la C-Side ne sont lus ni par `achievements.allGames` ni par les classements). Les insights de l'admin l'affichent à part (« Connections · C-Side ») quand quelqu'un y a joué. Sans assez de tags complets pour une grille, le joueur reçoit un message (503) et la page revient à l'A-Side.

## Connections : signaler une erreur dans un groupe

- Chaque groupe vu par le joueur (trouvé, ou révélé en fin de partie) a un petit drapeau ⚑ : « Report a mistake » ouvre une fenêtre pour dire qu'un élément n'a rien à y faire (choisi parmi les membres) ou qu'un élément manque (nom à taper, avec la liste des éléments), plus une raison facultative.
- `POST /api/connections/report-group` (`connections.reportGroup`) : le serveur relit la grille, refuse un groupe pas encore vu (403) ou un élément incohérent (400), et crée un report ordinaire, type « Wrong category (Connections) », avec le côté, la date, le nom du groupe et le numéro du tag (« tag #12 »). Il passe donc par Discord, la page Reports de l'admin, les réponses et la lettre automatique quand il est corrigé. Masqué comme spoiler le jour même (sauf grilles d'entraînement). 5 par 10 minutes au plus.
- Les groupes renvoyés au joueur portent leur `index` dans la grille.

## C-Side dans le menu, en jaune ; « Contact the team »

- Menu, sélection de chapitre : un troisième onglet « C-Side · Playtest » pour Connections, visible seulement pour qui y a accès (`cside.canPlay` de `/connections-access`). ↑ ↓ et Tab passent d'un côté à l'autre parmi ceux du jeu ; Climb écrit `celestedle_cx_cside` (le mode commun reste normal ou hard). Le journal et les duels restent en A/B.
- Jaune doré (`--side-c: #f2c230`, texte foncé `--side-c-ink` dessus) : onglet, bouton Climb et livre du menu ; sur la page Connections en C-Side, `html[data-side="c"]` passe les accents en jaune (Classic et Modern).
- « Contact the team » (Camp du menu, js/contact.js) : un message à l'équipe en dehors des reports (question, idée, problème, autre), profil requis, 3 par 10 minutes. Table `contact_messages` (migration 026), `services/contact.js`, routes `/api/contact` et `/api/admin/contact`. Le bot le signale dans le salon privé des reports. Admin : Community → Messages (répondre par lettre personnelle, `mail.about = contact:<id>`, ce qui marque le message comme traité ; rouvrir ; supprimer).

## Connections : couleurs des éléments (accessibilité)
- Suite à un report (BUG-21D16F) et à un message du joueur : les cases reçoivent `couleur` (`tileOf`).
- Mode daltonien : les couleurs sont toujours affichées sous le nom de la case (`.cx-tile-colors`, comme les suggestions de Celestedle).
- Pour tout le monde : maintenir une case (~0,45 s, souris ou doigt) montre ses couleurs 2,5 s sans la sélectionner (`startHold` / `cancelHold`, classe `peek`). Le clic au clavier n'est jamais ignoré.
- Ligne ajoutée dans les règles.

## Connections : Archive des grilles passées ; entraînement pour les playtesters
- Demande d'un joueur (Contact the team) : rejouer les grilles des jours passés, juste pour le plaisir.
- Bouton « Archive » à côté de « Today's grid » (tout le monde) + liste des jours (`GET /connections/archive?mode=`), par défaut le plus récent pas encore joué ; marques « ✓/✗ on the day » et « ✓/✗ replayed ».
- `?archive=AAAA-MM-JJ` (GET) / `archive` (guess, hint, report-group) : grille du jour passé, partie rangée sous `practice-archive:<clé du jour>`, donc exclue partout des classements, trophées, fraises, tampons et stats (filtres `NOT LIKE 'practice%'`). La partie jouée le jour même reste intacte. Aujourd'hui/l'avenir : 400, jour sans grille : 404, élément supprimé : 410.
- « Practice » : playtesters et équipe admin (`staff.canPractice`), au lieu de l'équipe seule.
- Admin Players / Messages : les cellules d'actions et de rôle ne sont plus des `td` en flex (ils sortaient du tableau) ; le flex est sur un `div` dedans.

## RGPD et /passcode
- Page `privacy.html` (Privacy Policy) : données stockées, finalités, destinataires (équipe, Discord, Vercel), durées, droits ; liens depuis le menu (Options), le pied de page de Celestedle, la Legal Notice et le profil. Contact : e-mail du projet, Camp → Contact the team, ou @ildyia sur Discord.
- Profils anonymes (jamais enregistrés) sans visite depuis 183 jours : supprimés avec leurs parties au démarrage puis chaque jour (`players.purgeStaleAnonymous`) ; total dans le réglage `purged_anonymous_profiles`, affiché dans Admin → Players (« Deleted when idle »).
- Profil → My data → « Download my data » : `GET /players/me/export` (`services/privacy.js`), JSON de tout ce qui est rangé sous l'identifiant, sans le jeton.
- Suppression d'un profil : ses votes et textes de sondage partent aussi (`poll_votes`, `poll_texts`).
- Chart.js (admin) et canvas-confetti (Celestedle) servis depuis `public/vendor/` au lieu de jsDelivr (pas d'IP envoyée à un tiers).
- /passcode : migration 027, `players.discord_id`. Au premier /passcode, le profil est lié au compte Discord (identifiant fixe) ; ensuite un autre compte qui reprend le pseudo libéré ne reçoit rien. Changer le pseudo Discord du profil efface le lien.

## Daily Challenge (troisième jeu)
- Jeu à part dans le menu (icône chrono, drapeau orange sur le pic de gauche, caméra dédiée) et onglet « Daily Challenge » en haut des pages de jeu. Il se joue sur `celestedle.html?challenge` (même moteur que Celestedle, sans choix Normal / Hard).
- La variante change chaque jour, dans l'ordre Marathon, Speedrun · 5 min, Streak, Reverse, Marathon, Speedrun · 30 tries, Streak (`CYCLE`, 7 jours depuis le lundi 2026-01-05 : chaque variante revient le même jour de la semaine). Mêmes éléments pour tout le monde, mélangés avec la graine du jour, sans les mots de l'A-Side et de la B-Side du jour. Pas d'indice, la liste reste disponible.
  - Marathon : 5 éléments à la suite ; fraise en les trouvant tous ; classé au total d'essais.
  - Speedrun · 5 min : le plus d'éléments en 5 minutes (chrono au premier essai) ; classé aux éléments, puis au moins d'essais.
  - Speedrun · 30 tries : le plus d'éléments avec 30 essais ; classé aux éléments, puis au temps.
  - Streak : 8 essais par élément, essais cohérents obligatoires (comme la B-Side) ; un essai incohérent ou 8 ratés arrêtent la série ; classé aux éléments, puis aux essais.
  - Reverse : 4 manches en alternance, tirées au premier passage du jour (`challenge_days.rounds`). « Trouver » : 2 à 4 lignes d'essais avec leurs couleurs (des essais au hasard qui écartent chacun des éléments, jusqu'à 2 éléments possibles au plus) ; tout élément qui donnerait exactement ces couleurs est accepté, 3 essais. « Couleurs » : l'élément cherché et un essai, par leurs noms seulement ; il faut la couleur de chaque case, un seul essai (`challenge_guesses.answer`). Une manche finie se dévoile. Classé aux manches réussies, puis aux essais.
  - Fraise à partir de 3 éléments en Speedrun et Streak, de 3 manches en Reverse ; « Stop » garde le score.
- Tables `challenge_days`, `challenge_games`, `challenge_guesses`, vue `challenge_summaries` (found, tries, seconds, cost) — migration 028.
- Compte pour les fraises, chapitres et tampons (`allGames`, côté « c »), la série Summit Streak, les classements semaine / général (`rankedResults`, board `challenge`), les trophées (`pastDailyWinners`) et l'export des données. Perfectionist et Bad day ne l'exigent qu'à partir du jour où il est ouvert à tous (`challenge_public_since`).
- Accès réglable (Admin → Settings) : équipe, playtest (défaut), tous, fermé ; variable `CHALLENGE_ACCESS`.
- Classement du jour « Daily Challenge » (Found, Tries, Time), stats de la communauté (victoires, taux, moyenne et record d'éléments), règles dans la fenêtre des règles de Celestedle.
