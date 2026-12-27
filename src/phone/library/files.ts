// Your own books. A file is kept on the device you added it on and, when the page runs inside
// Claude, in your private copy of this app as well, so your other devices can open it.
type Assets = {
    upload(blob: Blob, options?: { type?: string }): Promise<{ id: string }>;
    delete(id: string): Promise<unknown>;
};
type ClaudeApi = { use(name: string): Promise<unknown> };

/** The largest file the account copy takes. */
export const MAX_SHARED = 32 * 1024 * 1024;

let db: Promise<IDBDatabase> | null = null;
const open = () =>
    (db ??= new Promise((ok, fail) => {
        const r = indexedDB.open("coach-files", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("files");
        r.onsuccess = () => ok(r.result);
        r.onerror = () => fail(r.error);
    }));

async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) {
    const request = f((await open()).transaction("files", mode).objectStore("files"));
    return new Promise<T>((ok, fail) => {
        request.onsuccess = () => ok(request.result);
        request.onerror = () => fail(request.error);
    });
}

async function assets(): Promise<Assets | null> {
    const claude = (window as { claude?: ClaudeApi }).claude;
    return ((await claude?.use("assets").catch(() => null)) as Assets | null) ?? null;
}

export type Saved = { asset: string | null; problem: string | null };

export async function saveFile(id: string, data: ArrayBuffer, type: string): Promise<Saved> {
    const local = await run("readwrite", (s) => s.put(data, id)).then(
        () => true,
        () => false,
    );
    const store = await assets();
    let problem = "Your other devices can't open it, because this page can't reach your account.";
    if (data.byteLength > MAX_SHARED)
        problem = "It is over 32 MB, so it stays on this device only.";
    else if (store)
        try {
            const { id: asset } = await store.upload(new Blob([data], { type }), { type });
            return { asset, problem: null };
        } catch (e) {
            const why = (e as { message?: string }).message;
            problem = `It is on this device only: ${why ?? "the upload failed."}`;
        }
    if (!local)
        throw new Error("This device has no room for the file, and it could not be uploaded.");
    return { asset: null, problem };
}

export async function loadFile(id: string, asset: string | null): Promise<ArrayBuffer> {
    const local = await run<ArrayBuffer | undefined>("readonly", (s) => s.get(id)).catch(
        () => undefined,
    );
    if (local) return local;
    if (!asset) throw new Error("This book is only on the device you added it on.");
    const r = await fetch(`/_blob/${asset}`);
    if (!r.ok) throw new Error("The book could not be downloaded. Try again in a moment.");
    const data = await r.arrayBuffer();
    await run("readwrite", (s) => s.put(data, id)).catch(() => {});
    return data;
}

export async function deleteFile(id: string, asset: string | null) {
    await run("readwrite", (s) => s.delete(id)).catch(() => {});
    if (asset) await (await assets())?.delete(asset);
}
