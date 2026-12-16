import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from '../context/LocaleContext.tsx';

interface FormModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  bodyClassName?: string;
  children: React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<FormModalProps['size']>, string> = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-2xl',
  xl: 'max-w-3xl',
  '2xl': 'max-w-4xl',
};

export const FormModal: React.FC<FormModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  icon,
  size = 'md',
  bodyClassName = 'overflow-y-auto p-6',
  children,
}) => {
  const { tr } = useTranslation();
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`w-full ${SIZE_CLASSES[size]} max-h-[92vh] flex flex-col rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xl overflow-hidden`}
      >
        <div className="flex items-start justify-between gap-4 px-5 sm:px-6 py-4 border-b border-slate-200/80 dark:border-slate-800/80 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            {icon && (
              <div className="h-9 w-9 rounded-xl bg-[var(--brand-soft)] dark:bg-sky-500/10 border border-[var(--brand-primary)]/15 dark:border-[var(--brand-dark-accent)]/25 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] flex items-center justify-center shrink-0 mt-0.5">
                {icon}
              </div>
            )}
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                {title}
              </h3>
              {subtitle && (
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Close modal')}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className={bodyClassName}>{children}</div>
      </div>
    </div>
  );
};
