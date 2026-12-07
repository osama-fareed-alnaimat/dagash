import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'framer-motion';
import './index.css';
import { I18nProvider } from './i18n';
import App from './ui/App';

// Note: no <StrictMode> on purpose — it runs effects twice in development,
// which would open two network connections with the same room ID.
createRoot(document.getElementById('root')!).render(
  <I18nProvider>
    {/* reducedMotion="user" turns animations off when the OS asks for less motion */}
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </I18nProvider>,
);
