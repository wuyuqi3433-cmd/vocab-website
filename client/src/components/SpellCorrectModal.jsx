import React, { useEffect, useRef } from 'react';
import { useApp } from '../context/AppContext';
import AnimatedModal from './AnimatedModal';
import SoundButton from './SoundButton';
import TraceBox from './TraceBox';

export default function SpellCorrectModal({ info, onClose }) {
  const { speak, registerModal } = useApp();
  const timerRef = useRef(null);

  useEffect(() => {
    if (!info) return;
    return registerModal();
  }, [info, registerModal]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  return (
    <AnimatedModal
      open={!!info}
      onClose={onClose}
      maxWidth={520}
      overlayClassName="spell-correct-modal"
      cardClassName="settings-modal-card"
      disableEsc
      ariaLabel="拼写跟写纠正"
    >
      {info && (
        <>
          <p className="modal-message" style={{ marginBottom: 4 }}>
            {info.near ? '接近正确 · 跟写一遍巩固拼写' : '拼写有误 · 跟写一遍记住正确拼写'}
          </p>
          <div className="spell-diff">
            <span>你的输入：<del>{info.userInput || '（空）'}</del></span>
            <SoundButton text={info.target} label="朗读" force />
          </div>
          <TraceBox
            target={info.target}
            titlePrefix={`跟写${info.isWordform ? '词形' : ''}`}
            hintText="直接输入对应字母，按 Esc 跳过"
            onExit={onClose}
            onComplete={() => {
              speak(info.target, { silent: true });
              timerRef.current = setTimeout(() => {
                if (onClose) onClose();
              }, 480);
            }}
          />
          <div className="modal-actions">
            <button type="button" className="modal-btn cancel" onClick={onClose}>跳过 (Esc)</button>
          </div>
        </>
      )}
    </AnimatedModal>
  );
}
