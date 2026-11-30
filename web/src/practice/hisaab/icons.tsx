// Hisaab's own line icons (24px grid, stroke = currentColor) and its ledger
// mark. Inline SVG: nothing loads from a CDN and they render the same in the
// shell and in the harness.

import { useId, type ReactNode } from "react";

type IconProps = { size?: number; className?: string; strokeWidth?: number };

function Icon({ size = 20, className, strokeWidth = 1.8, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className ? `hs-icon ${className}` : "hs-icon"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const HomeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.5 10.5 12 3.5l8.5 7" />
    <path d="M5.5 9v10.5a1 1 0 0 0 1 1H10v-6h4v6h3.5a1 1 0 0 0 1-1V9" />
  </Icon>
);

export const ReceiptIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6.5 2.5h11a1 1 0 0 1 1 1v17.2l-2.6-1.6-2.4 1.6-2.5-1.6-2.5 1.6-2.4-1.6-2.6 1.6V3.5a1 1 0 0 1 1-1Z" />
    <path d="M9 7.5h6M9 11h6M9 14.5h3.5" />
  </Icon>
);

export const CartIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 3.5h2.6l2.3 11.1a1.2 1.2 0 0 0 1.2 1h9.2a1.2 1.2 0 0 0 1.2-.9l1.7-7.2H6" />
    <circle cx="9.5" cy="19.6" r="1.4" />
    <circle cx="17.2" cy="19.6" r="1.4" />
  </Icon>
);

export const UsersIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.8 20c.7-3.6 3.2-5.6 6.2-5.6s5.5 2 6.2 5.6" />
    <path d="M15.5 4.7a3.5 3.5 0 0 1 0 6.6M17.6 14.6c1.9.8 3.1 2.6 3.6 5.4" />
  </Icon>
);

export const BoxIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M20.5 7.6 12 3 3.5 7.6v8.8L12 21l8.5-4.6Z" />
    <path d="M3.8 7.8 12 12.3l8.2-4.5M12 12.3V21" />
    <path d="m7.7 5.3 8.4 4.6" />
  </Icon>
);

export const ChartIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.5 20.5h17" />
    <rect x="5.5" y="11" width="3" height="6.5" rx="0.8" />
    <rect x="10.5" y="6.5" width="3" height="11" rx="0.8" />
    <rect x="15.5" y="13.5" width="3" height="4" rx="0.8" />
  </Icon>
);

export const PlusIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

export const TrashIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.5 6.8h15M9.5 6.8V4.6a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2.2" />
    <path d="m6.3 6.8.8 12.6a1.2 1.2 0 0 0 1.2 1.1h7.4a1.2 1.2 0 0 0 1.2-1.1l.8-12.6M10 10.8v5.6M14 10.8v5.6" />
  </Icon>
);

export const InfoIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5.5M12 7.6v.1" />
  </Icon>
);

export const AlertIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5v5.2M12 16.3v.1" />
  </Icon>
);

export const PrinterIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7 8.5V3.5h10v5" />
    <rect x="3.5" y="8.5" width="17" height="8" rx="1.8" />
    <path d="M7 14h10v6.5H7z" />
    <path d="M17 11.5h.1" />
  </Icon>
);

export const CheckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
);

export const CheckCircleIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="m8.2 12.3 2.6 2.6 5-5.4" />
  </Icon>
);

export const ChevronDownIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />
  </Icon>
);

export const ChevronRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m9.5 6 6 6-6 6" />
  </Icon>
);

export const ArrowRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.5 12h15M13.5 6l6 6-6 6" />
  </Icon>
);

export const CalendarIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
    <path d="M3.5 9.5h17M8 3v4M16 3v4" />
  </Icon>
);

export const TruckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 6.5h11v9.5h-11zM13.5 9.5h4l3 3.2v3.3h-7" />
    <circle cx="6.5" cy="17.8" r="1.7" />
    <circle cx="17" cy="17.8" r="1.7" />
  </Icon>
);

/** The Hisaab mark: a ledger book, teal to indigo, with ruled lines. */
export function LedgerMark({ size = 30 }: { size?: number }) {
  const gradientId = `hs-ledger-${useId().replace(/:/g, "")}`;
  return (
    <svg className="hs-icon hs-ledger-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#14a394" />
          <stop offset="1" stopColor="#4f46e5" />
        </linearGradient>
      </defs>
      <rect x="4" y="2.5" width="24" height="27" rx="5" fill={`url(#${gradientId})`} />
      <rect x="4" y="2.5" width="7" height="27" rx="3.5" fill="#000" opacity="0.16" />
      <path d="M11 2.5v27" stroke="#fff" strokeOpacity="0.35" strokeWidth="1" />
      <path d="M15 10h8.5M15 15h8.5M15 20h5.5" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}
