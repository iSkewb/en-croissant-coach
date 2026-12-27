// Your books, where you are in them, and your notebook, all kept in the same store as the rest
// of your progress.
import { useSyncExternalStore } from "react";
import { type Row, store } from "../store";
import type { FoundPosition } from "./claude";

export const TOPICS = [
    "Openings",
    "Tactics",
    "Middlegame",
    "Endgames",
    "My games",
    "General",
] as const;
export type Topic = (typeof TOPICS)[number];

export type OwnBook = {
    id: string;
    kind: "pdf" | "pgn";
    title: string;
    asset: string | null;
    added: string;
};
export type Reading = {
    id: string;
    /** Chapter of a playable book, page of a PDF. */
    at: number;
    /** "Pawn endings" or "page 12". */
    label: string;
    title: string;
    of: number;
    done: number[];
    when: string;
};
/** Where a note came from, so that it can take you back there. */
export type Source = { book: string; at: number; label: string };
export type Note = {
    id: string;
    title: string;
    text: string;
    topic: Topic;
    fen: string | null;
    side: "white" | "black";
    /** The move to find when the position comes up for review, UCI. */
    answer: string | null;
    source: Source | null;
    created: string;
    /** Clean solves in a row, and the day of the next review. */
    level: number;
    due: string | null;
};

/** Redraws when anything in the store changes. */
export const useStore = () => useSyncExternalStore(store.subscribe, () => store.version);

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
export const day = (d = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const ownBooks = () =>
    store.rows<OwnBook>("library").sort((a, b) => b.added.localeCompare(a.added));
export const saveBook = (b: OwnBook) => store.put("library", b.id, b as unknown as Row);
export const removeBook = async (id: string) => {
    await store.put("library", id, null);
    await store.put("reading", id, null);
};

export const readings = () =>
    store.rows<Reading>("reading").sort((a, b) => b.when.localeCompare(a.when));
export const reading = (id: string) => store.get<Reading>("reading", id);
export const saveReading = (r: Omit<Reading, "when">) =>
    store.put("reading", r.id, { ...r, when: new Date().toISOString() });

/** Diagrams found on a page of your own book, so that a page is read only once. */
export const pagePositions = (book: string, page: number) =>
    store.get<{ items: FoundPosition[] }>(`pos-${book}`, String(page))?.items ?? [];
export const savePagePositions = (book: string, page: number, items: FoundPosition[]) =>
    store.put(`pos-${book}`, String(page), { items });

/** One document per month: documents have a size limit, and a notebook keeps growing. */
const noteDoc = (created: string) => `notes-${created.slice(0, 7)}`;
export const notes = () =>
    store
        .docNames()
        .filter((d) => d.startsWith("notes-"))
        .flatMap((d) => store.rows<Note>(d))
        .sort((a, b) => b.created.localeCompare(a.created));
export const saveNote = (n: Note) => store.put(noteDoc(n.created), n.id, n as unknown as Row);
export const removeNote = (n: Note) => store.put(noteDoc(n.created), n.id, null);

export const STEPS = [1, 3, 7, 16, 35, 90];
export const dueNotes = (today = day()) =>
    notes().filter((n) => n.fen && n.answer && n.due !== null && n.due <= today);

/** After a review: solved moves it further away, a miss starts it again tomorrow. */
export function reviewed(n: Note, solved: boolean, now = new Date()): Note {
    const level = solved ? n.level + 1 : 0;
    const next = new Date(now);
    next.setDate(next.getDate() + STEPS[Math.min(solved ? n.level : 0, STEPS.length - 1)]);
    return { ...n, level, due: day(next) };
}
