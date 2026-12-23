import { SignInMenu } from "./sign-in-menu";

/**
 * The navbar's sign-in control, or nothing in a site built with sign-in off.
 * Decided while the page is built, not in the browser, so that such a site does
 * not load what the menu is made of.
 */
export function SignIn(): React.ReactElement | null {
  const basePath = process.env.SITE_BASE_PATH_AT_BUILD;
  return basePath === undefined ? null : <SignInMenu basePath={basePath} />;
}
