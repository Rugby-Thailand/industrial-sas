"use client";

import { createContext, useContext } from "react";

export const RetryContext = createContext<(() => void) | undefined>(undefined);
export const useSessionRetry = () => useContext(RetryContext);
