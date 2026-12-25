/** The badge a focus habit wears wherever habits are listed. */
export function FocusStar({ className = '' }: { className?: string }) {
  return <span role="img" aria-label="Focus habit" title="Focus habit" className={`mr-1 inline-block shrink-0 text-amber-500 no-underline dark:text-amber-400 ${className}`}>★</span>;
}
