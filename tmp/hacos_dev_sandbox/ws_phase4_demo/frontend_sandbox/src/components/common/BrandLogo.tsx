import React, { useEffect, useState } from 'react';
import { useCms } from '../../context/CmsContext';

export type BrandLogoVariant =
  | 'navbar'
  | 'sidebar'
  | 'auth'
  | 'footer'
  | 'receipt'
  | 'idcard'
  | 'custom';

interface BrandLogoProps {
  src?: string | null;
  alt?: string;
  variant?: BrandLogoVariant;
  plateMode?: 'dark-only' | 'always' | 'none';
  className?: string;
  imgClassName?: string;
}

const VARIANT_BOX_CLASSES: Record<BrandLogoVariant, string> = {
  navbar: 'inline-flex items-center justify-center shrink-0 rounded-lg transition-colors',
  sidebar: 'inline-flex items-center justify-center shrink-0 rounded-xl transition-colors',
  auth: 'inline-flex items-center justify-center mx-auto rounded-2xl px-4 py-2.5 shadow-sm transition-colors',
  footer: 'inline-flex items-center justify-center shrink-0 rounded-lg transition-colors',
  receipt: 'inline-flex items-center justify-center shrink-0 rounded-xl px-2.5 py-1.5 transition-colors',
  idcard: 'inline-flex items-center justify-center shrink-0 rounded-xl px-2.5 py-1 transition-colors',
  custom: 'inline-flex items-center justify-center shrink-0 transition-colors',
};

const VARIANT_IMG_CLASSES: Record<BrandLogoVariant, string> = {
  navbar: 'h-8 sm:h-9 w-auto max-w-[126px] sm:max-w-[152px] object-contain',
  sidebar: 'h-9 sm:h-10 w-auto max-w-[156px] object-contain',
  auth: 'h-12 sm:h-14 w-auto max-w-[205px] object-contain',
  footer: 'h-9 w-auto max-w-[160px] object-contain',
  receipt: 'h-10 sm:h-11 w-auto max-w-[165px] object-contain',
  idcard: 'h-9 w-auto max-w-[132px] object-contain',
  custom: 'max-h-full max-w-full w-auto object-contain',
};

export const BrandLogo: React.FC<BrandLogoProps> = ({
  src,
  alt,
  variant = 'navbar',
  plateMode,
  className = '',
  imgClassName = '',
}) => {
  const { branding } = useCms();
  const resolvedSrc = (src && src.trim()) || branding?.logo_url || '/logo.png';
  const resolvedAlt = alt || branding?.company_name || 'HAMBAK TECH & SERVICES';
  const [currentSrc, setCurrentSrc] = useState<string>(resolvedSrc);
  const [fallbackFailed, setFallbackFailed] = useState<boolean>(false);

  useEffect(() => {
    setCurrentSrc(resolvedSrc);
    setFallbackFailed(false);
  }, [resolvedSrc]);

  const effectivePlate: 'dark-only' | 'always' | 'none' =
    plateMode ??
    (variant === 'auth' || variant === 'receipt' || variant === 'idcard' ? 'always' : 'dark-only');

  const plateClasses =
    effectivePlate === 'always'
      ? 'bg-white border border-slate-200 dark:border-slate-700/80'
      : effectivePlate === 'dark-only'
      ? 'dark:bg-white dark:px-2 dark:py-0.5 dark:border dark:border-white/20 dark:shadow-sm'
      : '';

  return (
    <span className={`${VARIANT_BOX_CLASSES[variant]} ${plateClasses} ${className}`.trim()}>
      {!fallbackFailed ? (
        <img
          src={currentSrc}
          alt={resolvedAlt}
          className={`${VARIANT_IMG_CLASSES[variant]} ${imgClassName}`.trim()}
          onError={() => {
            if (currentSrc !== '/logo.png') {
              setCurrentSrc('/logo.png');
            } else {
              setFallbackFailed(true);
            }
          }}
        />
      ) : (
        <span className="px-2 py-0.5 font-extrabold text-xs tracking-tight text-blue-900 dark:text-slate-900 whitespace-nowrap">
          {branding?.short_brand_name || 'HAMBAKTECH'}
        </span>
      )}
    </span>
  );
};
