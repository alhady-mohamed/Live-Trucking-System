import React from 'react';

export type BrandMarkTone = 'brand' | 'light' | 'dark' | 'mono';
export type BrandLogoVariant = 'horizontal' | 'vertical' | 'icon' | 'wordmark' | 'compact';
export type BrandLogoTone = 'auto' | 'light' | 'dark' | 'mono';
export type BrandLogoSize = 'sm' | 'md' | 'lg' | 'xl';

export interface BrandMarkProps {
  className?: string;
  title?: string;
  tone?: BrandMarkTone;
}

const MARK_PALETTE: Record<
  BrandMarkTone,
  {
    bg: string;
    border: string;
    trailer: string;
    cab: string;
    cutout: string;
    stripes: string;
    wheelFill: string;
    wheelStroke: string;
    road: string;
  }
> = {
  brand: {
    bg: '#0F4C81',
    border: 'rgba(255,255,255,0.16)',
    trailer: '#FFFFFF',
    cab: '#BAE6FD',
    cutout: '#0F4C81',
    stripes: '#0F4C81',
    wheelFill: '#092E4F',
    wheelStroke: '#FFFFFF',
    road: '#7DD3FC',
  },
  dark: {
    bg: '#0B355C',
    border: 'rgba(125,211,252,0.28)',
    trailer: '#FFFFFF',
    cab: '#7DD3FC',
    cutout: '#0B355C',
    stripes: '#0B355C',
    wheelFill: '#071E36',
    wheelStroke: '#FFFFFF',
    road: '#38BDF8',
  },
  light: {
    bg: '#FFFFFF',
    border: '#CBD5E1',
    trailer: '#0F4C81',
    cab: '#0284C7',
    cutout: '#FFFFFF',
    stripes: '#FFFFFF',
    wheelFill: '#092E4F',
    wheelStroke: '#FFFFFF',
    road: '#0284C7',
  },
  mono: {
    bg: '#0F172A',
    border: 'rgba(255,255,255,0.18)',
    trailer: '#FFFFFF',
    cab: '#CBD5E1',
    cutout: '#0F172A',
    stripes: '#0F172A',
    wheelFill: '#0F172A',
    wheelStroke: '#FFFFFF',
    road: '#E2E8F0',
  },
};

function renderTruckPaths(palette: (typeof MARK_PALETTE)[BrandMarkTone]): string {
  return `
  <rect width="36" height="36" rx="9" fill="${palette.bg}" />
  <rect x="0.5" y="0.5" width="35" height="35" rx="8.5" stroke="${palette.border}" />
  <path d="M7.5 11.5C7.5 10.67 8.17 10 9 10H20.5C21.33 10 22 10.67 22 11.5V21.5H7.5V11.5Z" fill="${palette.trailer}" />
  <path d="M22.5 13.5H25.7C26.35 13.5 26.95 13.85 27.27 14.42L29.1 17.65C29.36 18.1 29.5 18.61 29.5 19.13V21.5H22.5V13.5Z" fill="${palette.cab}" />
  <path d="M24.2 15H25.85L27.45 17.75H24.2V15Z" fill="${palette.cutout}" />
  <path d="M10.5 14H18.5M10.5 17H15.5" stroke="${palette.stripes}" stroke-width="1.9" stroke-linecap="round" />
  <circle cx="12.5" cy="23.2" r="2.7" fill="${palette.wheelFill}" stroke="${palette.wheelStroke}" stroke-width="1.4" />
  <circle cx="25.5" cy="23.2" r="2.7" fill="${palette.wheelFill}" stroke="${palette.wheelStroke}" stroke-width="1.4" />
  <path d="M7.5 27.8H29.5" stroke="${palette.road}" stroke-width="1.5" stroke-linecap="round" stroke-opacity="0.85" />`;
}

/**
 * Pure vector Sahan Xamuul freight truck emblem — aerodynamic cargo rig over a corridor road line.
 * Scales crisply from 16px favicons up to splash and print surfaces.
 */
export const BrandMark: React.FC<BrandMarkProps> = ({
  className = 'h-9 w-9',
  title = 'Sahan Xamuul',
  tone = 'brand',
}) => {
  const palette = MARK_PALETTE[tone];
  const dynamicPrimary = tone === 'brand' ? 'var(--brand-primary, #0F4C81)' : null;
  const fillBg = dynamicPrimary ?? palette.bg;
  const fillCutout = dynamicPrimary ?? palette.cutout;
  const strokeStripes = dynamicPrimary ?? palette.stripes;

  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={title}
      className={`shrink-0 rounded-[9px] shadow-xs ${className}`}
    >
      <rect width="36" height="36" rx="9" fill={fillBg} />
      <rect
        x="0.5"
        y="0.5"
        width="35"
        height="35"
        rx="8.5"
        stroke={palette.border}
      />
      {/* Cargo trailer */}
      <path
        d="M7.5 11.5C7.5 10.67 8.17 10 9 10H20.5C21.33 10 22 10.67 22 11.5V21.5H7.5V11.5Z"
        fill={palette.trailer}
      />
      {/* Aerodynamic cab */}
      <path
        d="M22.5 13.5H25.7C26.35 13.5 26.95 13.85 27.27 14.42L29.1 17.65C29.36 18.1 29.5 18.61 29.5 19.13V21.5H22.5V13.5Z"
        fill={palette.cab}
      />
      {/* Cab windshield */}
      <path d="M24.2 15H25.85L27.45 17.75H24.2V15Z" fill={fillCutout} />
      {/* Trailer cargo stripes */}
      <path
        d="M10.5 14H18.5M10.5 17H15.5"
        stroke={strokeStripes}
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      {/* Heavy axle wheels */}
      <circle
        cx="12.5"
        cy="23.2"
        r="2.7"
        fill={palette.wheelFill}
        stroke={palette.wheelStroke}
        strokeWidth="1.4"
      />
      <circle
        cx="25.5"
        cy="23.2"
        r="2.7"
        fill={palette.wheelFill}
        stroke={palette.wheelStroke}
        strokeWidth="1.4"
      />
      {/* Corridor highway line */}
      <path
        d="M7.5 27.8H29.5"
        stroke={palette.road}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeOpacity="0.85"
      />
    </svg>
  );
};

export interface BrandLogoProps {
  name?: string;
  subtitle?: string;
  variant?: BrandLogoVariant;
  tone?: BrandLogoTone;
  size?: BrandLogoSize;
  iconOnly?: boolean;
  fitContainer?: boolean;
  className?: string;
}

const MARK_SIZE: Record<BrandLogoSize, Record<'default' | 'vertical' | 'compact', string>> = {
  sm: { default: 'h-8 w-8', vertical: 'h-8 w-8', compact: 'h-7 w-7' },
  md: { default: 'h-9 w-9', vertical: 'h-12 w-12', compact: 'h-8 w-8' },
  lg: { default: 'h-10 w-10', vertical: 'h-14 w-14', compact: 'h-9 w-9' },
  xl: { default: 'h-12 w-12', vertical: 'h-16 w-16', compact: 'h-10 w-10' },
};

const TITLE_SIZE: Record<BrandLogoSize, string> = {
  sm: 'text-[15px]',
  md: 'text-base sm:text-[17px]',
  lg: 'text-lg sm:text-xl',
  xl: 'text-xl sm:text-2xl',
};

const SUBTITLE_SIZE: Record<BrandLogoSize, string> = {
  sm: 'text-[10px]',
  md: 'text-[11px]',
  lg: 'text-xs',
  xl: 'text-xs',
};

function resolveToneClasses(tone: BrandLogoTone): {
  title: string;
  subtitle: string;
  accentBar: string;
  markTone: BrandMarkTone;
} {
  switch (tone) {
    case 'light':
      return {
        title: 'text-slate-900',
        subtitle: 'text-slate-500',
        accentBar: 'bg-[#0F4C81]',
        markTone: 'brand',
      };
    case 'dark':
      return {
        title: 'text-white',
        subtitle: 'text-slate-300',
        accentBar: 'bg-sky-400',
        markTone: 'dark',
      };
    case 'mono':
      return {
        title: 'text-slate-950',
        subtitle: 'text-slate-600',
        accentBar: 'bg-slate-900',
        markTone: 'mono',
      };
    default:
      return {
        title: 'text-slate-900 dark:text-white',
        subtitle: 'text-slate-500 dark:text-slate-400',
        accentBar: 'bg-[#0F4C81] dark:bg-sky-400',
        markTone: 'brand',
      };
  }
}

/**
 * Reusable Sahan Xamuul brand lockup supporting horizontal, vertical stacked,
 * icon-only, wordmark-only, and compact variations across light, dark, and monochrome surfaces.
 */
export const BrandLogo: React.FC<BrandLogoProps> = ({
  name = 'Sahan Xamuul',
  subtitle,
  variant = 'horizontal',
  tone = 'auto',
  size = 'md',
  iconOnly = false,
  fitContainer = false,
  className = '',
}) => {
  const effectiveVariant: BrandLogoVariant = iconOnly ? 'icon' : variant;
  const { title, subtitle: subtitleColor, accentBar, markTone } = resolveToneClasses(tone);

  if (effectiveVariant === 'icon') {
    return (
      <div
        className={`inline-flex items-center justify-center shrink-0 ${className}`}
        title={name}
      >
        <BrandMark className={MARK_SIZE[size].default} title={name} tone={markTone} />
      </div>
    );
  }

  if (effectiveVariant === 'vertical') {
    const verticalGap = fitContainer ? 'gap-1.5' : size === 'sm' ? 'gap-1' : 'gap-2.5';
    const verticalTitleSize = fitContainer
      ? 'text-[10.5px] leading-[1.15]'
      : size === 'sm'
        ? 'text-[13px] leading-none'
        : `${TITLE_SIZE[size]} leading-none`;
    const verticalSubtitleSize = fitContainer
      ? 'text-[8.5px] leading-[1.15]'
      : `${SUBTITLE_SIZE[size]} leading-tight`;
    return (
      <div
        className={`flex flex-col items-center text-center ${verticalGap} ${
          fitContainer ? 'w-full min-w-0' : 'inline-flex shrink-0'
        } ${className}`}
      >
        <div className="shrink-0 flex items-center justify-center">
          <BrandMark className={MARK_SIZE[size].vertical} title={name} tone={markTone} />
        </div>
        <div className={fitContainer ? 'w-full min-w-0' : 'min-w-0'}>
          <span
            className={`block font-display ${verticalTitleSize} font-bold tracking-[-0.02em] ${title} ${
              fitContainer ? 'break-words' : 'whitespace-nowrap'
            }`}
          >
            {name}
          </span>
          {subtitle && (
            <span
              className={`block ${verticalSubtitleSize} font-medium ${subtitleColor} mt-0.5 ${
                fitContainer ? 'break-words' : ''
              }`}
            >
              {subtitle}
            </span>
          )}
        </div>
      </div>
    );
  }

  if (effectiveVariant === 'wordmark') {
    return (
      <div className={`inline-flex flex-col min-w-0 whitespace-nowrap shrink-0 ${className}`}>
        <span
          className={`block font-display ${TITLE_SIZE[size]} font-bold tracking-[-0.02em] ${title} leading-none`}
        >
          {name}
        </span>
        <div className="mt-1.5 flex items-center gap-2">
          <span className={`h-0.5 w-6 rounded-full ${accentBar}`} aria-hidden="true" />
          {subtitle && (
            <span className={`${SUBTITLE_SIZE[size]} font-medium ${subtitleColor} leading-none`}>
              {subtitle}
            </span>
          )}
        </div>
      </div>
    );
  }

  if (effectiveVariant === 'compact') {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    const monogram =
      parts.length >= 2
        ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
        : name.slice(0, 2).toUpperCase();
    return (
      <div
        className={`inline-flex items-center gap-2 min-w-0 whitespace-nowrap shrink-0 ${className}`}
        title={name}
      >
        <BrandMark className={MARK_SIZE[size].compact} title={name} tone={markTone} />
        <span
          className={`font-display text-sm font-bold tracking-tight ${title} leading-none`}
        >
          {monogram}
        </span>
      </div>
    );
  }

  // Default: Horizontal lockup
  return (
    <div
      className={`inline-flex items-center gap-2.5 min-w-0 whitespace-nowrap shrink-0 ${className}`}
    >
      <div className="shrink-0 flex items-center justify-center">
        <BrandMark className={MARK_SIZE[size].default} title={name} tone={markTone} />
      </div>
      <div className="min-w-0">
        <span
          className={`block font-display ${TITLE_SIZE[size]} font-bold tracking-[-0.02em] ${title} leading-none truncate`}
        >
          {name}
        </span>
        {subtitle && (
          <span
            className={`block ${SUBTITLE_SIZE[size]} font-medium ${subtitleColor} leading-tight truncate mt-0.5`}
          >
            {subtitle}
          </span>
        )}
      </div>
    </div>
  );
};

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates clean standalone SVG markup for downloading any logo variation.
 */
export function buildBrandLogoSvg(options: {
  variant: 'horizontal' | 'vertical' | 'icon' | 'wordmark' | 'compact';
  tone: 'light' | 'dark' | 'mono';
  name?: string;
  subtitle?: string;
}): string {
  const name = escapeXml(options.name || 'Sahan Xamuul');
  const subtitle = escapeXml(options.subtitle || 'Horn of Africa Freight');
  const markTone: BrandMarkTone =
    options.tone === 'mono' ? 'mono' : options.tone === 'dark' ? 'dark' : 'brand';
  const palette = MARK_PALETTE[markTone];
  const textFill = options.tone === 'dark' ? '#FFFFFF' : '#0F172A';
  const subFill = options.tone === 'dark' ? '#CBD5E1' : '#64748B';
  const accentFill =
    options.tone === 'mono' ? '#0F172A' : options.tone === 'dark' ? '#38BDF8' : '#0F4C81';

  if (options.variant === 'icon') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" width="512" height="512" fill="none">${renderTruckPaths(
      palette
    )}</svg>`;
  }

  if (options.variant === 'vertical') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 132" width="440" height="264" fill="none">
  <g transform="translate(82, 12) scale(1.55)">${renderTruckPaths(palette)}</g>
  <text x="110" y="96" text-anchor="middle" font-family="'Plus Jakarta Sans', system-ui, -apple-system, sans-serif" font-size="22" font-weight="700" letter-spacing="-0.4" fill="${textFill}">${name}</text>
  <text x="110" y="116" text-anchor="middle" font-family="'Plus Jakarta Sans', system-ui, -apple-system, sans-serif" font-size="11" font-weight="500" fill="${subFill}">${subtitle}</text>
</svg>`;
  }

  if (options.variant === 'wordmark') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 230 64" width="460" height="128" fill="none">
  <text x="12" y="30" font-family="'Plus Jakarta Sans', system-ui, -apple-system, sans-serif" font-size="24" font-weight="700" letter-spacing="-0.4" fill="${textFill}">${name}</text>
  <rect x="12" y="42" width="28" height="3" rx="1.5" fill="${accentFill}" />
  <text x="48" y="47" font-family="'Plus Jakarta Sans', system-ui, -apple-system, sans-serif" font-size="11" font-weight="500" fill="${subFill}">${subtitle}</text>
</svg>`;
  }

  if (options.variant === 'compact') {
    const rawParts = (options.name || 'Sahan Xamuul').trim().split(/\s+/).filter(Boolean);
    const monogram = escapeXml(
      rawParts.length >= 2
        ? `${rawParts[0][0]}${rawParts[1][0]}`.toUpperCase()
        : (options.name || 'SX').slice(0, 2).toUpperCase()
    );
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 52" width="224" height="104" fill="none">
  <g transform="translate(8, 8)">${renderTruckPaths(palette)}</g>
  <text x="54" y="33" font-family="'Plus Jakarta Sans', system-ui, -apple-system, sans-serif" font-size="20" font-weight="700" letter-spacing="-0.3" fill="${textFill}">${monogram}</text>
</svg>`;
  }

  // Horizontal lockup
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 264 60" width="528" height="120" fill="none">
  <g transform="translate(10, 8) scale(1.22)">${renderTruckPaths(palette)}</g>
  <text x="64" y="30" font-family="'Plus Jakarta Sans', system-ui, -apple-system, sans-serif" font-size="21" font-weight="700" letter-spacing="-0.4" fill="${textFill}">${name}</text>
  <text x="64" y="47" font-family="'Plus Jakarta Sans', system-ui, -apple-system, sans-serif" font-size="11" font-weight="500" fill="${subFill}">${subtitle}</text>
</svg>`;
}
