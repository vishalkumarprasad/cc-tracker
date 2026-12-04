/*
 * Google sign-in: read-only Gmail + the app's hidden Drive folder (see README.md → "Google setup").
 * Without a client ID the app can't connect, so it only shows the connect screen.
 * A client ID is not a secret; it is safe to commit.
 */
window.CC_CONFIG = {
  googleClientId: "995369546909-da24lobfphihpbu1ur5v5f8okek32jvn.apps.googleusercontent.com",
};
