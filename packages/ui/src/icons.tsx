import { NETWORKS, type Network } from './api';

// Small network marks, only so each message shows where it came from.

const SLACK_PARTS: [string, string][] = [
  ['#E01E5A', 'M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zM6.313 15.165a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313z'],
  ['#36C5F0', 'M8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zM8.834 6.313a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312z'],
  ['#2EB67D', 'M18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zM17.688 8.834a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312z'],
  ['#ECB22E', 'M15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zM15.165 17.688a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z'],
];

const PLANE =
  'M5.43 11.87l11.57-4.46c.54-.2 1.01.13.83.94l-1.97 9.29c-.15.66-.54.82-1.09.51l-3-2.21-1.45 1.39c-.16.16-.3.3-.61.3l.21-3.05 5.56-5.02c.24-.21-.05-.33-.38-.12l-6.87 4.33-2.96-.92c-.64-.2-.66-.64.14-.96z';

export function NetworkIcon({ network, size = 14, className = '' }: { network: Network; size?: number; className?: string }) {
  const label = NETWORKS[network].label;
  const common = { width: size, height: size, viewBox: '0 0 24 24', role: 'img', 'aria-label': label, className: `shrink-0 ${className}` };
  switch (network) {
    case 'slack':
      return (
        <svg {...common}>
          <title>{label}</title>
          {SLACK_PARTS.map(([fill, d]) => <path key={fill} fill={fill} d={d} />)}
        </svg>
      );
    case 'telegram':
      return (
        <svg {...common}>
          <title>{label}</title>
          <circle cx="12" cy="12" r="12" fill="#2AABEE" />
          <path fill="#fff" d={PLANE} />
        </svg>
      );
    case 'whatsapp':
      return (
        <svg {...common}>
          <title>{label}</title>
          <path fill="#25D366" d="M12 1a11 11 0 0 0-9.5 16.5L1 23l5.7-1.5A11 11 0 1 0 12 1z" />
          <path fill="#fff" d="M8.6 6.6c.3 0 .5 0 .7.5l.9 2.1c.1.3 0 .5-.1.7l-.6.7c-.2.2-.2.4 0 .7a8 8 0 0 0 3.8 3.3c.3.1.5.1.7-.1l.8-1c.2-.2.4-.3.7-.2l2.1 1c.3.2.4.3.4.5 0 .7-.4 1.7-1.3 2.1-.9.5-2 .5-3.9-.3a11 11 0 0 1-4.9-4.6c-.7-1.3-.8-2.4-.3-3.4.4-.7.9-1 1.2-1z" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <title>{label}</title>
          <rect width="24" height="24" rx="6" fill="#F59E0B" />
          <path fill="#18181b" d="M7 6h5a6 6 0 0 1 0 12H7zm3 3v6h2a3 3 0 0 0 0-6z" />
        </svg>
      );
  }
}

/** The AllInOne mark: three conversations merging into one feed. */
/** Forest tile + gold bubble with three columns: the DigiProgressus palette (keep in sync with public/favicon.svg). */
export function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="AllInOne">
      <title>AllInOne</title>
      <rect width="64" height="64" rx="14" fill="#0F3B2E" />
      <rect x="1.5" y="1.5" width="61" height="61" rx="12.5" fill="none" stroke="#D4A537" strokeOpacity="0.35" strokeWidth="3" />
      <path d="M22 13H42A10 10 0 0 1 52 23V35A10 10 0 0 1 42 45H27L18 52V44.17A10 10 0 0 1 12 35V23A10 10 0 0 1 22 13Z" fill="#D4A537" />
      <rect x="20" y="20" width="6" height="18" rx="3" fill="#0F3B2E" />
      <rect x="29" y="20" width="6" height="18" rx="3" fill="#0F3B2E" />
      <rect x="38" y="20" width="6" height="18" rx="3" fill="#0F3B2E" />
    </svg>
  );
}
