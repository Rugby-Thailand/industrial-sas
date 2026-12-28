"use client";

import { createContext } from "react";

/**
 * The language of a part of a page, when it is another one than the page's.
 * A dialog or sheet is drawn outside that part, so it says it again.
 */
export const SpokenLanguage = createContext<string | undefined>(undefined);
