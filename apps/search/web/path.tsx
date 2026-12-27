import { Fragment } from "react";

/** Where a value is in a query. A long one can break after each dot. */
export const Path = ({ text }: { text: string }) => text.split(/(?<=\.)/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>);
