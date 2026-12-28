import React, { useEffect } from 'react';
import { AlertTriangle, Save, Trash2, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';

export interface UnsavedChangesPrompt {
  title: string;
  message: string;
  items: string[];
  saveLabel: string;
  secondarySaveLabel?: string;
  discardLabel: string;
  onSave: () => Promise<boolean>;
  onSecondarySave?: () => Promise<boolean>;
  onDiscard: () => void;
  onCancel: () => void;
}

export const UnsavedChangesModal: React.FC<{
  prompt: UnsavedChangesPrompt | null;
}> = ({ prompt }) => {
  const { t } = useI18n();
  const [saving, setSaving] = React.useState(false);

  useEffect(() => {
    if (!prompt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        e.stopPropagation();
        prompt.onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [prompt, saving]);

  if (!prompt) return null;

  const runSave = async (fn: () => Promise<boolean>) => {
    if (saving) return;
    setSaving(true);
    try {
      await fn();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) prompt.onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#16181f] p-5 shadow-2xl text-zinc-100"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
              <AlertTriangle className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">{prompt.title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">{prompt.message}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={prompt.onCancel}
            className="rounded-lg p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200 transition cursor-pointer disabled:opacity-40"
            title={t('Cancel')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {prompt.items.length > 0 && (
          <div className="mt-3.5 rounded-xl border border-white/[0.07] bg-black/30 px-3 py-2 max-h-32 overflow-y-auto">
            <ul className="space-y-1 text-[11px] font-mono text-amber-200/90">
              {prompt.items.map((item, idx) => (
                <li key={`${item}-${idx}`} className="flex items-center gap-2 truncate">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                  <span className="truncate">{item}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={prompt.onCancel}
            className="rounded-lg border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.08] transition cursor-pointer disabled:opacity-40"
          >
            {t('Cancel')}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={prompt.onDiscard}
            className="flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/25 transition cursor-pointer disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {prompt.discardLabel}
          </button>
          {prompt.secondarySaveLabel && prompt.onSecondarySave && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void runSave(prompt.onSecondarySave!)}
              className="flex items-center gap-1.5 rounded-lg border border-[#0a84ff]/40 bg-[#0a84ff]/15 px-3 py-1.5 text-xs font-semibold text-[#5ac8fa] hover:bg-[#0a84ff]/25 transition cursor-pointer disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              {prompt.secondarySaveLabel}
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => void runSave(prompt.onSave)}
            className="flex items-center gap-1.5 rounded-lg bg-[#0a84ff] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1e8fff] shadow-[0_1px_10px_rgba(10,132,255,0.4)] transition cursor-pointer disabled:opacity-40"
          >
            <Save className="h-3.5 w-3.5" />
            {prompt.saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
