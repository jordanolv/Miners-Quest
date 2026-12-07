# Classement global (MVP) — par pseudo, sans compte

État : implémenté, **non déployé**. Le classement est **facultatif** : sans `EXPO_PUBLIC_API_URL`
l'appli se comporte exactement comme avant (aucun bouton, aucun appel réseau).

## Vue d'ensemble
```
app (Expo web + iOS/Android) ──HTTPS──> API TypeScript (Hono, server/) ──> Postgres
        └─ shared/ranked.ts  ← même code rejoué par le serveur (moteur de règles)
```
- `shared/ranked.ts` : règles `ranked-v1`, générateur de blocs, rejeu d'un journal de taps.
- `server/` : API, migrations SQL, tests, Dockerfile, modèles docker-compose.
- `src/ranked/*`, `app/screens/RankedGame.tsx`, `app/screens/Leaderboard.tsx` : client.
- Le jeu local (`GameScreen`, Restart, record `test` dans `game_scores`) **n'est pas modifié**.

## Règles `ranked-v1`
- Manche de **10 s** ; **graine 32 bits émise par le serveur**, à usage unique ; le bloc n°*i* est
  `hash(graine, i)` : calculé à la demande, **sans limite de blocs** (le jeu local garde ses 100 blocs).
- Bon outil : **+1**. Mauvais outil : **−1 point** (plancher 0), le bloc reste.
  *Pourquoi :* sans coût d'erreur, taper les 4 outils à la suite est optimal ; avec −1, mesuré sur
  300 graines × 300 taps, le spam cyclique ou aléatoire donne **< 1 point en moyenne**, un joueur qui
  regarde (80 taps) fait 80. La règle est simple à expliquer et à rejouer côté serveur.
- Journal = liste `[outil 1-4, t_ms]`, `t_ms` ∈ [0, 10 000[, croissant, écart ≥ 30 ms, ≤ 400 taps.
- Changer une règle ⇒ nouvelle version (`ranked-v2`) et nouveau classement ; un classement ne mélange
  jamais deux versions. **Les scores historiques restent locaux** (clé `test` ; le record classé local
  est stocké sous la clé `ranked-v1`).

## API (JSON, codes d'erreur stables `{ "error": "..." }`)
| Route | Auth | Rôle |
|---|---|---|
| `GET /health`, `GET /rules` | – | santé, version/durée des règles |
| `POST /players` `{pseudo}` | – (5/min/IP) | crée un joueur → `{playerId, pseudo, secret}` (secret renvoyé **une seule fois**) ; 409 `pseudo_taken` |
| `POST /runs` | Bearer | émet `{runId, seed, rulesVersion, durationMs}` ; ≥ 3 s entre deux émissions par joueur ; l'ancienne manche en cours expire |
| `POST /runs/:id/submit` `{taps}` | Bearer | rejoue, **recalcule le score**, met à jour le record (max) → `{score, correct, wrong, best, rank}` |
| `GET /leaderboard?limit=` | – | top 50 : `{rank, pseudo, best}` (rien d'autre) ; `limit` = entier 1–50, sinon `400 invalid_limit` |
| `GET /me` | Bearer | `{pseudo, best, rank}` |

Authentification : `Authorization: Bearer <playerId>.<secret>` ; le serveur ne stocke que `SHA-256(secret)`
(secret à 256 bits aléatoires), comparaison à temps constant.

## Validation serveur et invariants
- Score **jamais lu du client** (un champ `score` est refusé) : rejeu du journal sur la graine émise.
- **Ordre de verrouillage commun** `joueur → manche` pour `/runs` et `/submit` (évite l'interblocage Postgres 40P01 entre une émission et le premier record d'une soumission) ; couvert par des tests de régression.
- Une manche = une soumission : verrou de ligne (`SELECT … FOR UPDATE`) dans une transaction ; deux
  soumissions simultanées → une seule réussit, l'autre 409 (testé). Une manche rejetée ou expirée est consommée.
- **Fenêtre courte** : soumission ≤ 10 s + 5 s après l'émission, sinon 410. Un journal ne peut pas
  contenir un tap postérieur au temps écoulé côté serveur (+1 s) : pas de journal précalculé soumis tout de suite.
- Record : `INSERT … ON CONFLICT DO UPDATE … WHERE EXCLUDED.best > best_scores.best` (règle du maximum,
  atomique). Égalité : le plus ancien passe devant, puis l'identifiant interne (même ordre partout : classement, `/me`, soumission).
- Doublons : pseudo unique **insensible à la casse** (contrainte `UNIQUE` sur `pseudo_key`, course gérée).
- Entrées : corps ≤ 16 Ko, JSON strict (champs inconnus refusés), pseudo `[A-Za-z0-9_-]{3,16}`
  (ASCII : pas d'homoglyphes), quelques pseudos réservés.
- Débit : par IP en mémoire (inscription 5/min, manches 30/min, soumissions 30/min, lectures 120/min)
  + limite par joueur **en base** (≥ 3 s entre manches, valable multi-instances).
- Séparation des données : table `players.secret_hash` jamais exposée ; l'API publique ne renvoie ni
  identifiant ni secret ; erreurs internes → `internal_error` sans détail, secrets jamais journalisés.

## Limites (à lire avant de communiquer sur le classement)
- **Journaux synthétiques** : le serveur vérifie la cohérence (graine, bornes, rythme humain, temps
  écoulé, rejeu) mais **ne peut pas distinguer un humain d'un script** qui lit la graine émise et
  produit un journal plausible (≥ 30 ms entre taps, bonne séquence) : plafond théorique ≈ 333 points.
  Sans compte ni preuve d'humain, on réduit la triche, on ne l'élimine pas. Pistes : plafond de
  plausibilité/rythme (variance des intervalles), CAPTCHA/attestation d'appareil (App Attest/Play
  Integrity), modération, suppression de lignes.
- Pseudo sans compte : le secret est lié à l'appareil. **Perte de l'appli/données = perte du pseudo**
  (pas de récupération, pas de multi-appareil) ; un pseudo n'est pas libéré automatiquement.
- Limiteur de débit en mémoire : par instance (une seule instance prévue) ; derrière un proxy, l'IP
  vient de `X-Forwarded-For` seulement si `TRUST_PROXY=1`.
- **Stockage du secret** : iOS Keychain / Android Keystore via `expo-secure-store` ; **web : `localStorage`**
  (pas de stockage sécurisé, lisible par tout script de la même origine).
- Pas de file différée : une manche dont l'envoi échoue (réseau coupé, fenêtre dépassée) n'est pas
  classée ; le record local classé (`ranked-v1`) est quand même mémorisé.
- Pas de modération (pseudos injurieux), pas de classement par jour/semaine, pas de suppression de compte (RGPD : à prévoir).
- Non vérifié : appareil iOS/Android réels, SecureStore natif, HTTPS réel, build Docker (pas d'accès au démon ici).

## Configuration
- App : `EXPO_PUBLIC_API_URL` (voir `.env.example`). Absente = classement désactivé. Compilée dans le bundle :
  `expo start --clear` / nouvel export après changement.
- API : `DATABASE_URL` (requis), `PORT`, `CORS_ORIGINS`, `TRUST_PROXY` (voir `server/.env.example`).

## Développer et tester (sans rien installer ni déployer)
```bash
cd server && npm ci
npm test            # démarre un vrai Postgres embarqué jetable (aucune installation), 39 tests
npm run typecheck
npm run dev:disposable   # API sur :8787 avec Postgres jetable, pour le client (CORS_ORIGINS=… si besoin)
# puis, à la racine : EXPO_PUBLIC_API_URL=http://localhost:8787 npx expo start --web
```
Variante Docker : `export MQ_TEST_PASSWORD=$(openssl rand -hex 12)`, `docker compose -f docker-compose.test.yml up -d`, puis `TEST_DATABASE_URL=postgres://mq:$MQ_TEST_PASSWORD@127.0.0.1:54329/mq_test npm test`.
(`embedded-postgres` n'existe qu'en pré-version ; il ne sert qu'aux tests/dev, pas à l'image de prod.)

## Futur déploiement Dokploy (NON fait ici : aucun service créé, aucun DNS, aucun secret)
1. Choisir un **domaine HTTPS** pour l'API (nécessaire pour iOS/Android ; `traefik.me` est en HTTP seulement) et créer l'enregistrement DNS.
2. Dokploy → nouveau projet → **Compose** depuis ce dépôt, fichier `server/docker-compose.dokploy.yml`
   (le contexte de build est la racine du dépôt). Variables : `POSTGRES_PASSWORD` (généré, secret, **compatible URL** — ex. `openssl rand -hex 24` — car inséré tel quel dans `DATABASE_URL`),
   `CORS_ORIGINS` (origine du site web si publié), `TRUST_PROXY=1` déjà fixé.
   Alternative : application Dockerfile `server/Dockerfile` (context path `.`) + base Postgres gérée par Dokploy,
   `DATABASE_URL` pointant sur son hôte interne.
3. Domaine → service `api`, port 8787, HTTPS/Let's Encrypt (avec Compose : redirection HTTP→HTTPS à ajouter explicitement, voir le guide de durcissement Dokploy).
4. **Sauvegardes Postgres** : planification vers une destination S3 dans Dokploy (à configurer, non confirmée).
5. Les migrations s'appliquent au démarrage (verrou consultatif) ; vérifier `GET /health` et `GET /rules`.
6. Compiler les builds de l'appli avec `EXPO_PUBLIC_API_URL=https://<domaine>` (ex. variable de profil EAS).
