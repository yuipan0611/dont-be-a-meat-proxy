// The team's black-cat mark, kept exactly as drawn in the brand file (design-drafts/brand/black-cat-logo.svg).
export function Logo({ size = 28, title }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={Math.round((size * 470) / 720)} viewBox="150 280 720 470" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <path fill="#101113" d="M232 394 268 299Q286 265 318 299L404 388Q505 377 611 388L695 299Q731 263 747 302L787 400Q846 465 852 540C870 669 825 711 749 725Q515 758 272 725C166 709 143 642 163 527Q175 452 232 394Z" />
      <g fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
        <path strokeWidth="30" d="m280 571 63 63m0-63-63 63" />
        <path strokeWidth="32" d="m658 605 27 27 61-66" />
        <path fill="#fff" stroke="none" d="M459.8 663c-.5-10 14.5-14 16-1 1 10 7 14 14 11 7-2 10-9 12-16l7.6-24 7 27q4 16 16 14 8-1 9-12c1-12 18-10 16 2-2 17-13 26-27 26q-12 0-22-11-10 12-24 11-22-1-24.6-27Z" />
      </g>
    </svg>
  );
}
