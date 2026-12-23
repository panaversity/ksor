/** Everything the site's sign-in is set to, once each value has been checked. */
export interface SignInSettings {
  /** The provider's address, without a trailing slash. */
  readonly issuer: string;
  readonly clientId: string;
  /** Null for a public client, which proves itself with PKCE alone. */
  readonly clientSecret: string | null;
  readonly sessionSecret: string;
  /** How long after their last visit a reader is still signed in. */
  readonly sessionSeconds: number;
  readonly keepTokens: boolean;
  /** `{return}` in it stands for the address the reader comes back to. */
  readonly signOutUrl: string | null;
  /** Where the site is served. Never taken from a request. */
  readonly origin: string;
  /** The site's sub-path, or "" at the root. */
  readonly basePath: string;
}

export interface SignIn {
  readonly settings: SignInSettings;
  readonly problems: readonly { readonly name: string; readonly why: string }[];
}

export interface Built {
  readonly siteUrl: string;
  readonly basePath: string;
}

type Env = Readonly<Record<string, string | undefined>>;

/** What the root `.env` gives the site: `NEXT_PUBLIC_*`, and its sign-in settings by name. */
export function siteEnvFrom(contents: string): Record<string, string>;
export function safeAddress(value: string): URL | null;
export function readSignIn(env: Env, built: Built): SignIn | null;
export function registered(settings: Pick<SignInSettings, "origin" | "basePath">): {
  readonly callback: string;
  readonly home: string;
};
export function signInRefusal(env: Env, built: Built): string | null;
export function signInNotice(env: Env, built: Built): string | null;
export function listed(problems: SignIn["problems"]): string;
