import React, { createContext, useContext, useMemo } from 'react';
import type { LocaleCode } from '../types/logistics.ts';
import {
  isRtlLocale,
  tr as translatePhrase,
  translate,
  translateDomainValue,
  translateStatus,
} from '../lib/i18n.ts';

interface LocaleContextValue {
  locale: LocaleCode;
  isRtl: boolean;
  t: (key: string) => string;
  tr: (template: string, ...args: Array<string | number>) => string;
  tStatus: (status: string) => string;
  tVal: (value: string) => string;
}

const LocaleContext = createContext<LocaleContextValue>({
  locale: 'en',
  isRtl: false,
  t: (key) => translate('en', key),
  tr: (template, ...args) => translatePhrase('en', template, ...args),
  tStatus: (status) => translateStatus('en', status),
  tVal: (value) => translateDomainValue('en', value),
});

export function LocaleProvider({
  locale,
  children,
}: {
  locale: LocaleCode;
  children: React.ReactNode;
}) {
  const value = useMemo<LocaleContextValue>(
    () => ({
      locale,
      isRtl: isRtlLocale(locale),
      t: (key: string) => translate(locale, key),
      tr: (template: string, ...args: Array<string | number>) =>
        translatePhrase(locale, template, ...args),
      tStatus: (status: string) => translateStatus(locale, status),
      tVal: (valueStr: string) => translateDomainValue(locale, valueStr),
    }),
    [locale]
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useTranslation(): LocaleContextValue {
  return useContext(LocaleContext);
}
