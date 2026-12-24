import React from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { Toaster } from 'sonner';
import 'react-day-picker/style.css';
import './styles/base.css';
import './styles/enhancements.css';
import { AppProvider } from './context/AppContext';
import App from './App';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <AppProvider>
        <App />
        <Toaster
          position="bottom-center"
          offset={24}
          visibleToasts={4}
          closeButton
          richColors={false}
          duration={3400}
        />
      </AppProvider>
    </MotionConfig>
  </React.StrictMode>
);
