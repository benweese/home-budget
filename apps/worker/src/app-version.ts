/**
 * The app's version, as release-please writes it into the root `package.json`. The bundler reads the one number in at build
 * time, so a report says which release it came from. Nothing else of that file is used.
 */

import rootPackage from "../../../package.json" with { type: "json" };

/** The released version, sent with a problem report so it says which build it came from. */
export const APP_VERSION: string = rootPackage.version;
