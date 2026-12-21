// Which build of Vitrine this page is: the version `vitrine --version` names and the commit the
// build was made from (null when it was made outside a checkout). Set by vite.config.ts.
declare const __VITRINE_BUILD__: { version: string; commit: string | null };

export const BUILD: { version: string; commit: string | null } = __VITRINE_BUILD__;

declare const __VITRINE_DEV__: boolean;

/** Served by the dev server, not a build: what is for development only reads it. */
export const DEV: boolean = __VITRINE_DEV__;
