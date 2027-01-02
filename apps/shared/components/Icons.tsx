import type { ComponentChildren } from "preact";

type IconProps = {
  size?: number;
  className?: string;
};

type SvgIconProps = IconProps & {
  viewBox?: string;
  fill?: string;
  strokeWidth?: number;
  children: ComponentChildren;
};

function SvgIcon({
  size = 16,
  className,
  viewBox = "0 0 24 24",
  fill = "none",
  strokeWidth = 1.7,
  children,
}: SvgIconProps) {
  return (
    <svg
      class={className}
      width={size}
      height={size}
      viewBox={viewBox}
      fill={fill}
      stroke="currentColor"
      stroke-width={strokeWidth}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function pathIcon(d: string, defaultSize = 16, defaultClass?: string, strokeWidth?: number) {
  return ({ size = defaultSize, className = defaultClass }: IconProps) => (
    <SvgIcon size={size} className={className} strokeWidth={strokeWidth}>
      <path d={d} />
    </SvgIcon>
  );
}

export const MenuIcon = pathIcon("M4 7h16M4 12h16M4 17h16");
export const ChartIcon = pathIcon("M4 19h16M7 15v-4m5 4V7m5 8v-6");
export const ActivityIcon = pathIcon("M2 12h4l3-7 4 14 3-7h6");
export const CodeIcon = pathIcon("m8 9-3 3 3 3m8-6 3 3-3 3m-5 2 2-10", 14);
export const PlusIcon = pathIcon("M12 5v14M5 12h14", 14, undefined, 1.9);
export const MoonIcon = pathIcon("M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z", 15, "theme-moon");
export const DownloadIcon = pathIcon("M12 3v12m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2", 13);
export const CloseIcon = pathIcon("M18 6L6 18M6 6l12 12", 15, undefined, 1.8);
export const ExternalIcon = pathIcon("M7 17L17 7M9 7h8v8", 12, "ext-icon");
export const CheckIcon = pathIcon("M20 6L9 17l-5-5", 12);

export function BrandMarkIcon({ size = 18, className = "brand-mark" }: IconProps) {
  return (
    <SvgIcon size={size} className={className} viewBox="0 0 20 20">
      <rect x="1.5" y="1.5" width="17" height="17" rx="4.5" stroke-width="1.6" />
      <path d="M13.6 7.4A4 4 0 1 0 14 11h-3.6" />
    </SvgIcon>
  );
}

export function EyeIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </SvgIcon>
  );
}

export function EyeOffIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <path d="M2 2l20 20" />
    </SvgIcon>
  );
}

export function SidebarIcon({ size = 15, className }: IconProps) {
  return (
    <SvgIcon size={size} className={className}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </SvgIcon>
  );
}

export function BoxIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
      <path d="m3.3 7 8.7 5 8.7-5M12 22V12" />
    </SvgIcon>
  );
}

export function ClockIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </SvgIcon>
  );
}

export function KeyboardIcon({ size = 14, className }: IconProps) {
  return (
    <SvgIcon size={size} className={className}>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" />
    </SvgIcon>
  );
}

export function SettingsIcon({ size = 14, className }: IconProps) {
  return (
    <SvgIcon size={size} className={className}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </SvgIcon>
  );
}

export function SunIcon({ size = 15, className = "theme-sun" }: IconProps) {
  return (
    <SvgIcon size={size} className={className}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41" />
    </SvgIcon>
  );
}

export function UserIcon({ size = 14, className }: IconProps) {
  return (
    <SvgIcon size={size} className={className}>
      <circle cx="12" cy="8" r="4" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </SvgIcon>
  );
}

export function RefreshIcon({ size = 14, className }: IconProps) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </SvgIcon>
  );
}

export function StarIcon({ size = 14, filled = false, className }: IconProps & { filled?: boolean }) {
  return (
    <SvgIcon size={size} className={className} fill={filled ? "currentColor" : "none"}>
      <path d="M12 2.5l2.9 5.88 6.5.94-4.7 4.58 1.11 6.47L12 17.3l-5.81 3.07 1.11-6.47-4.7-4.58 6.5-.94L12 2.5Z" />
    </SvgIcon>
  );
}

export function SortIcon({ dir }: { dir: "asc" | "desc" | null }) {
  const path = dir === "asc" ? "M8 14l4-4 4 4" : dir === "desc" ? "M8 10l4 4 4-4" : "M8 9l4-4 4 4M16 15l-4 4-4-4";
  return (
    <SvgIcon size={13} className="sort-icon">
      <path d={path} />
    </SvgIcon>
  );
}
