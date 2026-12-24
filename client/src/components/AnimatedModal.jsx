import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';

export default function AnimatedModal({
  open,
  onClose,
  children,
  cardClassName = '',
  overlayClassName = '',
  maxWidth,
  ariaLabel,
  disableBackdropClose = false,
  disableEsc = false,
}) {
  useEffect(() => {
    if (!open || disableEsc || !onClose) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        if (document.querySelector('.dp-popover, .shortcut-key-btn.recording, .word-popover')) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, disableEsc, onClose]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className={`modal-overlay ${overlayClassName}`.trim()}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={(e) => {
            if (!disableBackdropClose && e.target === e.currentTarget && onClose) onClose();
          }}
        >
          <motion.div
            className={`modal-card ${cardClassName}`.trim()}
            style={maxWidth ? { maxWidth } : undefined}
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel}
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.7 }}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
