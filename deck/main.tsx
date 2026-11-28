import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './deck.css';
import Deck from './Deck';

// ?print=1 renders the slides at full size for PDF export; otherwise they scale to the window.
const print = new URLSearchParams(window.location.search).get('print') === '1';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Deck print={print} />
  </StrictMode>,
);
