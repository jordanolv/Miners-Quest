# Miners-Quest — consignes pour les agents

Petit jeu mobile iOS (Expo / React Native) : un bloc apparaît, le joueur touche le bon outil
(pioche, hache, pelle, houe) avant la fin du compte à rebours ; le meilleur score est stocké
sur l'appareil. Pas de version en production connue (pas de lien App Store).
Règles communes des workers : `/home/orca/orca-team/WORKER_RULES.md`.

## ⚠️ Où est le code
- `main` (branche par défaut) ne contient que le commit initial + ce fichier. **Tout le code de
  l'app est sur `dev`** (dernier commit : 2024-11-22). `authentication` est une ancienne branche
  déjà incluse dans `dev` : l'ignorer.
- Pour travailler sur l'app : partir de `origin/dev` (`git switch -c <branche> origin/dev`) et
  ouvrir la PR vers `dev`, sauf consigne contraire de la spec.

## Stack (branche `dev`)
- Expo SDK 51 (`expo ~51.0.8`), React Native 0.74.1, React 18.2, TypeScript ~5.3 (`strict`).
- Navigation : expo-router 3.5 (routes = fichiers de `app/`, `typedRoutes` activé).
- Stockage : `@react-native-async-storage/async-storage` (scores). Aucun backend, aucune API,
  aucune variable d'environnement.
- ESLint (`eslint-config-universe/native`) + Prettier. Pas de tests unitaires.
- Builds natifs : EAS (`eas.json` : profils `development`, `preview`, `production`),
  bundle iOS `com.jordan.olv.minersquest`, compte Expo `jordan.olv`.

## Structure (branche `dev`)
- `app/_layout.tsx` : `Stack` expo-router. `app/index.tsx` : accueil (bouton « Jouer », meilleur score).
- `app/screens/GameScreen.tsx` : toute la logique du jeu (blocs, outils, score, game over).
- `app/data/bloc.js`, `app/data/tools.js` : définition des blocs / outils (`toolsId` relie un bloc
  à son outil) et leurs images (`require`).
- `app/utils/scoreManager.tsx` : `saveScore` / `getScores` (AsyncStorage, clé `game_scores`).
- `components/` : `Button`, `Container`, `Countdown` (+ `EditScreenInfo`, `ScreenContent` du template).
- `assets/` : icônes, splash, fond `bg.jpg`, `bloc/` et `tools/` (images du jeu).
- Racine : `app.json` (config Expo), `eas.json`, `metro.config.js`, `babel.config.js`,
  `prettier.config.js`, `.idea/` (config JetBrains versionnée, ne pas y toucher).

## Conventions
- Interface en **français** pour les nouveaux textes (l'existant mélange : « Jouer »,
  « Meilleur Score » / « Score », « Best », « Game Over », « Restart »). Ne pas traduire l'existant
  sans que la spec le demande.
- Composants fonctionnels + hooks, styles via `StyleSheet.create` en bas de fichier.
- Alias `~/` → racine du dépôt (ex. `~/components/Button`, `~/app/data/tools`).
- Prettier : 100 colonnes, 2 espaces, guillemets simples, `trailingComma: es5`.
- Commits en français, conventional commits (`feat:`, `fix:`, `docs:`, `chore:`). L'historique
  existant est en anglais libre : ne pas le reproduire.

## Commandes (à lancer sur un checkout de `dev`)
- Installer : `npm ci --no-audit --no-fund --prefer-offline` (~25 s). Utiliser **npm** :
  `pnpm-lock.yaml` est périmé ; l'avertissement npm `Unknown project config "node-linker"`
  (venant de `.npmrc`) est sans effet.
- Dev : `npx expo start --port <port libre>` (voir « Lancer le jeu » ci-dessous).
- **Vérification obligatoire avant PR** — une commande à la fois, et avant **chacune**
  `free -m` (colonne `available` ≥ 1 536 Mio) et `df -h /` (< 85 %), sinon s'arrêter et prévenir :
  ```
  npx tsc --noEmit
  npx eslint "**/*.{js,jsx,ts,tsx}"
  npx prettier -c "**/*.{js,jsx,ts,tsx,json}"
  CI=1 npx expo export --platform ios --output-dir "$(mktemp -d)"
  ```
  État de référence de `dev` (vérifié le 2026-12-06), à ne pas aggraver :
  - `tsc` : **1 erreur existante**, `app/screens/GameScreen.tsx:137` (`Image source` typé `string`).
  - `eslint` : 0 erreur, 4 avertissements (`app/index.tsx`).
  - `prettier -c` : échoue sur **`app.json`** uniquement. Donc `npm run lint` (eslint && prettier)
    sort en erreur tant que ce n'est pas corrigé.
  - `expo export` iOS : OK (~30 s, bundle Hermes ~2,1 Mo). Sans `--output-dir`, il écrit `dist/`.

## Lancer le jeu
- **Expo Go (App Store) ne lit que le dernier SDK Expo** : en SDK 51, le projet ne s'ouvrira pas
  dans Expo Go. Deux voies : build de développement EAS (`expo-dev-client` est déjà installé,
  profil `development`), puis `npx expo start --tunnel` ; ou montée de SDK
  (`npx expo install expo@latest --fix`), à ne faire que si la spec le demande.
- Commandes `expo`/`eas` : préfixer par `EXPO_TOKEN=$(cat ~/.expo-token)` (jamais afficher le jeton).
  Sur le VPS, ne pas mettre `CI=1` pour un vrai test (désactive le rechargement à chaud).
- Lancer tout serveur Metro sous `timeout`, noter son PID et l'arrêter en fin de tâche.

## Git et déploiement
- Branche de base de travail : `dev` (voir plus haut). `main` = branche par défaut GitHub.
- Aucune CI (pas de `.github/workflows`), aucun déploiement automatique : un merge ne publie rien.
  Une publication passe par un build EAS + soumission TestFlight/App Store, **sur demande
  explicite de Jordan uniquement**.
- Ne jamais commiter : `node_modules/`, `.expo/`, `dist/`, `web-build/`, `ios/`, `android/`
  (générés par `expo prebuild`/`run:ios`), `expo-env.d.ts`, ni clés (`*.p8`, `*.p12`, `*.key`,
  `*.mobileprovision`, `*.jks`). `package-lock.json` est listé dans `.gitignore` **mais versionné** :
  le garder à jour si les dépendances changent.

## Pièges connus
- `README.md` et `main` ne reflètent pas le code : se fier à `dev`.
- Le mode de jeu est codé en dur (`'test'` dans `saveScore`/`getScores`).
- Aucune machine macOS : pas de simulateur iOS ni de `expo run:ios` sur le VPS ; seuls le bundle
  JS et les builds EAS (cloud) sont vérifiables d'ici.
