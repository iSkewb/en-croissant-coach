/** True in the phone version (vite.phone.config.ts), which runs in a browser without the Rust side. */
export const PHONE = import.meta.env.VITE_PHONE === "1";
