"use client";

import * as Shell from "fumadocs-ui/components/codeblock";
import { createContext, use, useId, type ComponentProps, type ReactElement } from "react";

const Group = createContext("");

/** A tab's name as one word: the shell puts it in ids, where a space ends one. */
const idFor = (group: string, value: string): string => `${group}${encodeURIComponent(value)}`;

/**
 * Code in tabs, with ids that hold for any tab name.
 *
 * The shell builds each tab's id from its name, and `aria-controls` is a list
 * separated by spaces — so a tab called "Claude Code" pointed at two things
 * that do not exist, and a screen reader could not go from the tab to its code.
 * Only the ids are ours. The name itself is what the shell remembers as the
 * reader's choice, so changing THAT would forget the choice.
 */
export function CodeBlockTabs(props: ComponentProps<typeof Shell.CodeBlockTabs>): ReactElement {
  return (
    <Group value={useId()}>
      <Shell.CodeBlockTabs {...props} />
    </Group>
  );
}

/**
 * A tab trigger that says WHICH tab it is, in an attribute we own.
 *
 * Radix already encodes the value in its generated `id`, and styling could key
 * on that — but that is a private format, so a change upstream would drop the
 * branding silently and nothing would go red. One attribute of our own costs a
 * few lines and cannot be taken away.
 *
 * `app/global.css` uses it to give a known tool its own colour; a tab value it
 * does not recognise simply renders in the site's own accent.
 */
export function CodeBlockTabsTrigger({
  value,
  ...props
}: ComponentProps<typeof Shell.CodeBlockTabsTrigger>): ReactElement {
  const id = idFor(use(Group), value);
  return (
    <Shell.CodeBlockTabsTrigger
      data-tab-value={value}
      value={value}
      id={`${id}-tab`}
      aria-controls={`${id}-code`}
      {...props}
    />
  );
}

export function CodeBlockTab({
  value,
  ...props
}: ComponentProps<typeof Shell.CodeBlockTab>): ReactElement {
  const id = idFor(use(Group), value);
  return (
    <Shell.CodeBlockTab value={value} id={`${id}-code`} aria-labelledby={`${id}-tab`} {...props} />
  );
}
