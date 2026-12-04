// The Lichess login Coach uses for studies: the saved account with an access token.
import { listen } from "@tauri-apps/api/event";
import { useAtom } from "jotai";
import { useCallback, useEffect, useState } from "react";
import { commands } from "@/bindings";
import { sessionsAtom } from "@/state/atoms";
import { getLichessAccount } from "@/utils/lichess/api";
import { hasStudyAccess } from "@/utils/lichess/studies";
import type { Session } from "@/utils/session";

export type LichessLogin = {
    username: string | null;
    token: string | null;
    /** null while checking. */
    canWriteStudies: boolean | null;
    /** Opens Lichess's login page in the browser (asks for study access too). */
    connect: (username: string) => Promise<void>;
    recheck: () => void;
};

export function pickLichess(sessions: Session[]) {
    const s = sessions.find((x) => x.lichess?.accessToken) ?? sessions.find((x) => x.lichess);
    return s?.lichess ?? null;
}

let listening = false;

export function useLichessLogin(): LichessLogin {
    const [sessions, setSessions] = useAtom(sessionsAtom);
    const lichess = pickLichess(sessions);
    const token = lichess?.accessToken ?? null;
    const [canWrite, setCanWrite] = useState<boolean | null>(null);
    const [tick, setTick] = useState(0);

    useEffect(() => {
        let cancelled = false;
        if (!token) {
            setCanWrite(false);
            return;
        }
        setCanWrite(null);
        hasStudyAccess(token).then((ok) => !cancelled && setCanWrite(ok));
        return () => {
            cancelled = true;
        };
    }, [token, tick]);

    useEffect(() => {
        if (listening) return;
        listening = true;
        listen<string>("access_token", async (event) => {
            const t = event.payload;
            const account = await getLichessAccount({ token: t });
            if (!account) return;
            setSessions((prev) => {
                const old = prev.find((s) => s.lichess?.username === account.username);
                return [
                    ...prev.filter((s) => s.lichess?.username !== account.username),
                    {
                        lichess: { accessToken: t, username: account.username, account },
                        player: old?.player ?? account.username,
                        updatedAt: Date.now(),
                    },
                ];
            });
        }).catch(() => undefined);
    }, [setSessions]);

    const connect = useCallback(async (username: string) => {
        await commands.authenticate(username.trim());
    }, []);

    return {
        username: lichess?.username ?? null,
        token,
        canWriteStudies: canWrite,
        connect,
        recheck: () => setTick((t) => t + 1),
    };
}
