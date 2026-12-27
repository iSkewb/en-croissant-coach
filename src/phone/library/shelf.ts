// The book that comes with the app, and which topic its chapters belong to.
import type { BookChapter, StudyBook } from "./book";
import url from "./data/capablanca.json?url";
import type { Topic } from "./data";

export const CAPABLANCA = {
    id: "capablanca",
    title: "Chess Fundamentals",
    author: "José Raúl Capablanca",
    chapters: 47,
};

let cache: Promise<StudyBook> | null = null;
export function loadCapablanca(): Promise<StudyBook> {
    cache ??= fetch(url).then((r) => {
        if (!r.ok) throw new Error("The book could not be loaded. Try again in a moment.");
        return r.json() as Promise<StudyBook>;
    });
    cache.catch(() => {
        cache = null;
    });
    return cache;
}

const ENDGAME = /mate|pawn (promotion|ending)|cardinal|ending|opposition|passed pawn|queen/i;
const OPENING = /opening|centre$|traps|Ruy/i;
export function topicOf(book: string, c: BookChapter): Topic {
    if (book !== CAPABLANCA.id) return "My games";
    if (/^Game \d/.test(c.title)) return "Middlegame";
    if (/Chapter (II|V):/.test(c.part ?? "")) return "Endgames";
    if (OPENING.test(c.title)) return "Openings";
    if (/^Chapter I:/.test(c.part ?? "")) return ENDGAME.test(c.title) ? "Endgames" : "Tactics";
    return "Middlegame";
}
