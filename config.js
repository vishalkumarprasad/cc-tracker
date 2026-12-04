/*
 * Google sign-in: read-only Gmail + the app's hidden Drive folder (see README.md → "Google setup").
 * Without a client ID the app can't connect, so it only shows the connect screen.
 * A client ID is not a secret; it is safe to commit.
 */
window.CC_CONFIG = {
  googleClientId: "125931337543-s7f4o8jp691lntmhlsmj6b7k3lm90t0u.apps.googleusercontent.com",
};
