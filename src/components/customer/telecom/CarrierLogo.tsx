/**
 * @file CarrierLogo.tsx
 * Official Nigerian telecom carrier logo component (MTN, Airtel, Glo, 9mobile)
 * using static vector SVGs in /assets/telecom/* with safe graceful fallback.
 * Never shows a broken image icon or wrong carrier logo.
 */

import React, { useState } from 'react';
import { CarrierCode } from './types';

export interface CarrierLogoMeta {
  code: CarrierCode;
  name: string;
  src: string;
  wrapperClass: string;
  fallbackClass: string;
  fallbackText: string;
}

const CARRIER_META: Record<CarrierCode, CarrierLogoMeta> = {
  MTN: {
    code: 'MTN',
    name: 'MTN Nigeria',
    src: '/assets/telecom/mtn.svg',
    wrapperClass: 'bg-neutral-950 rounded-md px-1 py-0.5',
    fallbackClass: 'bg-[#ffcb05] text-neutral-950 font-black rounded-md',
    fallbackText: 'MTN',
  },
  AIRTEL: {
    code: 'AIRTEL',
    name: 'Airtel Nigeria',
    src: '/assets/telecom/airtel.svg',
    wrapperClass: 'bg-transparent',
    fallbackClass: 'bg-[#e60000] text-white font-bold rounded-full',
    fallbackText: 'A',
  },
  GLO: {
    code: 'GLO',
    name: 'Globacom (Glo)',
    src: '/assets/telecom/glo.svg',
    wrapperClass: 'bg-transparent',
    fallbackClass: 'bg-[#50b651] text-white font-bold rounded-full',
    fallbackText: 'glo',
  },
  '9MOBILE': {
    code: '9MOBILE',
    name: '9mobile',
    src: '/assets/telecom/9mobile.svg',
    wrapperClass: 'bg-transparent',
    fallbackClass: 'bg-[#006e53] text-[#d6e806] font-extrabold rounded-md',
    fallbackText: '9m',
  },
};

export function normalizeCarrierCode(input?: string | null): CarrierCode | null {
  if (!input) return null;
  const upper = String(input).trim().toUpperCase();
  if (upper === 'MTN' || upper.startsWith('MTN ') || upper.includes('MTN')) return 'MTN';
  if (upper === 'AIRTEL' || upper.startsWith('AIRTEL ') || upper.includes('AIRTEL')) return 'AIRTEL';
  if (upper === 'GLO' || upper.startsWith('GLO ') || upper.includes('GLOBACOM') || /\bGLO\b/.test(upper)) return 'GLO';
  if (upper === '9MOBILE' || upper.includes('9MOBILE') || upper.includes('ETISALAT')) return '9MOBILE';
  return null;
}

export interface CarrierLogoProps {
  carrier?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg', { box: string; img: string; text: string }> = {
  xs: { box: 'w-5 h-5', img: 'max-w-full max-h-full', text: 'text-[8px]' },
  sm: { box: 'w-7 h-7', img: 'max-w-full max-h-full', text: 'text-[9px]' },
  md: { box: 'w-9 h-9', img: 'max-w-full max-h-full', text: 'text-[10px]' },
  lg: { box: 'w-11 h-11', img: 'max-w-full max-h-full', text: 'text-xs' },
};

export const CarrierLogo: React.FC<CarrierLogoProps> = ({
  carrier,
  size = 'sm',
  className = '',
}) => {
  const [failed, setFailed] = useState(false);
  const code = normalizeCarrierCode(carrier);
  if (!code) return null;

  const meta = CARRIER_META[code];
  const dims = SIZE_CLASSES[size];

  if (failed) {
    return (
      <span
        role="img"
        aria-label={meta.name}
        title={meta.name}
        className={`inline-flex items-center justify-center shrink-0 select-none ${dims.box} ${dims.text} ${meta.fallbackClass} ${className}`}
      >
        {meta.fallbackText}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 overflow-hidden ${dims.box} ${meta.wrapperClass} ${className}`}
      title={meta.name}
    >
      <img
        src={meta.src}
        alt={`${meta.name} logo`}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={`${dims.img} object-contain`}
      />
    </span>
  );
};
