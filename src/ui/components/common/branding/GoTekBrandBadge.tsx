import React from 'react';
import { ExternalLink } from 'lucide-react';
import ipc from '@/lib/ipc';
import gotekLogoUrl from '@/assets/gotek-logo-color.svg';
import { tr } from '../../../../shared/i18n';

interface GoTekBrandBadgeProps {
  variant?: 'inline' | 'compact' | 'card';
  className?: string;
}

export const GOTEK_HOME_URL = 'https://gotek.asia';

/**
 * Official GoTek Developer Unit Branding Badge (renders the crisp GoTek color logo
 * inside a subtle contrast pill so it looks sharp in both Light and Dark themes).
 */
export function GoTekBrandBadge({ variant = 'compact', className = '' }: GoTekBrandBadgeProps) {
  const openSite = () => {
    try {
      ipc.shell?.openExternal(GOTEK_HOME_URL);
    } catch {}
  };

  if (variant === 'inline') {
    return (
      <button
        type="button"
        onClick={openSite}
        title={tr('Đơn vị phát triển: GoTek (gotek.asia)')}
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-border/70 bg-white/95 hover:bg-white shadow-xs transition-all cursor-pointer ${className}`}
      >
        <span className="text-[10px] font-medium text-slate-500 hidden sm:inline">by</span>
        <img src={gotekLogoUrl} alt="GoTek" className="h-3.5 w-auto object-contain select-none" draggable={false} />
      </button>
    );
  }

  if (variant === 'card') {
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 ${className}`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="rounded-lg bg-white px-3 py-1.5 shadow-xs border border-slate-200/80 flex items-center justify-center shrink-0">
            <img src={gotekLogoUrl} alt="GoTek" className="h-6 w-auto object-contain select-none" draggable={false} />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
              {tr('Đơn vị phát triển')}
            </p>
            <p className="text-xs font-bold text-foreground truncate">
              GoTek — {tr('Giải pháp Phần mềm & Tự động hoá Đa kênh')}
            </p>
            <p className="text-[11px] text-muted-foreground truncate">
              gotek.asia · {tr('Nền tảng Zago Care')}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openSite}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold transition-colors shrink-0"
        >
          <span>gotek.asia</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  // compact (default — for Settings sidebar footer, TopBar menu footer, Onboarding footer)
  return (
    <button
      type="button"
      onClick={openSite}
      title={tr('Đơn vị phát triển: GoTek (gotek.asia)')}
      className={`group flex items-center justify-between gap-2 w-full rounded-xl border border-border/70 bg-muted/40 hover:bg-muted px-2.5 py-2 transition-colors text-left ${className}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <div className="rounded-md bg-white px-1.5 py-0.5 border border-slate-200/80 shrink-0 flex items-center">
          <img src={gotekLogoUrl} alt="GoTek" className="h-3.5 w-auto object-contain select-none" draggable={false} />
        </div>
        <div className="min-w-0">
          <p className="text-[10px] text-muted-foreground leading-tight">{tr('Đơn vị phát triển')}</p>
          <p className="text-[11px] font-semibold text-foreground leading-tight truncate">GoTek · gotek.asia</p>
        </div>
      </div>
      <ExternalLink className="w-3 h-3 text-muted-foreground group-hover:text-primary shrink-0 transition-colors" />
    </button>
  );
}

export default GoTekBrandBadge;
