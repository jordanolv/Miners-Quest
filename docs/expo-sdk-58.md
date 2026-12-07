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

## Expo Go sur iPhone — disponibilité, compatibilité théorique, essai réel
**Disponibilité (vérifiée par la revue indépendante, App Store France)** : la fiche officielle
[Expo Go sur l'App Store](https://apps.apple.com/fr/app/expo-go/id982107779) affichait, au jour de la revue,
la version **58.0.8** ; son historique indique que **58.0.5 ajoute la prise en charge du SDK 58**. La fiche requiert
**iOS 16.4 ou ultérieur**, ce qui correspond à l'exigence du SDK 58
([référence SDK 58](https://docs.expo.dev/versions/v58.0.0/)). Une version compatible est donc publique sur le Store ;
`eas go` / TestFlight ne sont qu'une alternative (version ciblée ou bêta ; abonnement Apple Developer Program requis).
Cette disponibilité est indépendante de ce projet : c'est une vérification de la fiche, pas un essai.

**Compatibilité théorique** : `expo-secure-store` et `@react-native-async-storage/async-storage` font partie d'Expo Go
([SecureStore](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/),
[AsyncStorage](https://docs.expo.dev/versions/v58.0.0/sdk/async-storage/)) ; aucune dépendance native hors Expo Go.

**Essai sur appareil : aucun.** Ni iPhone, ni installation TestFlight, ni build EAS. Les exports iOS/Android ne produisent que
des bundles Hermes : ils ne vérifient ni la compilation native ni la lecture de données existantes par SecureStore/AsyncStorage
sur appareil.

### Étapes pour un essai sur iPhone (à faire par Jordan)
1. Sur l'iPhone (iOS ≥ 16.4), installer ou mettre à jour **Expo Go ≥ 58.0.5** depuis l'App Store ; ouvrir Expo Go et se connecter
   avec le **même compte Expo** que dans la CLI
   ([guide](https://docs.expo.dev/get-started/set-up-your-environment/?device=physical&mode=expo-go&platform=ios)).
2. Sur l'ordinateur : `npm ci` puis `npx expo start` (iPhone et ordinateur sur le même réseau, ou `--tunnel`), scanner le QR code
   avec l'appareil photo.
3. Vérifier : accueil, **Jouer**, une manche jusqu'au Game Over, **Restart** (le compte repart à 10), record affiché à l'accueil
   au retour, fermeture/réouverture de l'appli (le record local est conservé).
4. Classement (optionnel) : lancer l'API de test (`cd server && npm ci && npm run dev:disposable`) et démarrer l'appli avec
   `EXPO_PUBLIC_API_URL=http://<IP-du-Mac-ou-PC>:8787 npx expo start --clear` (HTTP en clair sur le réseau local : à valider dans
   Expo Go ; sinon utiliser un tunnel HTTPS) ; créer un pseudo, jouer une manche classée, vérifier rang et Classement, puis couper
   le réseau pour vérifier le message « Classement indisponible » et « Jouer hors classement ».
5. Noter tout écart (clavier, zones tactiles, SecureStore) : seuls ces essais valident le natif.
