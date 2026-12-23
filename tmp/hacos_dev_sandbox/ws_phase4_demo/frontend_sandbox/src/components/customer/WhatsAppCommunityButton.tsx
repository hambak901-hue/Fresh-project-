import React from 'react';

export const WHATSAPP_COMMUNITY_URL =
  'https://chat.whatsapp.com/ITn7XCe6f100rbuDV0uOkP?s=cl&p=i&iam=2';
export const WHATSAPP_COMMUNITY_NAME = 'HAMBAK TECH | OFFICIAL USERS COMMUNITY';

interface WhatsAppCommunityButtonProps {
  className?: string;
}

export function WhatsAppCommunityButton({ className = '' }: WhatsAppCommunityButtonProps) {
  return (
    <a
      href={WHATSAPP_COMMUNITY_URL}
      target="_blank"
      rel="noopener noreferrer"
      title={`Join ${WHATSAPP_COMMUNITY_NAME}`}
      aria-label="Join Our WhatsApp Group — HAMBAK TECH Official Users Community"
      className={`inline-flex items-center gap-1.5 rounded-lg bg-[#25D366] px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#1ebe5d] active:bg-[#19a851] focus:outline-none focus:ring-2 focus:ring-[#25D366]/50 whitespace-nowrap shrink-0 ${className}`}
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="h-4 w-4 shrink-0 fill-current"
      >
        <path d="M12.031 2C6.504 2 2.008 6.494 2.008 12.02c0 1.766.462 3.49 1.339 5.008L2 22l5.106-1.338a9.99 9.99 0 0 0 4.922 1.292h.004c5.525 0 10.021-4.494 10.023-10.02A9.96 9.96 0 0 0 19.12 4.93 9.96 9.96 0 0 0 12.031 2Zm5.832 14.152c-.246.693-1.44 1.326-1.988 1.404-.506.073-1.147.104-1.852-.117-.428-.136-.978-.318-1.682-.622-2.96-1.278-4.892-4.259-5.04-4.455-.148-.196-1.203-1.601-1.203-3.054 0-1.453.76-2.167 1.03-2.463.27-.295.59-.369.786-.369.197 0 .394.002.566.01.182.009.426-.069.666.508.246.591.836 2.043.91 2.19.074.148.123.32.025.517-.099.196-.148.32-.295.492-.148.172-.311.384-.443.516-.148.148-.301.308-.13.603.173.296.766 1.264 1.645 2.048 1.13 1.008 2.082 1.32 2.378 1.468.295.147.467.123.64-.074.172-.197.737-.861.934-1.157.197-.295.394-.246.664-.148.27.099 1.722.812 2.018.96.295.147.492.221.566.344.073.123.073.714-.173 1.407Z" />
      </svg>
      <span className="hidden sm:inline">Join Our WhatsApp Group</span>
      <span className="sm:hidden">WhatsApp Group</span>
    </a>
  );
}
