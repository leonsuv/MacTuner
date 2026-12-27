import React from 'react';
import { FileText, FolderOpen } from 'lucide-react';
import type { RecentFile } from '../lib/openFile';
import { useI18n } from '../lib/i18n';

export interface StartScreenProps {
  /** Name of a definition that was opened before any BIN. */
  definitionName: string | null;
  recentFiles: RecentFile[];
  onOpen: () => void;
  onOpenRecent: (path: string) => void;
  onLoadDemo: () => void;
}

/** Shown while no BIN is open. */
export const StartScreen: React.FC<StartScreenProps> = ({
  definitionName,
  recentFiles,
  onOpen,
  onOpenRecent,
  onLoadDemo,
}) => {
  const { t } = useI18n();
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
      <div className="flex w-full max-w-md flex-col gap-4">
        <div>
          <div className="text-base font-semibold text-white">{t('No BIN loaded')}</div>
          <div className="mt-1 text-xs text-zinc-400">
            {definitionName
              ? t('Loaded %@. Open a BIN to see its maps.', definitionName)
              : t('Open a BIN, definition or project, or drop files here.')}
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onOpen}
            className="flex items-center gap-1.5 rounded-lg bg-[#0a84ff] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1e8fff] transition cursor-pointer"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            {t('Open')}…
          </button>
          <button
            type="button"
            onClick={onLoadDemo}
            className="rounded-lg bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.09] transition cursor-pointer"
          >
            {t('Load Demo Workspace')}
          </button>
        </div>
        {recentFiles.length > 0 && (
          <div>
            <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
              {t('Recent Files')}
            </div>
            {recentFiles.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => onOpenRecent(f.path)}
                title={f.path}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/[0.08] hover:text-white transition cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                <span className="truncate">{f.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
