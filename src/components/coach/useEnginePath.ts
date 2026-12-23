import { useAtomValue } from "jotai";
import { useMemo } from "react";
import { enginesAtom } from "@/state/atoms";
import type { LocalEngine } from "@/utils/engines";
import { coachIngestSettingsAtom } from "@/utils/training";

/** The local engine the Coach checks moves with (Coach → Settings), or the first installed one. */
export function useCoachEnginePath(): string | null {
    const ingest = useAtomValue(coachIngestSettingsAtom);
    const engines = useAtomValue(enginesAtom);
    return useMemo(() => {
        const local = (engines ?? []).filter((e): e is LocalEngine => e.type === "local");
        return (local.find((e) => e.id === ingest.engineId) ?? local[0])?.path ?? null;
    }, [engines, ingest.engineId]);
}
