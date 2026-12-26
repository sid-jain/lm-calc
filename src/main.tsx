import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

const container = document.getElementById('root')!;
const tree = (
  <StrictMode>
    <App />
  </StrictMode>
);

// The prerendered HTML is the default state. App reads the URL in its first render, so a
// link carrying any state (?ram=…, ?view=…, or the legacy #charts / #methodology hash)
// would mismatch on hydrate (React #418/#425) and re-render anyway: render fresh instead.
const hasUrlState =
  window.location.search !== '' || ['#charts', '#methodology'].includes(window.location.hash);

if (container.hasChildNodes() && !hasUrlState) {
  hydrateRoot(container, tree);
} else {
  createRoot(container).render(tree);
}
