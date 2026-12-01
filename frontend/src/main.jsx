import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App.jsx';
import '@fontsource/cormorant-garamond/latin-600.css';
import '@fontsource/lora/latin-400.css';
import '@fontsource/lora/latin-600.css';
import './styles/taskbook.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
