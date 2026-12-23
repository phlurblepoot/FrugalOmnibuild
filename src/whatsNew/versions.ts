// src/whatsNew/versions.ts
// Which "What's new" releases someone should see: those newer than the last
// version they saw, up to the version the app is running.

declare const __APP_VERSION__: string;
/** The running app's version (package.json), set at build time. */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

/** Nobody's version was kept before 4.7, so someone with none saved is taken to have seen 4.6.0. */
export const UNTRACKED_VERSION = '4.6.0';

/** Compares versions such as 4.6.9.7 and 4.7.0 part by part; a missing part counts as 0 (4.7 = 4.7.0). */
export const compareVersions = (a: string, b: string): number => {
  const pa = a.split('.').map(n => parseInt(n, 10) || 0), pb = b.split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
};

/** A tour can ship after the features it describes. Use its publication version
 *  for the seen check, keeping the feature version on the pages and pictures. */
export const releasesToShow = <R extends { version: string; publishedIn?: string }>(releases: R[], lastSeen: string | null, current: string): R[] =>
  releases
    .filter(r => {
      const published = r.publishedIn ?? r.version;
      return compareVersions(published, lastSeen ?? UNTRACKED_VERSION) > 0 && compareVersions(published, current) <= 0;
    })
    .sort((a, b) => compareVersions(b.version, a.version));
