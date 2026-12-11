// Which build of Vitrine this page is: the version `vitrine --version` names and the commit the
// build was made from (null when it was made outside a checkout). Set by vite.config.ts.
declare const __VITRINE_BUILD__: { version: string; commit: string | null };

export const BUILD: { version: string; commit: string | null } = __VITRINE_BUILD__;
