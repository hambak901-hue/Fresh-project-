import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { RootErrorBoundary } from './components/RootErrorBoundary.tsx';
import {
  clearRecoveryGuardAfterHealthyMount,
  recordStartupDiagnostic,
} from './lib/startupDiagnostics';
import './index.css';

recordStartupDiagnostic('js_mount_start');

const rootEl = document.getElementById('root');
if (rootEl) {
  rootEl.removeAttribute('data-boot-shell');
  const startupBridge = (window as any).__hambakStartup;
  if (startupBridge && typeof startupBridge.markMounted === 'function') {
    startupBridge.markMounted();
  } else {
    (window as any).__HAMBAK_APP_MOUNTED__ = true;
  }

  createRoot(rootEl).render(
    <RootErrorBoundary scopeLabel="Root">
      <App />
    </RootErrorBoundary>
  );

  clearRecoveryGuardAfterHealthyMount();
}
