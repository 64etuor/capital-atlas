import { useTranslation } from 'react-i18next'

export function FeedError({ retry }: { retry: () => void }) {
  const { t } = useTranslation()
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 px-4 py-6 text-center text-sm"
    >
      <p>{t('common.feedError')}</p>
      <button
        type="button"
        className="dial-label border border-flow-in/40 bg-ink-1 px-4 py-2 text-flow-in hover:bg-ink-2"
        onClick={retry}
      >
        {t('common.retry')}
      </button>
    </div>
  )
}
