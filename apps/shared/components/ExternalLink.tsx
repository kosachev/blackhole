import { ExternalIcon } from "./Icons";

export type ExternalLinkProps = {
  href: string;
  text: string;
  mono?: boolean;
  title?: string;
};

export function ExternalLink({ href, text, mono = false, title }: ExternalLinkProps) {
  return (
    <a class={mono ? "mono" : undefined} href={href} target="_blank" rel="noopener noreferrer" title={title}>
      <span>{text}</span>
      <ExternalIcon />
      <span class="sr-only"> (откроется в новой вкладке)</span>
    </a>
  );
}
