type FlagStorage = Pick<Storage, "getItem" | "setItem">;

function browserStorage(): FlagStorage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * A boolean kept in this browser under one key, with the same fallback
 * when storage is blocked: set for the page alone until it reloads.
 */
export function browserFlag(key: string, value: string) {
  let setHere = false;
  const isSet = (
    storage: FlagStorage | undefined = browserStorage(),
  ): boolean => {
    if (setHere) return true;
    try {
      return storage?.getItem(key) === value;
    } catch {
      return false;
    }
  };
  const set = (storage: FlagStorage | undefined = browserStorage()): void => {
    setHere = true;
    try {
      storage?.setItem(key, value);
    } catch {
      // Storage can be blocked: the flag stays set until the page reloads.
    }
  };
  return { isSet, set };
}
