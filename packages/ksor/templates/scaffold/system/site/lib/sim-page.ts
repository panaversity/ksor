/**
 * The page the build publishes for a page the record carries (`x.sim.html`).
 *
 * The author's page runs scripts, and it is served from this site, so published
 * as it is it would be one of the site's own pages: free to act as the reader.
 * What is published instead is this small page, which holds the author's as
 * TEXT and shows it in a frame the browser treats as another site.
 *
 * Isolated HERE, and not only in the frame a document puts around it
 * (components/embed.tsx), because the page has an address of its own: a reader
 * can open it with no document around it, and a site may have changed that
 * component. The rule the script below keeps, whoever opens it and however:
 * the author's page is only ever written into a document whose origin is
 * "null", which is what a browser calls one that belongs to no site.
 *
 * A LEAF: no imports, so it can be tested on its own.
 */

/** The most one page may keep in each of its two stores, in characters of JSON. */
const KEEP_LIMIT = 500_000;
/** A page may ask for a taller frame than this and gets this. */
const MAX_HEIGHT = 20_000;
/** The longest query and fragment a page is started again with. */
const MAX_QUERY = 8_000;

/**
 * Everything a page has by right, except the site's origin and moving the
 * reader's tab without a click.
 */
const SANDBOX = [
  "allow-scripts",
  "allow-popups",
  "allow-popups-to-escape-sandbox",
  "allow-forms",
  "allow-modals",
  "allow-downloads",
  "allow-pointer-lock",
  "allow-top-navigation-by-user-activation",
].join(" ");

/**
 * Two programs in one, because both documents are this same file: the HOLDER,
 * on the site's origin, and the author's frame inside it.
 *
 * They speak over a private channel the holder opens once per frame. It answers
 * only its own frame's first question, which is always asked by this script,
 * before any of the author's: a second one means the frame has moved on — to
 * itself again, or to another site it linked to — so the holder starts a new
 * frame rather than hand a stranger what this page saved.
 *
 * Plain JavaScript, with no backslash or backtick, since it is written inside
 * a template.
 */
const SCRIPT = `
(() => {
  const html = JSON.parse(document.getElementById("ksor-sim").textContent);
  const stores = ["localStorage", "sessionStorage"];
  const asking = "ksor-sim " + location.pathname;
  if (self.origin === "null") {
    // After this page has loaded, or the browser ignores the rewrite.
    addEventListener("load", () => setTimeout(self.name === asking ? ask : run));
  } else {
    hold();
  }

  function hold() {
    const box = document.querySelector("main");
    const framed = parent !== self;
    // Some hosts serve x.html at /x as well: one page, so one place.
    const place = "ksor.sim:" + location.pathname.replace(/[.]html$/, "");
    let frame;
    let answered;
    let height = 0;

    /** Throws when another site holds this page: that site chooses what is in the frame, so nothing is kept there. */
    function storeOf(store) {
      if (framed) parent.document;
      return self[store];
    }

    /** At its own address always; only the part after the path is the page's to change. */
    function show(rest) {
      frame = document.createElement("iframe");
      answered = false;
      frame.setAttribute("sandbox", "${SANDBOX}");
      frame.allow = "fullscreen; clipboard-write";
      frame.title = document.title || location.pathname;
      frame.name = asking;
      frame.src = location.pathname + rest;
      box.replaceChildren(frame);
    }

    function hear(message) {
      if (!Array.isArray(message) || message.length !== 2) return;
      const [about, value] = message;
      if (about === "height" && typeof value === "number" && value > height) {
        height = Math.min(Math.ceil(value), ${MAX_HEIGHT});
        // The document around this page measures it by this box.
        if (framed) box.style.cssText = "position:relative;height:" + height + "px";
      } else if (stores.includes(about) && typeof value === "string" && value.length <= ${KEEP_LIMIT}) {
        try {
          storeOf(about).setItem(place, value);
        } catch {
          // A full store, or none to be had: the page keeps it for as long as it is open.
        }
      }
    }

    addEventListener("message", (event) => {
      if (event.source !== frame.contentWindow || typeof event.data !== "string") return;
      if (!event.data.startsWith(asking)) return;
      const rest = event.data.slice(asking.length);
      if (!/^([?#]|$)/.test(rest) || rest.length > ${MAX_QUERY}) return;
      if (answered) return show(rest);
      answered = true;
      const kept = stores.map((store) => {
        try {
          return storeOf(store).getItem(place);
        } catch {
          return null;
        }
      });
      const channel = new MessageChannel();
      channel.port1.onmessage = ({ data }) => hear(data);
      frame.contentWindow.postMessage({ kept, framed }, "*", [channel.port2]);
      if (!framed) frame.focus();
    });
    show(location.search + location.hash);
  }

  function ask() {
    addEventListener("message", function answer(event) {
      if (event.source !== parent || event.ports.length !== 1) return;
      removeEventListener("message", answer);
      run(event.data, event.ports[0]);
    });
    parent.postMessage(asking + location.search + location.hash, "*");
  }

  /** Become the author's page. With no holder, it keeps things only while it is open. */
  function run(given, port) {
    stores.forEach((store, i) => {
      Object.defineProperty(self, store, {
        configurable: true,
        enumerable: true,
        value: storage(given && given.kept[i], (text) => port && port.postMessage([store, text])),
      });
    });
    // Alone in its tab, it is not in a document, and pages ask it this way.
    if (given && !given.framed) self.parent = self;
    keepScrolling();
    // Clears every listener on this window, so ours are added after it.
    document.open();
    if (port) addEventListener("load", () => fit(given.framed, port));
    if (port && !given.framed) addEventListener("click", leave, true);
    document.write(html);
    document.close();
  }

  /** The browser refuses a page with no site its storage, so this stands in for it. */
  function storage(text, save) {
    const size = (key, value) => JSON.stringify(key).length + JSON.stringify(value).length + 2;
    const items = new Map();
    let used = 1;
    let saving = false;
    try {
      for (const [key, value] of Object.entries(JSON.parse(text) || {})) {
        items.set(key, String(value));
        used += size(key, String(value));
      }
    } catch {
      // Nothing saved yet, or nothing readable.
    }
    const changed = () => {
      if (saving) return;
      saving = true;
      queueMicrotask(() => {
        saving = false;
        save(JSON.stringify(Object.fromEntries(items)));
      });
    };
    const methods = {
      get length() {
        return items.size;
      },
      key: (index) => [...items.keys()][index] ?? null,
      getItem: (key) => items.get(String(key)) ?? null,
      setItem(name, content) {
        const key = String(name);
        const value = String(content);
        const next = used + size(key, value) - (items.has(key) ? size(key, items.get(key)) : 0);
        if (next > ${KEEP_LIMIT}) {
          throw new DOMException("This page has saved all it may.", "QuotaExceededError");
        }
        used = next;
        items.set(key, value);
        changed();
      },
      removeItem(name) {
        const key = String(name);
        if (!items.has(key)) return;
        used -= size(key, items.get(key));
        items.delete(key);
        changed();
      },
      clear() {
        items.clear();
        used = 1;
        changed();
      },
    };
    // Storage is also read and written as a plain object: localStorage.level = 2.
    return new Proxy(Object.create(methods), {
      get: (target, key) => (key in target ? methods[key] : items.get(key)),
      has: (target, key) => key in target || items.has(key),
      set: (target, key, value) => (methods.setItem(key, value), true),
      deleteProperty: (target, key) => (methods.removeItem(key), true),
      ownKeys: () => [...items.keys()],
      getOwnPropertyDescriptor: (target, key) =>
        items.has(key)
          ? { value: items.get(key), writable: true, enumerable: true, configurable: true }
          : undefined,
    });
  }

  /**
   * Say how tall the page is: the bottom of the body's CHILDREN, for the reason
   * components/embed.tsx gives. Its margin goes, which would show as a band of
   * the site around it.
   */
  function fit(framed, port) {
    const body = document.body;
    if (!framed || !body) return;
    body.style.margin = "0";
    const tell = () => {
      const bottoms = [...body.children].map((el) => (el.offsetTop + el.offsetHeight) || 0);
      const edge = parseFloat(getComputedStyle(body).paddingBottom) || 0;
      port.postMessage(["height", Math.max(0, ...bottoms) + edge]);
    };
    const watcher = new ResizeObserver(tell);
    for (const child of body.children) watcher.observe(child);
    tell();
  }

  /** Alone in its tab, a link to elsewhere takes the tab there, as links do. */
  function leave(event) {
    const link = event.target.closest?.("a[href]");
    if (!link || link.target || link.hasAttribute("download") || !/^https?:$/.test(link.protocol)) {
      return;
    }
    if (link.href.split("#")[0] !== location.href.split("#")[0]) link.target = "_top";
  }

  /**
   * scrollIntoView moves every box around an element, and the document around
   * this page is one of them: a page that scrolls its own log threw the reader
   * thousands of pixels away. So it moves this page's boxes, and stops there.
   */
  function keepScrolling() {
    const move = (how, start, size, from, room) => {
      if (how === "center") return start + size / 2 - from - room / 2;
      if (how === "end") return start + size - from - room;
      if (how !== "nearest") return start - from;
      const above = start < from;
      const below = start + size > from + room;
      if (above === below) return 0;
      return above === size <= room ? start - from : start + size - from - room;
    };
    const into = Element.prototype;
    into.scrollIntoView = function (wish) {
      const { block = "start", inline = "nearest", behavior = "auto" } =
        wish === false ? { block: "end" } : Object(wish);
      const own = getComputedStyle(this);
      const gap = (side) => parseFloat(own["scrollMargin" + side]) || 0;
      const rect = this.getBoundingClientRect();
      let top = rect.top - gap("Top");
      let left = rect.left - gap("Left");
      const height = rect.height + gap("Top") + gap("Bottom");
      const width = rect.width + gap("Left") + gap("Right");
      for (let box = this.parentElement; box; box = box.parentElement) {
        const whole = box === document.scrollingElement;
        const { overflowX, overflowY, scrollBehavior } = getComputedStyle(box);
        if (!whole && !/auto|scroll|hidden/.test(overflowX + overflowY)) continue;
        const at = whole ? { top: 0, left: 0 } : box.getBoundingClientRect();
        const before = [box.scrollTop, box.scrollLeft];
        const by = {
          top: move(block, top, height, at.top + (whole ? 0 : box.clientTop), box.clientHeight),
          left: move(inline, left, width, at.left + (whole ? 0 : box.clientLeft), box.clientWidth),
        };
        // At once, to learn how far this box can go; a smooth one then goes back and glides.
        box.scrollBy({ ...by, behavior: "instant" });
        const moved = [box.scrollTop - before[0], box.scrollLeft - before[1]];
        if (behavior === "smooth" || (behavior === "auto" && scrollBehavior === "smooth")) {
          box.scrollTo({ top: before[0], left: before[1], behavior: "instant" });
          box.scrollBy({ top: moved[0], left: moved[1], behavior: "smooth" });
        }
        top -= moved[0];
        left -= moved[1];
      }
    };
    if (into.scrollIntoViewIfNeeded) {
      into.scrollIntoViewIfNeeded = function () {
        this.scrollIntoView({ block: "nearest" });
      };
    }
  }
})();
`;

export function simPage(html: string): string {
  // A byte order mark would be written as the page's first character.
  const page = html.replace(/^\uFEFF/, "");
  const title = /<title[^>]*>([^]*?)<\/title/i.exec(page)?.[1]?.trim() ?? "";
  return `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title.replaceAll("<", "&lt;")}</title>
<style>body{margin:0}iframe{position:absolute;inset:0;width:100%;height:100%;border:0}</style>
<main></main>
<noscript>This page needs JavaScript.</noscript>
<script type="application/json" id="ksor-sim">${JSON.stringify(page).replaceAll("<", "\\u003c")}</script>
<script>${SCRIPT}</script>
`;
}
