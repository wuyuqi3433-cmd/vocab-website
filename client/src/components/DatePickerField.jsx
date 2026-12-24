import React, { useState } from 'react';
import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  useClick,
  useDismiss,
  useInteractions,
  FloatingPortal,
} from '@floating-ui/react';
import { DayPicker } from 'react-day-picker';
import { zhCN } from 'date-fns/locale';
import { Calendar as CalendarIcon, X } from 'lucide-react';
import { fmtDate } from '../lib/format';

function parseDateValue(str) {
  if (!str || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return undefined;
  const [y, m, d] = str.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export default function DatePickerField({ value, onChange, placeholder = '选择日期' }) {
  const [open, setOpen] = useState(false);
  const selected = parseDateValue(value);

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: 'bottom-start',
    whileElementsMounted: autoUpdate,
    middleware: [offset(6), flip(), shift({ padding: 8 })],
  });
  const click = useClick(context);
  const dismiss = useDismiss(context);
  const { getReferenceProps, getFloatingProps } = useInteractions([click, dismiss]);

  return (
    <>
      <button
        type="button"
        ref={refs.setReference}
        {...getReferenceProps()}
        className={`dp-trigger ${value ? '' : 'is-empty'}`}
      >
        <span>{value || placeholder}</span>
        {value ? (
          <X
            size={13}
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
          />
        ) : (
          <CalendarIcon size={13} />
        )}
      </button>

      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            {...getFloatingProps()}
            className="dp-popover"
          >
            <DayPicker
              mode="single"
              locale={zhCN}
              selected={selected}
              defaultMonth={selected || new Date()}
              onSelect={(date) => {
                if (date) {
                  onChange(fmtDate(date));
                  setOpen(false);
                }
              }}
            />
            <div className="dp-footer">
              <button
                type="button"
                className="filter-btn"
                onClick={() => {
                  onChange(fmtDate(new Date()));
                  setOpen(false);
                }}
              >
                今天
              </button>
              {value && (
                <button
                  type="button"
                  className="filter-btn"
                  onClick={() => {
                    onChange('');
                    setOpen(false);
                  }}
                >
                  清除
                </button>
              )}
            </div>
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
