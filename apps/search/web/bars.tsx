export const width = (n: number, of: number) => `${of > 0 ? Math.max(n > 0 ? 0.6 : 0, (100 * n) / of).toFixed(1) : 0}%`;
export const Bar = ({ n, of }: { n: number; of: number }) => <span className="bars"><i className="fill" style={{ width: width(n, of) }} /></span>;
