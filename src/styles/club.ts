// The Club look: bottle green, walnut, brass and paper.
import type { MantineColorsTuple } from "@mantine/core";

/** Greens for the dark scheme, in Mantine's order: text first, deepest background last. */
const dark: MantineColorsTuple = [
    "#f2ead9",
    "#d9d3c1",
    "#aebaa9",
    "#6f8276",
    "#34523f",
    "#274536",
    "#1a3a2b",
    "#12291f",
    "#0d2018",
    "#08150f",
];
const brass: MantineColorsTuple = [
    "#faf4e6",
    "#f0e4c8",
    "#e3cd9c",
    "#d8b978",
    "#cfab63",
    "#c49b50",
    "#b18941",
    "#946f30",
    "#755725",
    "#57401a",
];

export const clubTheme = {
    defaultRadius: "sm",
    colors: { dark, brass },
    primaryShade: 4 as const,
    // Dark letters on brass, light letters on the darker colours.
    autoContrast: true,
    luminanceThreshold: 0.36,
    black: "#1a1408",
    fontFamily: "'Jost Variable', Jost, 'Segoe UI', sans-serif",
    headings: { fontFamily: "'Jost Variable', Jost, 'Segoe UI', sans-serif", fontWeight: "500" },
};
