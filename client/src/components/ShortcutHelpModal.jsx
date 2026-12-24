import React from 'react';
import { useApp } from '../context/AppContext';
import { KeyBindings } from '../lib/pure/keys';
import AnimatedModal from './AnimatedModal';

export default function ShortcutHelpModal() {
  const { shortcutHelpOpen, setShortcutHelpOpen, keyMap, openSettings } = useApp();
  const km = keyMap || KeyBindings.DEFAULT_KEY_MAP;

  return (
    <AnimatedModal
      open={shortcutHelpOpen}
      onClose={() => setShortcutHelpOpen(false)}
      maxWidth={560}
      ariaLabel="键盘快捷键"
    >
      <p className="modal-message" style={{ marginBottom: 2 }}>键盘快捷键</p>
      <div className="shortcut-cols">
        <div>
          <p className="chart-title">答题</p>
          <p className="shortcut-row"><kbd>1</kbd><kbd>2</kbd><kbd>3</kbd><kbd>4</kbd><span>选择选项 / 新词自评（1 认识 · 2 不认识）</span></p>
          <p className="shortcut-row"><kbd>Enter</kbd><span>提交 / 下一题</span></p>
          <p className="shortcut-row"><kbd>{km.next}</kbd><span>下一题</span></p>
          <p className="shortcut-row"><kbd>{km.star}</kbd><span>标星 / 取消不熟</span></p>
          <p className="shortcut-row"><kbd>{km.replay}</kbd><span>重听发音（输入时用 Alt+{km.replay}）</span></p>
          <p className="shortcut-row"><kbd>{km.master}</kbd><span>标为已掌握（跳过）</span></p>
          <p className="shortcut-row"><kbd>⌘K</kbd><span>全局搜词与命令面板</span></p>
        </div>
        <div>
          <p className="chart-title">导航</p>
          <p className="shortcut-row"><kbd>←</kbd><kbd>→</kbd><span>回看上一题 / 下一题</span></p>
          <p className="shortcut-row"><kbd>Esc</kbd><span>关闭弹窗 / 返回 / 退出</span></p>
          <p className="shortcut-row"><kbd>{km.help}</kbd><span>打开本面板</span></p>
        </div>
      </div>
      <div className="modal-actions">
        <button
          type="button"
          className="modal-btn cancel"
          onClick={() => {
            setShortcutHelpOpen(false);
            openSettings('keys');
          }}
        >
          自定义快捷键
        </button>
        <button
          type="button"
          className="modal-btn ok primary"
          onClick={() => setShortcutHelpOpen(false)}
        >
          知道了
        </button>
      </div>
    </AnimatedModal>
  );
}
