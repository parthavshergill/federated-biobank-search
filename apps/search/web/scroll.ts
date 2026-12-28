import { useEffect, useRef, useState } from "react";

const SCROLLS = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"];
/** The lowest line on screen that the box at the bottom doesn't cover. */
const edge = () => innerHeight - (document.getElementById("follow")?.offsetHeight ?? 0) - 16;
const newest = () => [...document.querySelectorAll("article")].at(-1);
const bottom = (part: string) => newest()?.querySelector(part)?.getBoundingClientRect().bottom ?? 0;
/** The newest question at the top, or further down if its running step would be out of sight. The first one keeps the page's header above it. */
function show(step: boolean) {
  const question = document.querySelectorAll("article").length > 1 ? newest()!.getBoundingClientRect().top + scrollY : 0;
  scrollTo({ top: step ? Math.max(question, bottom(".steps > .now") + scrollY - edge()) : question });
}

/**
 * Keeps the conversation in view as it grows: the running step while the assistant works, then the start of its answer.
 * Someone who scrolls in the meantime is left where they are. Returns whether there is more below, and a way to get there.
 */
export function useFollow({ questions, busy, answered }: { questions: number; busy: boolean; answered: boolean }) {
  const held = useRef(false), [more, setMore] = useState(false);
  useEffect(() => {
    const hold = () => { held.current = true; };
    const key = (event: KeyboardEvent) => { if (SCROLLS.includes(event.key) && !(event.target as HTMLElement).closest("textarea, input, select")) hold(); };
    const look = () => setMore(bottom(".body") > edge() + 40);
    addEventListener("wheel", hold, { passive: true }); addEventListener("touchmove", hold, { passive: true }); addEventListener("keydown", key);
    addEventListener("scroll", look, { passive: true }); addEventListener("resize", look);
    const grown = new ResizeObserver(look);
    grown.observe(document.body);
    return () => {
      removeEventListener("wheel", hold); removeEventListener("touchmove", hold); removeEventListener("keydown", key);
      removeEventListener("scroll", look); removeEventListener("resize", look); grown.disconnect();
    };
  }, []);
  useEffect(() => { held.current = false; }, [questions]);
  useEffect(() => { if (answered && !held.current) show(false); }, [answered]);
  // After every update, because each may add a line to the steps.
  useEffect(() => { if (busy && !held.current) show(true); });
  return { more, down: () => { held.current = true; scrollBy({ top: Math.min(edge() - 80, bottom(".body") - edge()) }); } };
}
