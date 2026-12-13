// Pure sizing for the search results sheet docked above the search bar.
export const SHEET_FRACTION = 0.35;
export const SHEET_MIN = 120;
// Largest height (px) the sheet may take: about 35% of the window.
export const sheetMaxHeight = (windowH) => Math.max(SHEET_MIN, Math.round((Number.isFinite(windowH) ? windowH : 0) * SHEET_FRACTION));
// Height actually used: the content, up to the maximum.
export const sheetHeight = (contentH, windowH) => Math.min(Math.max(0, contentH || 0), sheetMaxHeight(windowH));
// What is left for the strip area when the sheet is open (header and the other rows stay).
export const stripAreaHeight = (windowH, fixedRowsH, sheetH) => Math.max(0, windowH - fixedRowsH - sheetH);
