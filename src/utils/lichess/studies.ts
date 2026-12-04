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
            const url = path.startsWith("https://") ? path : `${BASE}${path}`;
            const res = await fetchImpl(url, { method: init.method, headers, body });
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

/** Add one chapter (an Interactive lesson unless `mode` is "normal"). Returns the new chapter. */
export async function importChapter(
    token: string,
    studyId: string,
    pgn: string,
    opts: { name: string; orientation: "white" | "black"; mode?: "gamebook" | "normal" },
): Promise<StudyChapterRef> {
    const res = await request(token, `/api/study/${studyId}/import-pgn`, {
        method: "POST",
        form: {
            pgn,
            name: opts.name.slice(0, 100),
            orientation: opts.orientation,
            mode: opts.mode ?? "gamebook",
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

// ---------- Opening explorer (Lichess games at your level) ----------

export type ExplorerMove = {
    uci: string;
    san: string;
    white: number;
    draws: number;
    black: number;
};
export type ExplorerPosition = {
    white: number;
    draws: number;
    black: number;
    moves: ExplorerMove[];
    opening?: { eco: string; name: string } | null;
};

/** Lichess rating groups around a ~750 Chess.com rapid player (roughly 1000-1500 on Lichess). */
export const EXPLORER_RATINGS = [1000, 1200, 1400];

/** Moves played from a position (UCI moves from the start) in Lichess blitz/rapid/classical games. */
export async function explorerPosition(
    token: string,
    playUci: string[],
): Promise<ExplorerPosition> {
    const params = new URLSearchParams({
        variant: "standard",
        speeds: "blitz,rapid,classical",
        ratings: EXPLORER_RATINGS.join(","),
        moves: "8",
        topGames: "0",
        recentGames: "0",
        play: playUci.join(","),
    });
    const res = await request(token, `https://explorer.lichess.org/lichess?${params}`, {
        method: "GET",
    });
    return (await res.json()) as ExplorerPosition;
}

// ---------- Wikibooks opening theory ----------

/** "Chess_Opening_Theory/1._d4/1...d5/2._Nc3" for SAN moves from the start. */
export function wikibooksTitle(sans: string[]): string {
    const parts = sans.map((san, i) => {
        const n = Math.floor(i / 2) + 1;
        return i % 2 === 0 ? `${n}._${san}` : `${n}...${san}`;
    });
    return ["Chess_Opening_Theory", ...parts].join("/");
}

export function wikibooksUrl(sans: string[]): string {
    return `https://en.wikibooks.org/wiki/${wikibooksTitle(sans)}`;
}

/** Plain-text Wikibooks opening-theory page for a position, or null if there is none. */
export async function wikibooksText(sans: string[], maxChars = 1500): Promise<string | null> {
    const params = new URLSearchParams({
        action: "query",
        prop: "extracts",
        explaintext: "1",
        redirects: "1",
        format: "json",
        titles: wikibooksTitle(sans).replace(/_/g, " "),
    });
    try {
        const res = await fetchImpl(`https://en.wikibooks.org/w/api.php?${params}`, {
            method: "GET",
            headers: apiHeaders(),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as {
            query?: { pages?: Record<string, { missing?: string; extract?: string }> };
        };
        const page = Object.values(data.query?.pages ?? {})[0];
        if (!page || page.missing !== undefined || !page.extract) return null;
        const text = page.extract
            .replace(
                /==+[^=]*(References|Theory table|External links|See also)[^=]*==+[\s\S]*$/i,
                "",
            )
            .replace(/\s+/g, " ")
            .trim();
        return text ? text.slice(0, maxChars) : null;
    } catch {
        return null;
    }
}
