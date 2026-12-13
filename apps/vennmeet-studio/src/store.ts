// The only things the studio keeps in the browser between visits. Nothing else may be written: the teacher's
// materials, the chat and the lesson stay in the page's memory and are gone when the tab closes (publishers'
// content is the legal line). store.test.ts checks this list; the smoke test checks the browser's storage.
//
//   vm-lang          the site's language choice, shared with the other pages ("cs" or "en")
//   vm-studio-key    the teacher's VennMeet key (sent to the relay as Bearer)
//   vm-studio-ai     the AI choice: VennMeet AI, or the teacher's own provider, model and key (that key goes only to
//                    the provider, from this browser)

export const STORE_KEYS = ["vm-lang", "vm-studio-key", "vm-studio-ai"] as const;
export type StoreKey = (typeof STORE_KEYS)[number];

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function allowed(key: string): asserts key is StoreKey {
  if (!(STORE_KEYS as readonly string[]).includes(key)) throw new Error(`The studio doesn't keep "${key}" in the browser.`);
}

export function makeStore(storage: () => KeyValueStorage | null) {
  return {
    get(key: StoreKey): string | null {
      allowed(key);
      try {
        return storage()?.getItem(key) ?? null;
      } catch {
        return null; // storage switched off: nothing is kept, the studio still works
      }
    },
    set(key: StoreKey, value: string): void {
      allowed(key);
      try {
        storage()?.setItem(key, value);
      } catch {
        // as above
      }
    },
    remove(key: StoreKey): void {
      allowed(key);
      try {
        storage()?.removeItem(key);
      } catch {
        // as above
      }
    },
  };
}

export const store = makeStore(() => (typeof localStorage === "undefined" ? null : localStorage));
