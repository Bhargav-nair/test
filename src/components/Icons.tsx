import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function BaseIcon({ size = 18, children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export function IconBody(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="12" cy="5" r="2.2" />
      <path d="M8.5 9.5h7l1 6-2 .5-.5 6h-4l-.5-6-2-.5 1-6Z" />
    </BaseIcon>
  );
}

export function IconLog(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="4" y="3.5" width="16" height="17" rx="2" />
      <path d="M8.5 8.5h7M8.5 12.5h7M8.5 16.5h4.5" />
    </BaseIcon>
  );
}

export function IconTrace(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="5" cy="6" r="2" />
      <circle cx="5" cy="18" r="2" />
      <circle cx="19" cy="12" r="2.2" />
      <path d="M7 6c5 0 5 6 10 6M7 18c5 0 5-6 10-6" />
    </BaseIcon>
  );
}

export function IconSettings(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" />
    </BaseIcon>
  );
}

export function IconSun(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </BaseIcon>
  );
}

export function IconMoon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />
    </BaseIcon>
  );
}

export function IconUndo(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </BaseIcon>
  );
}

export function IconTrendUp(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="m4 16 5.5-5.5 4 4L20 8" />
      <path d="M15 8h5v5" />
    </BaseIcon>
  );
}

export function IconTrendDown(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="m4 8 5.5 5.5 4-4L20 16" />
      <path d="M15 16h5v-5" />
    </BaseIcon>
  );
}

export function IconTrendFlat(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 12h16M16 8l4 4-4 4" />
    </BaseIcon>
  );
}

export function IconUpload(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M12 16V4M7 9l5-5 5 5" />
      <path d="M4 16.5v2A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-2" />
    </BaseIcon>
  );
}

export function IconDownload(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M12 4v12M7 11l5 5 5-5" />
      <path d="M4 16.5v2A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-2" />
    </BaseIcon>
  );
}

export function IconWhatIf(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 17c4 0 5-9 16-9" />
      <path d="M4 17c5 0 7-3 16-1" strokeDasharray="3 3" />
      <circle cx="9" cy="14" r="2" />
    </BaseIcon>
  );
}

export function IconPatterns(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 20V4M4 20h16" />
      <circle cx="8.5" cy="14.5" r="1.5" />
      <circle cx="12.5" cy="11" r="1.5" />
      <circle cx="16.5" cy="7.5" r="1.5" />
      <path d="M7 16 18 6" />
    </BaseIcon>
  );
}

export function IconSparkle(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" />
      <path d="M19 3v3M17.5 4.5h3M5 17v3M3.5 18.5h3" />
    </BaseIcon>
  );
}

export function IconMic(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 10a7 7 0 0 0 14 0M12 17v4M8.5 21h7" />
    </BaseIcon>
  );
}

export function IconSend(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M21 3 10 14" />
      <path d="m21 3-6.5 18-4-7.5L3 9.5 21 3Z" />
    </BaseIcon>
  );
}

export function IconClose(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M18 6 6 18M6 6l12 12" />
    </BaseIcon>
  );
}

export function IconCheck(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="m5 12 4.5 4.5L19 7" />
    </BaseIcon>
  );
}
