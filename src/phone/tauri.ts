// Stands in for every @tauri-apps package in the phone version (see vite.phone.config.ts).
// There is no file system: the only "files" are the engine list and the puzzle set, both of
// which ship with the page.
import { invokeOnPhone } from "./backend";

export const invoke = <T>(command: string, args?: unknown) =>
    invokeOnPhone(command, args) as Promise<T>;
export class Channel {}
export const convertFileSrc = (path: string) => path;

// api/event: nothing sends events here
export const listen = async () => () => {};
export const once = listen;
export const emit = async () => {};

// api/path
export const resolve = async (...parts: string[]) => parts.join("/");
export const join = resolve;
export const basename = async (path: string) => path.split("/").pop() ?? path;
export const appDataDir = async () => "/coach";
export const documentDir = appDataDir;
export const homeDir = appDataDir;
export const tempDir = appDataDir;
export const BaseDirectory = { AppData: 0 };

// api/app and plugin-os
export const getVersion = async () => "phone";
export const platform = () => "web";

// plugin-fs
const ENGINES = JSON.stringify([
    { type: "local", id: "phone", name: "Stockfish", version: "18", path: "stockfish" },
]);
export const exists = async () => true;
export const mkdir = async () => {};
export const remove = async () => {};
export const rename = async () => {};
export const copyFile = async () => {};
export const writeFile = async () => {};
export const writeTextFile = async () => {};
export async function readTextFile(path: string): Promise<string> {
    if (path.endsWith("engines.json")) return ENGINES;
    throw new Error(`No such file: ${path}`);
}
export const readDir = async (path: string) =>
    path.endsWith("/puzzles") ? [{ name: "lichess.db3", isFile: true, isDirectory: false }] : [];

// plugin-http
export const fetch = (url: string, init?: RequestInit) => window.fetch(url, init);

// plugin-opener
export const openUrl = async (url: string) => void window.open(url, "_blank", "noopener");
export const openPath = async () => {};

// plugin-dialog
export const open = async () => null;
export const save = async () => null;
export const ask = async () => false;
export const message = async () => {};

// plugin-log
export const info = async (text: string) => console.info(text);
export const warn = async (text: string) => console.warn(text);
export const error = async (text: string) => console.error(text);
