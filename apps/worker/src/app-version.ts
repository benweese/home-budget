/**
 * The app's version, from the root `package.json`. The number in the repository is a placeholder: the deploy workflow
 * stamps the release's version there on its runner before it builds, and the bundler reads that one number in, so a report
 * says which release it came from. Nothing else of that file is used.
 */

import rootPackage from "../../../package.json" with { type: "json" };

/** The released version, sent with a problem report so it says which build it came from. */
export const APP_VERSION: string = rootPackage.version;
