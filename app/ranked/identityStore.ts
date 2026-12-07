import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Identité locale du joueur (sans compte).
 *  - partie publique (identifiant + pseudo) : AsyncStorage ;
 *  - secret d'appareil : Keychain (iOS) / Keystore (Android) via expo-secure-store.
 *    Sur le web il n'existe pas de stockage sécurisé : le secret est dans localStorage
 *    (lisible par tout script de la même origine) — limite documentée dans docs/classement.md.
 */
export type Identity = { playerId: string; pseudo: string; secret: string };

const PUBLIC_KEY = 'mq_ranked_identity';
const SECRET_KEY = 'mq_ranked_secret';

const useSecureStore = Platform.OS !== 'web';

async function readSecret(): Promise<string | null> {
  return useSecureStore ? SecureStore.getItemAsync(SECRET_KEY) : AsyncStorage.getItem(SECRET_KEY);
}

async function writeSecret(secret: string): Promise<void> {
  if (useSecureStore) await SecureStore.setItemAsync(SECRET_KEY, secret);
  else await AsyncStorage.setItem(SECRET_KEY, secret);
}

export async function loadIdentity(): Promise<Identity | null> {
  try {
    const publicPart = await AsyncStorage.getItem(PUBLIC_KEY);
    const secret = await readSecret();
    if (!publicPart || !secret) return null;
    const parsed = JSON.parse(publicPart) as { playerId?: string; pseudo?: string };
    if (typeof parsed.playerId !== 'string' || typeof parsed.pseudo !== 'string') return null;
    return { playerId: parsed.playerId, pseudo: parsed.pseudo, secret };
  } catch {
    return null;
  }
}

export async function saveIdentity(identity: Identity): Promise<void> {
  await writeSecret(identity.secret);
  await AsyncStorage.setItem(
    PUBLIC_KEY,
    JSON.stringify({ playerId: identity.playerId, pseudo: identity.pseudo })
  );
}

export async function clearIdentity(): Promise<void> {
  await AsyncStorage.removeItem(PUBLIC_KEY);
  if (useSecureStore) await SecureStore.deleteItemAsync(SECRET_KEY);
  else await AsyncStorage.removeItem(SECRET_KEY);
}
