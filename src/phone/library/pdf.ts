// PDF pages as pictures, drawn by pdf.js. Loaded only when you open a PDF.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type Pdf = pdfjs.PDFDocumentProxy;
export type Box = { x: number; y: number; w: number; h: number };
export type Heading = { title: string; page: number; depth: number };

/** Phones refuse canvases much larger than this. */
const MAX_PIXELS = 12_000_000;

export async function openPdf(data: ArrayBuffer): Promise<Pdf> {
    try {
        return await pdfjs.getDocument({
            // pdf.js takes the memory over, and the caller may still need it.
            data: new Uint8Array(data.slice(0)),
            wasmUrl: new URL("./pdf/", document.baseURI).href,
        }).promise;
    } catch (e) {
        if ((e as Error).name === "PasswordException")
            throw new Error(
                "This PDF is locked with a password. Save an unlocked copy and add that.",
                {
                    cause: e,
                },
            );
        throw new Error("This file could not be opened as a PDF.", { cause: e });
    }
}

export async function pageSize(pdf: Pdf, no: number) {
    const v = (await pdf.getPage(no)).getViewport({ scale: 1 });
    return { width: v.width, height: v.height };
}

/** Draws a page `width` CSS pixels wide. Returns a way to stop early. */
export function drawPage(pdf: Pdf, no: number, canvas: HTMLCanvasElement, width: number) {
    let task: pdfjs.RenderTask | null = null;
    let stopped = false;
    const done = (async () => {
        const page = await pdf.getPage(no);
        if (stopped) return;
        const one = page.getViewport({ scale: 1 });
        const css = width / one.width;
        const sharp = Math.min(
            window.devicePixelRatio || 1,
            Math.sqrt(MAX_PIXELS / (width * one.height * css)),
        );
        const viewport = page.getViewport({ scale: css * sharp });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${one.height * css}px`;
        task = page.render({ canvas, viewport });
        await task.promise;
    })().catch((e) => {
        if ((e as Error).name !== "RenderingCancelledException") throw e;
    });
    return {
        done,
        stop() {
            stopped = true;
            task?.cancel();
        },
    };
}

/** A page, or a part of it (as fractions of the page), as a picture sharp enough to read. */
export async function pagePicture(pdf: Pdf, no: number, box?: Box): Promise<Blob> {
    const page = await pdf.getPage(no);
    const b = box ?? { x: 0, y: 0, w: 1, h: 1 };
    const one = page.getViewport({ scale: 1 });
    // Claude looks at pictures up to about 1,500 pixels on the long side.
    const scale = Math.min(6, 1500 / Math.max(one.width * b.w, one.height * b.h));
    const viewport = page.getViewport({
        scale,
        offsetX: -b.x * one.width * scale,
        offsetY: -b.y * one.height * scale,
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(one.width * b.w * scale);
    canvas.height = Math.round(one.height * b.h * scale);
    await page.render({ canvas, viewport }).promise;
    return new Promise((ok, fail) =>
        canvas.toBlob(
            (blob) => (blob ? ok(blob) : fail(new Error("The page could not be drawn."))),
            "image/png",
        ),
    );
}

type OutlineItem = Awaited<ReturnType<Pdf["getOutline"]>>[number];
export async function contents(pdf: Pdf): Promise<Heading[]> {
    const out: Heading[] = [];
    const walk = async (items: OutlineItem[], depth: number) => {
        for (const it of items) {
            const dest = typeof it.dest === "string" ? await pdf.getDestination(it.dest) : it.dest;
            const at = dest?.[0];
            const page =
                typeof at === "number"
                    ? at + 1
                    : at
                      ? await pdf.getPageIndex(at).then(
                            (i) => i + 1,
                            () => null,
                        )
                      : null;
            if (page) out.push({ title: it.title, page, depth });
            if (depth < 2 && it.items?.length) await walk(it.items, depth + 1);
        }
    };
    await walk((await pdf.getOutline().catch(() => null)) ?? [], 0);
    return out;
}
