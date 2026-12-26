// Imported first. Some browsers refuse localStorage (private windows, embedded pages). The
// settings then last until you close the page instead of breaking the app.
function works(name: "localStorage" | "sessionStorage"): boolean {
    try {
        window[name].setItem("coach-test", "1");
        window[name].removeItem("coach-test");
        return true;
    } catch {
        return false;
    }
}

function memoryStorage(): Storage {
    const map = new Map<string, string>();
    return {
        get length() {
            return map.size;
        },
        key: (i) => [...map.keys()][i] ?? null,
        getItem: (k) => map.get(k) ?? null,
        setItem: (k, v) => void map.set(k, String(v)),
        removeItem: (k) => void map.delete(k),
        clear: () => map.clear(),
    };
}

for (const name of ["localStorage", "sessionStorage"] as const)
    if (!works(name))
        Object.defineProperty(window, name, { value: memoryStorage(), configurable: true });

export {};
