import { AlertIcon } from './Icons';

interface ErrorBannerProps {
  errors: readonly string[];
}

/** Blocking errors (input, timing, plan or session). Hidden when empty. */
export function ErrorBanner({ errors }: ErrorBannerProps) {
  if (errors.length === 0) return null;
  return (
    <div class="error-banner" data-testid="error-banner" role="alert" aria-live="assertive">
      <span class="error-banner__icon" aria-hidden="true">
        <AlertIcon class="icon icon--sm" />
      </span>
      <div class="error-banner__body">
        <p class="error-banner__title">Blocked</p>
        {errors.length === 1 ? (
          <p class="error-banner__text">{errors[0]}</p>
        ) : (
          <ul class="error-banner__list">
            {errors.map((error, index) => (
              <li key={`${index}-${error.slice(0, 24)}`}>{error}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
