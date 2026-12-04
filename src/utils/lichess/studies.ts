// Lichess study API (build 12): Coach creates your private studies and adds chapters to them.
// Endpoints: https://lichess.org/api#tag/Studies (checked Dec 2026).
// Lichess asks API clients to send one request at a time and to wait a full minute after a 429.
import { fetch } from "@tauri-apps/plugin-http";
import { apiHeaders } from "@/utils/http";

const BASE = "https://lichess.org";

/** The saved Lichess login is missing, expired, or lacks the study scopes. */
export class LichessAuthError extends Error {}

export type StudyChapterRef = { id: string; name: string };

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

let fetchImpl: FetchLike = (url, init) => fetch(url, init);
let sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** For tests. */
export function __setStudyApiDeps(f: FetchLike, s?: (ms: number) => Promise<void>) {
    fetchImpl = f;
    if (s) sleep = s;
}

// One request at a time.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
}

async function request(
    token: string,
    path: string,
    init: { method: string; form?: Record<string, string>; body?: string; accept?: string },
): Promise<Response> {
    return serial(async () => {
        for (let attempt = 0; ; attempt++) {
            const headers: Record<string, string> = apiHeaders({
                Authorization: `Bearer ${token}`,
            });
            let body: string | undefined = init.body;
            if (init.form) {
                headers["Content-Type"] = "application/x-www-form-urlencoded";
                body = new URLSearchParams(init.form).toString();
            }
            if (init.accept) headers.Accept = init.accept;
            const res = await fetchImpl(`${BASE}${path}`, { method: init.method, headers, body });
            if (res.status === 429 && attempt < 2) {
                await sleep(61_000);
                continue;
            }
            if (res.status === 401 || res.status === 403) {
                throw new LichessAuthError(
                    "Lichess needs you to log in again so Coach can write studies (Coach → Practice → Studies → Connect Lichess).",
                );
            }
            if (!res.ok) {
                const text = await res.text().catch(() => "");
                throw new Error(
                    `Lichess error ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}`,
                );
            }
            return res;
        }
    });
}

/** Scopes of a token, or null if Lichess says it is invalid. */
export async function tokenScopes(token: string): Promise<string[] | null> {
    const res = await fetchImpl(`${BASE}/api/token/test`, {
        method: "POST",
        headers: apiHeaders({ "Content-Type": "text/plain" }),
        body: token,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, { scopes: string } | null>;
    const t = data[token];
    return t ? t.scopes.split(",").filter(Boolean) : null;
}

export async function hasStudyAccess(token: string): Promise<boolean> {
    const scopes = await tokenScopes(token).catch(() => null);
    return !!scopes && scopes.includes("study:write") && scopes.includes("study:read");
}

/** Create a private study (Lichess adds one empty chapter). Returns its id. */
export async function createStudy(token: string, name: string): Promise<string> {
    const res = await request(token, "/api/study", {
        method: "POST",
        form: {
            name: name.slice(0, 100),
            visibility: "private",
            computer: "everyone",
            explorer: "everyone",
            cloneable: "owner",
            shareable: "owner",
            chat: "nobody",
            sticky: "false",
        },
    });
    const data = (await res.json()) as { id: string };
    return data.id;
}

/** Add one Interactive-lesson chapter. Returns the new chapter. */
export async function importChapter(
    token: string,
    studyId: string,
    pgn: string,
    opts: { name: string; orientation: "white" | "black" },
): Promise<StudyChapterRef> {
    const res = await request(token, `/api/study/${studyId}/import-pgn`, {
        method: "POST",
        form: {
            pgn,
            name: opts.name.slice(0, 100),
            orientation: opts.orientation,
            mode: "gamebook",
        },
    });
    const data = (await res.json()) as { chapters: StudyChapterRef[]; error?: string | null };
    if (!data.chapters?.length) throw new Error(data.error || "Lichess didn't create the chapter.");
    return data.chapters[0];
}

export async function deleteChapter(token: string, studyId: string, chapterId: string) {
    await request(token, `/api/study/${studyId}/${chapterId}`, { method: "DELETE" });
}

/** Chapters as Lichess has them now (from the study's PGN export). */
export async function listChapters(token: string, studyId: string): Promise<StudyChapterRef[]> {
    const res = await request(token, `/api/study/${studyId}.pgn?comments=false&variations=false`, {
        method: "GET",
        accept: "application/x-chess-pgn",
    });
    return parseChapterRefs(await res.text());
}

/** Pull chapter ids and names out of a study PGN export. */
export function parseChapterRefs(pgn: string): StudyChapterRef[] {
    const out: StudyChapterRef[] = [];
    let name = "";
    for (const line of pgn.split(/\r?\n/)) {
        const n = line.match(/^\[ChapterName "(.*)"\]$/);
        if (n) name = n[1];
        const u = line.match(
            /^\[ChapterURL "https?:\/\/[^"]*\/study\/[^/"]+\/([A-Za-z0-9]{8})"\]$/,
        );
        if (u) {
            out.push({ id: u[1], name });
            name = "";
        }
    }
    return out;
}

/** Does the study still exist (and can we see it)? */
export async function studyExists(token: string, studyId: string): Promise<boolean> {
    try {
        await listChapters(token, studyId);
        return true;
    } catch (e) {
        if (e instanceof LichessAuthError) throw e;
        return false;
    }
}

export function studyUrl(studyId: string, chapterId?: string | null) {
    return `${BASE}/study/${studyId}${chapterId ? `/${chapterId}` : ""}`;
}
