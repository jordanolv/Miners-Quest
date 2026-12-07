import { ApiError, NetworkError } from './api';

/** Message utilisateur (français) pour une erreur du classement. */
export function describeError(error: unknown): string {
  if (error instanceof NetworkError) {
    return 'Classement indisponible : réseau injoignable. Vous pouvez jouer hors classement.';
  }
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'pseudo_taken':
        return 'Ce pseudo est déjà pris.';
      case 'invalid_pseudo':
        return 'Pseudo invalide : 3 à 16 caractères (lettres, chiffres, _ ou -).';
      case 'pseudo_reserved':
        return 'Ce pseudo est réservé.';
      case 'rate_limited':
        return 'Trop de requêtes, réessayez dans quelques secondes.';
      case 'unauthorized':
        return 'Identité du joueur refusée par le serveur.';
      case 'submit_window_closed':
      case 'run_expired':
        return 'Manche expirée : le score n’a pas été enregistré.';
      default:
        return 'Le serveur a refusé le score de cette manche.';
    }
  }
  return 'Erreur inattendue.';
}
