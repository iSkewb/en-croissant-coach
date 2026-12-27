// Your progress on the phone. Everything is kept in memory while the app is open, saved on the
// phone (IndexedDB), and, when the page runs inside Claude, saved to your account as well, so
// it survives a lost phone and shows up on your other devices.
//
// Data is grouped in documents of rows: "lessons", "marks", "lines", "cards", and one "log-<day>"
// per day you train. Rows are merged one by one, so two devices don't overwrite each other.

export type Row = Record<string, unknown>;
type Rows = Record<string, Row>;

/** A deleted row stays as a marker, or another device would bring it back. */
const DELETED = { deleted: true };

export type LogKind = "puzzle" | "opening" | "endgame" | "lesson" | "round";
export type LogEntry<T> = T & { kind: LogKind; at: string };

export type SaveState = "connecting" | "account" | "phone";

/** The part of Claude's page storage that we use. */
type Snapshot = {
    docs: { id: string; data(): { rows?: Rows } | undefined }[];
    metadata: { fromCache: boolean };
};
type RemoteDoc = {
    set(data: { rows: Rows }): Promise<void>;
    update(data: { rows: Rows }): Promise<void>;
};
export type Remote = {
    onSnapshot(next: (s: Snapshot) => void, error: (e: unknown) => void): () => void;
    doc(id: string): RemoteDoc;
};
/** Where rows are kept on the phone itself. */
export type Local = {
    load(): Promise<[string, Rows][]>;
    save(doc: string, rows: Rows): Promise<void>;
};

const PENDING = "_pending";
const RETRY_MS = 20_000;

export class Store {
    private docs = new Map<string, Rows>();
    /** Rows that have not reached your account yet, as document → row keys. */
    private pending = new Map<string, Set<string>>();
    private remote: Remote | null = null;
    private remoteDocs = new Set<string>();
    private flushing = false;
    private retry: ReturnType<typeof setTimeout> | undefined;
    private listeners = new Set<() => void>();
    state: SaveState = "connecting";
    /** Goes up with every change, for screens that show what is stored. */
    version = 0;

    constructor(private local: Local) {}

    async open(): Promise<void> {
        try {
            for (const [doc, rows] of await this.local.load()) {
                if (doc !== PENDING) this.docs.set(doc, rows);
                else
                    for (const [d, keys] of Object.entries(rows))
                        this.pending.set(d, new Set(Object.keys(keys)));
            }
        } catch {
            // No storage on this phone: the account copy still works.
        }
    }

    /** Resolves when your account's data has arrived. Without an account copy, pass null. */
    connect(remote: Remote | null): Promise<void> {
        if (!remote) {
            this.setState("phone");
            return Promise.resolve();
        }
        return new Promise((done) => {
            remote.onSnapshot(
                (snap) => {
                    for (const d of snap.docs) this.merge(d.id, d.data()?.rows ?? {});
                    if (snap.metadata.fromCache) return;
                    for (const d of snap.docs) this.remoteDocs.add(d.id);
                    if (!this.remote) {
                        this.remote = remote;
                        // Training done before the account copy existed goes up as well.
                        for (const [doc, rows] of this.docs)
                            if (!this.remoteDocs.has(doc))
                                for (const key of Object.keys(rows)) this.markPending(doc, key);
                        void this.flush();
                    }
                    done();
                },
                () => {
                    this.remote = null;
                    this.setState("phone");
                    done();
                },
            );
        });
    }

    private merge(doc: string, incoming: Rows) {
        const rows = this.docs.get(doc) ?? {};
        const waiting = this.pending.get(doc);
        for (const [key, row] of Object.entries(incoming)) if (!waiting?.has(key)) rows[key] = row;
        this.docs.set(doc, rows);
        void this.local.save(doc, rows).catch(() => {});
        this.changed();
    }

    private markPending(doc: string, key: string) {
        const keys = this.pending.get(doc) ?? new Set();
        keys.add(key);
        this.pending.set(doc, keys);
    }

    private savePending() {
        const rows = Object.fromEntries(
            [...this.pending].map(([d, keys]) => [
                d,
                Object.fromEntries([...keys].map((k) => [k, 1])),
            ]),
        );
        return this.local.save(PENDING, rows).catch(() => {});
    }

    docNames(): string[] {
        return [...this.docs.keys()];
    }

    rows<T>(doc: string): T[] {
        return Object.values(this.docs.get(doc) ?? {}).filter((r) => !r.deleted) as T[];
    }

    get<T>(doc: string, key: string): T | undefined {
        const row = this.docs.get(doc)?.[safeKey(key)];
        return row && !row.deleted ? (row as T) : undefined;
    }

    async put(doc: string, key: string, row: Row | null): Promise<void> {
        const k = safeKey(key);
        const rows = this.docs.get(doc) ?? {};
        rows[k] = row ?? DELETED;
        this.docs.set(doc, rows);
        this.markPending(doc, k);
        this.changed();
        await this.local.save(doc, rows).catch(() => {});
        await this.savePending();
        void this.flush();
    }

    log(kind: LogKind, entry: Row, now = new Date()): Promise<void> {
        const at = now.toISOString();
        const key = `${at}-${Math.random().toString(36).slice(2, 8)}`;
        return this.put(`log-${at.slice(0, 10)}`, key, { ...entry, kind, at });
    }

    /** Everything logged of one kind, oldest first. */
    logged<T>(kind: LogKind): LogEntry<T>[] {
        return [...this.docs.keys()]
            .filter((d) => d.startsWith("log-"))
            .flatMap((d) => this.rows<LogEntry<T>>(d))
            .filter((e) => e.kind === kind)
            .sort((a, b) => a.at.localeCompare(b.at));
    }

    /** Send what is waiting to your account, one document at a time. */
    async flush(): Promise<void> {
        if (!this.remote || this.flushing) return;
        this.flushing = true;
        clearTimeout(this.retry);
        try {
            for (let next = first(this.pending); next; next = first(this.pending)) {
                const [doc, keys] = next;
                const sent = [...keys];
                const all = this.docs.get(doc) ?? {};
                const rows = Object.fromEntries(sent.map((k) => [k, { ...all[k] }]));
                const was = new Map(sent.map((k) => [k, all[k]]));
                if (this.remoteDocs.has(doc)) await this.remote.doc(doc).update({ rows });
                else await this.remote.doc(doc).set({ rows });
                this.remoteDocs.add(doc);
                // A row that changed while it was being sent has to go again.
                for (const k of sent) if (all[k] === was.get(k)) keys.delete(k);
                if (keys.size === 0) this.pending.delete(doc);
                await this.savePending();
            }
            this.setState("account");
        } catch {
            this.setState("phone");
            this.retry = setTimeout(() => void this.flush(), RETRY_MS);
        } finally {
            this.flushing = false;
        }
    }

    subscribe = (f: () => void) => {
        this.listeners.add(f);
        return () => void this.listeners.delete(f);
    };

    private setState(s: SaveState) {
        if (s === this.state) return;
        this.state = s;
        this.changed();
    }

    private changed() {
        this.version++;
        for (const f of this.listeners) f();
    }
}

const first = <K, V>(m: Map<K, V>): [K, V] | undefined => m.entries().next().value;

/** Row keys hold plain characters only; the row itself keeps the original values. */
const safeKey = (key: string) => key.replace(/[^\w-]/g, "_");

/** IndexedDB with one record per document. */
export function phoneStorage(): Local {
    let db: Promise<IDBDatabase> | null = null;
    const open = () =>
        (db ??= new Promise((ok, fail) => {
            const r = indexedDB.open("coach", 1);
            r.onupgradeneeded = () => r.result.createObjectStore("docs");
            r.onsuccess = () => ok(r.result);
            r.onerror = () => fail(r.error);
        }));
    return {
        async load() {
            const store = (await open()).transaction("docs").objectStore("docs");
            const wait = <T>(r: IDBRequest<T>) =>
                new Promise<T>((ok, fail) => {
                    r.onsuccess = () => ok(r.result);
                    r.onerror = () => fail(r.error);
                });
            const [keys, values] = await Promise.all([
                wait(store.getAllKeys()),
                wait(store.getAll() as IDBRequest<Rows[]>),
            ]);
            return keys.map((k, i) => [String(k), values[i]]);
        },
        async save(doc, rows) {
            const tx = (await open()).transaction("docs", "readwrite");
            tx.objectStore("docs").put(rows, doc);
            await new Promise<void>((ok, fail) => {
                tx.oncomplete = () => ok();
                tx.onerror = () => fail(tx.error);
            });
        },
    };
}

type ClaudeApi = { use(name: string): Promise<unknown> };

/** Claude's storage for the signed-in person, or null when the page runs anywhere else. */
export async function claudeRemote(): Promise<Remote | null> {
    const claude = (window as { claude?: ClaudeApi }).claude;
    if (!claude?.use) return null;
    const [db, user] = (await Promise.all([claude.use("db"), claude.use("user")])) as [
        { collection(path: string): Remote } | null,
        { id(): Promise<string | null> } | null,
    ];
    const id = await user?.id();
    // This path is private to you, even on a page that is shared.
    return db && id ? db.collection(`data/users/${id}`) : null;
}

export const store = new Store(phoneStorage());
