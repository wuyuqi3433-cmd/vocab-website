import React, { useEffect, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { subscribeSpeaking } from '../lib/audio';
import { useApp } from '../context/AppContext';

export default function SoundButton({ text, label = '', className = '', title = '朗读', force = false, onClickExtra }) {
  const { speak } = useApp();
  const [speakingText, setSpeakingText] = useState(null);

  useEffect(() => subscribeSpeaking(setSpeakingText), []);

  const target = String(text || '').trim();
  const isSpeaking = !!target && speakingText === target;

  return (
    <button
      type="button"
      className={`speak-btn ${isSpeaking ? 'is-speaking' : ''} ${className}`.trim()}
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        if (target) speak(target, { force });
        if (onClickExtra) onClickExtra(e);
      }}
    >
      {isSpeaking ? (
        <span className="soundwave" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      ) : (
        <Volume2 size={15} strokeWidth={1.9} />
      )}
      {label ? <span>{label}</span> : null}
    </button>
  );
}
