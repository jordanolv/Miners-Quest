# Migration Expo SDK 53 → 58 (React 19.3, React Native 0.88, expo-router 58)

Faite palier par palier (54, 55, 56, 57, 58 : un commit chacun, doc officielle « upgrade one SDK at a time »).
Contrôles à chaque palier : `expo install --fix`/`--check`, `expo-doctor`, `tsc`, eslint, exports web/iOS/Android.

## Obstacles rencontrés (et réponses)
| Palier | Obstacle | Réponse |
|---|---|---|
| 54 | `expo install --fix` s'arrête sur ERESOLVE (`@types/react` trop ancien) ; `react-native-worklets` requis par reanimated 4 ; `babel-preset-expo` imbriqué sous `expo` donc introuvable par `babel.config.js` | `@types/react`/TypeScript mis à la version attendue, `react-native-worklets` et `babel-preset-expo` installés explicitement |
| 55 | aucun | – |
| 56 | `expo-router` incompatible avec `@react-navigation/*` en dépendance directe (non importé ici) ; TypeScript 6 refuse `baseUrl` ; Hermes V1 : régression mémoire de 56.0.24 (corrigée en 57.0.9+) | `@react-navigation/native` retiré ; palier traversé sans s'y arrêter |
| 57 | champ `splash` d'`app.json` refusé | remplacé par la config du plugin `expo-splash-screen` |
| 58 | ERESOLVE sur le peer optionnel `expo-symbols` avec l'ancien lockfile | lockfile régénéré (installation propre OK) |
| 58 | export web : tout fichier de `app/` est une **route** ; `app/data`, `app/ranked`, `app/utils` (modules sans composant) faisaient échouer le rendu statique | déplacés dans `src/` (alias `~/src/...`) |
| 58 | un `+html.tsx` personnalisé doit rendre `headNodes` et `bodyNodes` (contexte `useServerDocumentContext`) ; sans cela la page statique n'a **aucun `<script>`** et n'est jamais hydratée (boutons inertes, export « réussi ») | `+html.tsx` corrigé |
| 58 | TypeScript 6 / RN 0.88 : `baseUrl` retiré, type de ref du `Button` | `paths` relatifs, `ComponentRef<typeof TouchableOpacity>` |

`query-string` (contournement SDK 52/53) n'est **plus nécessaire** depuis SDK 58 : retiré (export web vérifié).
Sur le web, les routes sont chargées à la demande (chunks asynchrones) : hors ligne, un écran jamais ouvert
auparavant ne peut plus s'ouvrir (le jeu local reste jouable si son écran a déjà été chargé).

## Expo Go sur iPhone — théorie vs essai réel
D'après les pages officielles Expo (changelog SDK 58, « Expo Go and the App Store », install Expo Go) :
- SDK 58 : iOS **16.4+** minimum, Xcode 26.4+ pour compiler (iPhone récent requis côté OS).
- Expo Go de l'App Store **ne suit pas toujours** le dernier SDK (SDK 56 et 55 y ont été en retard) ; pour un SDK sans version
  App Store : `eas go` (build d'Expo Go vers **votre** TestFlight, nécessite un compte Apple Developer) ou TestFlight beta externe.
  Statut App Store de SDK 58 **non confirmé** à la date de cette PR.
- `npx expo start` + Expo Go SDK 58 : compatible en théorie (aucune dépendance native hors Expo Go : `expo-secure-store`,
  `@react-native-async-storage` fournis par Expo Go) ; **aucun essai réel n'a été fait** (pas d'iPhone, pas de compte).
