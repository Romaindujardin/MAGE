// Isolation du stockage local par profil.
//
// Les données locales ne doivent jamais être lues ou écrites sans profil
// explicite : les anciennes clés globales et les valeurs par défaut « Romain »
// mélangeaient les profils et provoquaient des fuites entre comptes.

const PROFILE_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const requireProfile = (
  userId: string | null | undefined,
  scope = "ces données",
): string => {
  const profile = String(userId ?? "").trim();
  if (!PROFILE_KEY_PATTERN.test(profile)) {
    throw new Error(`Profil requis pour accéder à ${scope}.`);
  }
  return profile;
};

/**
 * File d'écriture sérialisée par profil : les sauvegardes locales et les
 * synchronisations serveur d'un même profil s'exécutent dans l'ordre, jamais en
 * parallèle. Une erreur de tâche est journalisée sans bloquer la file.
 */
type WriteQueue = ((
  userId: string,
  task: () => Promise<unknown> | unknown,
) => Promise<void>) & {
  flush: () => Promise<void>;
};

export const createWriteQueue = (): WriteQueue => {
  const queues = new Map<string, Promise<void>>();
  const enqueue = (
    userId: string,
    task: () => Promise<unknown> | unknown,
  ): Promise<void> => {
    const key = String(userId);
    const previous = queues.get(key) || Promise.resolve();
    const run = async () => {
      try {
        await task();
      } catch (error) {
        console.warn("Synchronisation serveur échouée :", error);
      }
    };
    const next = previous.then(run, run);
    queues.set(key, next);
    void next.then(() => {
      if (queues.get(key) === next) queues.delete(key);
    });
    return next;
  };
  const flush = async () => {
    while (queues.size > 0) {
      await Promise.all(Array.from(queues.values()));
    }
  };
  return Object.assign(enqueue, { flush });
};
