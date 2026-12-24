"use client";

import * as Shell from "fumadocs-ui/components/codeblock";
import type { ComponentProps, ReactElement } from "react";

/**
 * A tab trigger that says WHICH tab it is, in an attribute we own.
 *
 * The shell puts the value nowhere styling can reach. One attribute of our own costs a
 * few lines and cannot be taken away.
 *
 * `app/global.css` uses it to give a known tool its own colour; a tab value it
 * does not recognise simply renders in the site's own accent.
 */
export function CodeBlockTabsTrigger({
  value,
  ...props
}: ComponentProps<typeof Shell.CodeBlockTabsTrigger>): ReactElement {
  return <Shell.CodeBlockTabsTrigger data-tab-value={value} value={value} {...props} />;
}
