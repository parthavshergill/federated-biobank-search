const ICONS = {
  chevron: "M2.5 4.5 6 8l3.5-3.5",
  close: "M2.5 2.5l7 7M9.5 2.5l-7 7",
  send: "M6 10.5v-9M2 5.5l4-4 4 4",
  down: "M6 1.5v9M2 6.5l4 4 4-4",
  dots: "M1.5 6h.01M6 6h.01M10.5 6h.01",
};

/** A small line drawing. What it is for has to be in the text or label around it. */
export const Icon = ({ name, size = 12 }: { name: keyof typeof ICONS; size?: number }) => (
  <svg className={`icon ${name}`} aria-hidden="true" width={size} height={size} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={name === "dots" ? 2.4 : 1.5} strokeLinecap="round"><path d={ICONS[name]} /></svg>
);
