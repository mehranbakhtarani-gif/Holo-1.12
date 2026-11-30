import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/500.css';
import '@fontsource/vazirmatn/600.css';
import '@fontsource/vazirmatn/700.css';
import '@fontsource/vazirmatn/800.css';
import App from './App.tsx';
import './index.css';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AccountingProvider } from './context/AccountingContext';
import { WorkspaceExtensionsProvider } from './context/WorkspaceExtensionsContext';
import { setOfflineSwState, setOfflineSwUpdater } from './lib/offlineStatus';
import { initUiThemeFromStorage } from './lib/uiThemeCustomizer';

// Hydrate user-customized brand & accent colors from localStorage immediately on boot
initUiThemeFromStorage();

// Register PWA service worker for full offline caching & installability
const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    setOfflineSwState({
      registered: Boolean(registration),
      controlling:
        typeof navigator !== 'undefined' &&
        'serviceWorker' in navigator &&
        Boolean(navigator.serviceWorker.controller),
      registrationError: null,
    });

    // Detect a waiting worker directly as a fallback to the PWA plugin callback.
    // This keeps the update banner reliable even if the plugin event is delayed.
    if (registration) {
      const publishWaitingUpdate = () => {
        if (registration.waiting && navigator.serviceWorker.controller) {
          setOfflineSwState({
            registered: true,
            controlling: true,
            needRefresh: true,
            registrationError: null,
          });
        }
      };

      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed') publishWaitingUpdate();
        });
      });

      // Also catch a worker that was already waiting when this page started.
      publishWaitingUpdate();

      const checkForUpdates = () => {
        if (document.visibilityState === 'visible' && navigator.onLine) {
          void registration.update()
            .then(publishWaitingUpdate)
            .catch(() => {
              // A temporary network failure must not interrupt normal app use.
            });
        }
      };

      // Run once after registration, then periodically and when connectivity returns.
      checkForUpdates();
      window.setInterval(checkForUpdates, 2 * 60 * 1000);
      window.addEventListener('focus', checkForUpdates);
      window.addEventListener('online', checkForUpdates);
      document.addEventListener('visibilitychange', checkForUpdates);
    }
  },
  onOfflineReady() {
    setOfflineSwState({
      registered: true,
      offlineReady: true,
      controlling:
        typeof navigator !== 'undefined' &&
        'serviceWorker' in navigator &&
        Boolean(navigator.serviceWorker.controller),
    });
  },
  onNeedRefresh() {
    setOfflineSwState({ needRefresh: true });
  },
  onRegisterError(err) {
    setOfflineSwState({
      registrationError: err instanceof Error ? err.message : String(err),
    });
  },
});
setOfflineSwUpdater(updateSW);

function SplashReadySignal() {
  useEffect(() => {
    document.dispatchEvent(new Event('billion:app-ready'));
  }, []);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <>
    <ErrorBoundary>
      <AccountingProvider>
        <WorkspaceExtensionsProvider>
          <App />
        </WorkspaceExtensionsProvider>
      </AccountingProvider>
    </ErrorBoundary>
    <SplashReadySignal />
  </>
);
