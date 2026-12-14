import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Prevent uncaught errors injected by third-party browser extensions (e.g. VPN/proxy interceptors)
// from disrupting the application while preserving all genuine app errors.
window.addEventListener(
  'error',
  (event) => {
    const src = event.filename || event.error?.stack || '';
    if (
      typeof src === 'string' &&
      (src.includes('chrome-extension://') ||
        src.includes('moz-extension://') ||
        src.includes('safari-extension://'))
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true,
);

createRoot(document.getElementById('root')!).render(<App />);
